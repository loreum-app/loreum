import { Injectable, Logger } from "@nestjs/common";
import { z } from "zod";
import { AppConfig } from "../config/app.config";
import { PrismaService } from "../prisma/prisma.service";

export type OutboundEmailKind = "OPS_ALERT";

export interface OutgoingMessage {
  kind: OutboundEmailKind;
  /** The period a recurring email covers; at most one is sent per kind and period. Null for operator alerts. */
  periodKey: string | null;
  to: readonly string[];
  subject: string;
  /** Plain text only: nothing to escape and nothing for a mail client to load. */
  text: string;
  /**
   * Sent as Resend's Idempotency-Key: Resend sends one email for any number
   * of requests with the same key, so a retry after a send that timed out
   * cannot send it twice. The queue passes its job id.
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
const SEND_TIMEOUT_MS = 10_000;
/** The most held-back alerts one digest lists; the rest follow in the next. */
const DIGEST_LIMIT = 50;

/** Resend's answer to a send: the email's id on success. */
const ResendSent = z.object({ id: z.string().min(1) });
/** Resend's error body. Only `name` is kept: a fixed code such as rate_limit_exceeded. Its message can quote addresses. */
const ResendError = z.object({ name: z.string().regex(/^[a-z_]{1,64}$/) });

/**
 * Sends email through Resend's API and records each attempt in
 * outbound_emails without its body. The design follows perpetual-docketing's
 * OutboundMail. A refused or failed send is an outcome, not an exception: the
 * queue job that sends an alert throws on FAILED so the retry ladder tries
 * again, and the direct path (an alert about Redis itself) only logs it. A
 * database failure while recording is logged, and the outcome still
 * returned, so an email that went is not sent again.
 *
 * Without RESEND_API_KEY nothing is sent: the email is logged (LOGGED), which
 * is how development and tests run.
 *
 * The daily cap is counted before sending, so alerts sent at the same moment
 * can pass it by a few.
 */
@Injectable()
export class OutboundMail {
  private readonly logger = new Logger(OutboundMail.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly config: AppConfig,
  ) {}

  async send(message: OutgoingMessage): Promise<SendOutcome> {
    if (message.to.length === 0) {
      throw new Error(`no recipients for a ${message.kind} email`);
    }
    if (
      message.periodKey !== null &&
      (await this.alreadySent(message.kind, message.periodKey))
    ) {
      return { status: "ALREADY_SENT" };
    }
    if (message.kind === "OPS_ALERT" && (await this.opsAlertCapReached())) {
      await this.record(message, { status: "OVER_BUDGET" });
      return { status: "OVER_BUDGET" };
    }
    const apiKey = this.config.mail.apiKey;
    if (apiKey === null) {
      this.logger.log(
        `would send ${message.kind} "${message.subject}" to ${message.to.length} recipient(s); RESEND_API_KEY is not set`,
      );
      return { status: "LOGGED" };
    }
    const outcome = await this.post(message, apiKey);
    await this.record(message, outcome);
    if (outcome.status === "FAILED") {
      this.logger.warn(`${message.kind} email not sent: ${outcome.error}`);
    }
    return outcome;
  }

  /**
   * Emails one digest of the operator alerts held back by the daily cap, if
   * the cap now allows an email, and marks them listed. Returns how many it
   * listed. Run hourly by the maintenance queue.
   */
  async sendDigest(): Promise<number> {
    const to = this.config.mail.alertTo;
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

  private async post(
    message: OutgoingMessage,
    apiKey: string,
  ): Promise<SendOutcome> {
    const { baseUrl, from } = this.config.mail;
    let response: Response;
    try {
      response = await fetch(`${baseUrl}/emails`, {
        method: "POST",
        headers: {
          Accept: "application/json",
          "Content-Type": "application/json",
          Authorization: `Bearer ${apiKey}`,
          // Resend refuses a request without a User-Agent.
          "User-Agent": "loreum-api",
          ...(message.idempotencyKey && {
            "Idempotency-Key": message.idempotencyKey,
          }),
        },
        body: JSON.stringify({
          from,
          to: message.to,
          subject: message.subject,
          text: message.text,
        }),
        signal: AbortSignal.timeout(SEND_TIMEOUT_MS),
      });
    } catch (error) {
      return {
        status: "FAILED",
        error: `Resend could not be reached (${errorName(error)}${networkCode(error)})`,
      };
    }
    const body: unknown = await response.json().catch(() => null);
    const sent = ResendSent.safeParse(body);
    if (response.ok && sent.success) {
      return { status: "SENT", providerMessageId: sent.data.id };
    }
    const refused = ResendError.safeParse(body);
    const name = refused.success ? ` (${refused.data.name})` : "";
    return {
      status: "FAILED",
      error: `Resend answered ${response.status}${name}`,
    };
  }

  private async record(
    message: OutgoingMessage,
    outcome: SendOutcome,
  ): Promise<void> {
    if (outcome.status === "LOGGED" || outcome.status === "ALREADY_SENT") {
      return;
    }
    try {
      await this.prisma.outboundEmail.create({
        data: {
          kind: message.kind,
          periodKey: message.periodKey,
          recipientCount: message.to.length,
          subject: message.subject,
          status: outcome.status,
          providerMessageId:
            outcome.status === "SENT" ? outcome.providerMessageId : null,
          error: outcome.status === "FAILED" ? outcome.error : null,
        },
      });
    } catch (error) {
      this.logger.warn(
        `could not record a ${message.kind} email that was ${outcome.status} (${errorName(error)})`,
      );
    }
  }
}

function errorName(error: unknown): string {
  return error instanceof Error ? error.name : "unknown error";
}

/** The system error code behind a failed fetch, such as ECONNREFUSED, as ", CODE"; empty when there is none. */
function networkCode(error: unknown): string {
  const cause: unknown = error instanceof Error ? error.cause : undefined;
  const code: unknown =
    typeof cause === "object" && cause !== null
      ? Reflect.get(cause, "code")
      : undefined;
  return typeof code === "string" && /^[A-Z][A-Z0-9_]*$/.test(code)
    ? `, ${code}`
    : "";
}
