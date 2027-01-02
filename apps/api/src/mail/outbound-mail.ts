import { Injectable, Logger } from "@nestjs/common";
import nodemailer from "nodemailer";
import { AppConfig } from "../config/app.config";
import { PrismaService } from "../prisma/prisma.service";
import { MetricsService } from "../observability/metrics.service";

/**
 * OPS_ALERT goes to the operator, and so does FIRST_VAT_SALE, which has a
 * deadline and so isn't held back by the alerts' limits (FirstVatSales); PLAN_LIMIT_NOTICE tells an account owner
 * that their plan no longer covers all their worlds, HISTORY_LIMIT_NOTICE
 * that older change history will be deleted, and MEMBER_LIMIT_NOTICE
 * all their members (PlanLimitsService);
 * EMAIL_VERIFICATION_CODE carries the code an account enters to prove its
 * address (EmailVerificationService); WORLD_INVITE carries an invite link to
 * the invited address, and INVITE_CODE the code that lets an account with
 * another address accept it (MembersService); WORLD_DIGEST tells someone
 * what is new in a world (WorldDigests).
 */
export type OutboundEmailKind =
  | "OPS_ALERT"
  | "FIRST_VAT_SALE"
  | "PLAN_LIMIT_NOTICE"
  | "MEMBER_LIMIT_NOTICE"
  | "HISTORY_LIMIT_NOTICE"
  | "EMAIL_VERIFICATION_CODE"
  | "WORLD_INVITE"
  | "INVITE_CODE"
  | "WORLD_DIGEST";

export interface OutgoingMessage {
  kind: OutboundEmailKind;
  /** The period a recurring email covers, or the occasion of a one-off notice; at most one is sent per kind and period. Null for operator alerts. */
  periodKey: string | null;
  to: readonly string[];
  subject: string;
  /** Plain text only: nothing to escape and nothing for a mail client to load. */
  text: string;
  /**
   * Takes a POST that turns these emails off, for the unsubscribe button of
   * the reader's mail client (RFC 8058). For recurring email to users.
   */
  listUnsubscribeUrl?: string;
  /**
   * Names one email across tries: every try with the same key updates one
   * outbound_emails row, and a try after a recorded send does not send
   * again. The queue listener sets a random one when it queues an email
   * without a key, and the job's data carries it to every try. A caller that
   * may emit the same email twice sets its own.
   */
  idempotencyKey?: string;
}

export type SendOutcome =
  | { status: "SENT"; providerMessageId: string }
  | { status: "LOGGED" }
  | { status: "ALREADY_SENT" }
  | { status: "OVER_BUDGET" }
  | { status: "FAILED"; error: string };

/**
 * Operator alert emails per UTC day. Past the cap an alert is recorded as
 * OVER_BUDGET and not emailed; the hourly digest (sendDigest) lists those once
 * the cap allows, which is the next UTC day at the latest.
 */
export const OPS_ALERT_DAILY_CAP = 24;
/** Limit on each SMTP step: connecting, the greeting, and every reply. */
const SMTP_TIMEOUT_MS = 10_000;
/** The most held-back alerts one digest lists; the rest follow in the next. */
const DIGEST_LIMIT = 50;

type SmtpSettings = NonNullable<AppConfig["mail"]["smtp"]>;

/** An outbound_emails row a try of a keyed email updates. */
interface RecordedTry {
  id: string;
  status: string;
  attempts: number;
}

/**
 * Sends email over SMTP (SMTP_HOST, SMTP_PORT, SMTP_USER, SMTP_PASSWORD) and
 * records each email in outbound_emails without its body. The design follows
 * perpetual-docketing's OutboundMail. A refused or failed send is an outcome,
 * not an exception: the queue job that sends an alert throws on FAILED so the
 * retry ladder tries again, and the direct path (an alert about Redis itself)
 * only logs it.
 *
 * A queued email carries an idempotency key. Its first try writes a SENDING
 * row before contacting the SMTP server, and the outcome replaces it. A later
 * try of the same job reads that row: after SENT it does not send again;
 * after FAILED it sends again; after SENDING, the previous try stopped
 * before recording its outcome, so it sends again. Duplicates remain
 * possible in two cases: the server accepted the message but its reply was
 * lost (a timeout after the message was sent is recorded as FAILED), or the
 * server accepted it and the update to SENT failed or the process stopped
 * before it. While the database is down, sends are not recorded and every
 * try sends.
 *
 * Without SMTP_HOST nothing is sent: the email is logged (LOGGED), which is
 * how development and tests run.
 *
 * The daily cap is counted before sending, so alerts sent at the same moment
 * can pass it by a few.
 */
@Injectable()
export class OutboundMail {
  private readonly logger = new Logger(OutboundMail.name);

  private transport?: ReturnType<typeof smtpTransport>;

  constructor(
    private readonly prisma: PrismaService,
    private readonly config: AppConfig,
    private readonly metrics: MetricsService,
  ) {}

  async send(message: OutgoingMessage): Promise<SendOutcome> {
    if (message.to.length === 0) {
      throw new Error(`no recipients for a ${message.kind} email`);
    }
    const earlier = await this.earlierTry(message);
    if (earlier?.status === "SENT") return { status: "ALREADY_SENT" };
    if (earlier?.status === "OVER_BUDGET") return { status: "OVER_BUDGET" };
    if (
      message.periodKey !== null &&
      (await this.alreadySent(message.kind, message.periodKey))
    ) {
      return { status: "ALREADY_SENT" };
    }
    if (message.kind === "OPS_ALERT" && (await this.opsAlertCapReached())) {
      await this.record(message, { status: "OVER_BUDGET" }, earlier);
      return { status: "OVER_BUDGET" };
    }
    const smtp = this.config.mail.smtp;
    if (smtp === null) {
      this.logger.log(
        `would send ${message.kind} "${message.subject}" to ${message.to.length} recipient(s); SMTP_HOST is not set`,
      );
      return { status: "LOGGED" };
    }
    if (earlier?.status === "SENDING") {
      this.logger.warn(
        `a ${message.kind} email's previous try did not record its outcome; sending it again`,
      );
    }
    const claimed = await this.claim(message, earlier);
    if (claimed === "TAKEN") {
      return {
        status: "FAILED",
        error: "another try of this email is under way",
      };
    }
    const outcome = await this.deliver(message, smtp);
    await this.record(message, outcome, claimed);
    if (outcome.status === "FAILED") {
      this.metrics.emailFailures.inc({ kind: message.kind });
      this.logger.warn(`${message.kind} email not sent: ${outcome.error}`);
    }
    return outcome;
  }

  /**
   * Emails `to` one digest of the operator alerts held back by the daily
   * cap, if the cap now allows an email, and marks them listed. Returns how
   * many it listed. Run hourly by the maintenance queue.
   */
  async sendDigest(to: readonly string[]): Promise<number> {
    if (to.length === 0 || (await this.opsAlertCapReached())) return 0;
    const held = await this.prisma.outboundEmail.findMany({
      where: { kind: "OPS_ALERT", status: "OVER_BUDGET", digestedAt: null },
      orderBy: { createdAt: "asc" },
      take: DIGEST_LIMIT,
      select: { id: true, subject: true, createdAt: true },
    });
    if (held.length === 0) return 0;
    const lines = held.map(
      (alert) => `- ${alert.createdAt.toISOString()} ${alert.subject}`,
    );
    const outcome = await this.send({
      kind: "OPS_ALERT",
      periodKey: null,
      to,
      subject: `Loreum alerts: ${held.length} held back by the daily limit`,
      text: `These alerts were not emailed because the day's limit of ${OPS_ALERT_DAILY_CAP} alert emails was reached:\n${lines.join("\n")}`,
    });
    if (outcome.status !== "SENT" && outcome.status !== "LOGGED") return 0;
    await this.prisma.outboundEmail.updateMany({
      where: { id: { in: held.map((alert) => alert.id) } },
      data: { digestedAt: new Date() },
    });
    return held.length;
  }

  /** Whether a try of the email with this idempotency key is recorded. */
  async wasTried(idempotencyKey: string): Promise<boolean> {
    const tries = await this.prisma.outboundEmail.count({
      where: { idempotencyKey },
    });
    return tries > 0;
  }

  private async alreadySent(
    kind: OutboundEmailKind,
    periodKey: string,
  ): Promise<boolean> {
    const sent = await this.prisma.outboundEmail.findFirst({
      where: { kind, periodKey, status: "SENT" },
      select: { id: true },
    });
    return sent !== null;
  }

  /** Whether today's operator alert emails have reached the cap. Unknown when the database fails: the alert goes. */
  private async opsAlertCapReached(): Promise<boolean> {
    const now = new Date();
    const startOfDay = new Date(
      Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()),
    );
    try {
      const sent = await this.prisma.outboundEmail.count({
        where: {
          kind: "OPS_ALERT",
          status: "SENT",
          createdAt: { gte: startOfDay },
        },
      });
      return sent >= OPS_ALERT_DAILY_CAP;
    } catch (error) {
      this.logger.warn(
        `could not count today's alert emails (${errorName(error)}); sending without the daily cap`,
      );
      return false;
    }
  }

  /** The row an earlier try of a keyed email wrote, if any. */
  private async earlierTry(
    message: OutgoingMessage,
  ): Promise<RecordedTry | null> {
    if (!message.idempotencyKey) return null;
    try {
      return await this.prisma.outboundEmail.findUnique({
        where: { idempotencyKey: message.idempotencyKey },
        select: { id: true, status: true, attempts: true },
      });
    } catch (error) {
      this.logger.warn(
        `could not read earlier tries of a ${message.kind} email (${errorName(error)}); sending without the check`,
      );
      return null;
    }
  }

  /**
   * Marks a keyed email SENDING before it goes to the server. TAKEN when
   * another try claimed it since `earlier` was read; null for an email
   * without a key, or when the database failed, so the outcome is recorded
   * as a new row.
   */
  private async claim(
    message: OutgoingMessage,
    earlier: RecordedTry | null,
  ): Promise<RecordedTry | "TAKEN" | null> {
    const key = message.idempotencyKey;
    if (!key) return null;
    try {
      if (earlier === null) {
        return await this.prisma.outboundEmail.create({
          data: {
            ...this.columns(message),
            status: "SENDING",
            idempotencyKey: key,
            attempts: 1,
          },
          select: { id: true, status: true, attempts: true },
        });
      }
      // Conditional on the try count read, so of two tries that read the
      // same row only one sends.
      const { count } = await this.prisma.outboundEmail.updateMany({
        where: { id: earlier.id, attempts: earlier.attempts },
        data: {
          status: "SENDING",
          attempts: earlier.attempts + 1,
          error: null,
        },
      });
      return count === 1
        ? { ...earlier, status: "SENDING", attempts: earlier.attempts + 1 }
        : "TAKEN";
    } catch (error) {
      if (isUniqueViolation(error)) return "TAKEN";
      this.logger.warn(
        `could not record a ${message.kind} email before sending it (${errorName(error)}); sending without a record`,
      );
      return null;
    }
  }

  private async deliver(
    message: OutgoingMessage,
    smtp: SmtpSettings,
  ): Promise<SendOutcome> {
    this.transport ??= smtpTransport(smtp);
    try {
      const info = await this.transport.sendMail({
        from: senderFor(message.kind, this.config.mail.from),
        to: [...message.to],
        subject: message.subject,
        text: message.text,
        ...(message.listUnsubscribeUrl && {
          headers: {
            "List-Unsubscribe": `<${message.listUnsubscribeUrl}>`,
            "List-Unsubscribe-Post": "List-Unsubscribe=One-Click",
          },
        }),
      });
      if (info.rejected.length > 0) {
        this.logger.warn(
          `the SMTP server refused ${info.rejected.length} of ${message.to.length} recipient(s) of a ${message.kind} email`,
        );
      }
      return { status: "SENT", providerMessageId: info.messageId };
    } catch (error) {
      return { status: "FAILED", error: smtpError(error) };
    }
  }

  /**
   * Records an outcome: on the claimed row of a keyed email, or as a new row.
   * A database failure is logged and not thrown, so an email that went out
   * is still reported as sent.
   */
  private async record(
    message: OutgoingMessage,
    outcome: SendOutcome,
    row: RecordedTry | null,
  ): Promise<void> {
    if (outcome.status === "LOGGED" || outcome.status === "ALREADY_SENT") {
      return;
    }
    const result = {
      status: outcome.status,
      providerMessageId:
        outcome.status === "SENT" ? outcome.providerMessageId : null,
      error: outcome.status === "FAILED" ? outcome.error : null,
    };
    try {
      if (row) {
        await this.prisma.outboundEmail.update({
          where: { id: row.id },
          data: result,
        });
      } else {
        await this.prisma.outboundEmail.create({
          data: {
            ...this.columns(message),
            ...result,
            idempotencyKey: message.idempotencyKey ?? null,
          },
        });
      }
    } catch (error) {
      this.logger.warn(
        `could not record a ${message.kind} email that was ${outcome.status} (${errorName(error)})`,
      );
    }
  }

  private columns(message: OutgoingMessage) {
    return {
      kind: message.kind,
      periodKey: message.periodKey,
      recipientCount: message.to.length,
      subject: message.subject,
    };
  }
}

/**
 * The From header. Operator alerts use MAIL_FROM as set. Email to users
 * comes from "Loreum" at MAIL_FROM's address, since a name such as "Loreum
 * alerts" suits only the operator.
 */
export function senderFor(kind: OutboundEmailKind, mailFrom: string): string {
  if (kind === "OPS_ALERT" || kind === "FIRST_VAT_SALE") return mailFrom;
  const address =
    /<([^<>\s]+@[^<>\s]+)>\s*$/.exec(mailFrom)?.[1] ?? mailFrom.trim();
  return `Loreum <${address}>`;
}

/**
 * Port 465 is implicit TLS. Any other port must upgrade with STARTTLS before
 * logging in, so the password never crosses the network in clear text.
 */
function smtpTransport(smtp: SmtpSettings) {
  return nodemailer.createTransport({
    host: smtp.host,
    port: smtp.port,
    secure: smtp.port === 465,
    requireTLS: smtp.port !== 465,
    ...(smtp.auth && { auth: smtp.auth }),
    connectionTimeout: SMTP_TIMEOUT_MS,
    greetingTimeout: SMTP_TIMEOUT_MS,
    socketTimeout: SMTP_TIMEOUT_MS,
  });
}

/**
 * A failed send as its SMTP reply code and nodemailer's error code, such as
 * "SMTP server answered 535 (EAUTH)". The server's reply text is left out:
 * it can quote addresses.
 */
function smtpError(error: unknown): string {
  const code: unknown =
    typeof error === "object" && error !== null
      ? Reflect.get(error, "code")
      : undefined;
  const reply: unknown =
    typeof error === "object" && error !== null
      ? Reflect.get(error, "responseCode")
      : undefined;
  const name =
    typeof code === "string" && /^E[A-Z0-9_]{1,31}$/.test(code)
      ? code
      : errorName(error);
  return typeof reply === "number"
    ? `SMTP server answered ${reply} (${name})`
    : `SMTP send failed (${name})`;
}

function isUniqueViolation(error: unknown): boolean {
  return (
    typeof error === "object" &&
    error !== null &&
    Reflect.get(error, "code") === "P2002"
  );
}

function errorName(error: unknown): string {
  return error instanceof Error ? error.name : "unknown error";
}
