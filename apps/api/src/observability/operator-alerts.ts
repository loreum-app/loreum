import { Inject, Injectable, Logger, OnModuleDestroy } from "@nestjs/common";
import { AppConfig } from "../config/app.config";

/** The part of a nodemailer transport alerts use; replaced in tests. */
export interface AlertMailTransport {
  sendMail(message: {
    from: string;
    to: string;
    subject: string;
    text: string;
  }): Promise<unknown>;
}

export const ALERT_MAIL_TRANSPORT = Symbol("ALERT_MAIL_TRANSPORT");

/**
 * nodemailer settings for the alert transport. Port 465 is SMTP over TLS;
 * any other port must upgrade with STARTTLS before the login is sent, unless
 * SMTP_INSECURE allows plaintext for local testing. Short timeouts keep a
 * slow or silent server from holding connections open.
 */
export function alertTransportOptions(
  email: NonNullable<AppConfig["observability"]["alertEmail"]>,
) {
  const { host, port, auth, insecure } = email.smtp;
  return {
    host,
    port,
    secure: port === 465,
    requireTLS: port !== 465 && !insecure,
    connectionTimeout: 5_000,
    greetingTimeout: 5_000,
    socketTimeout: 10_000,
    ...(auth && { auth }),
  };
}

/** One alert per key is delivered in this window; repeats are summarized. */
export const ALERT_KEY_WINDOW_MS = 60 * 60_000;
/** Alerts one API process delivers in an hour; the rest are summarized. */
export const MAX_ALERTS_PER_HOUR = 10;

/**
 * Sends operator alerts by email (SMTP, when ALERT_EMAIL_TO is set) and to
 * ALERT_WEBHOOK_URL (Slack- or Discord-compatible, when set), and logs every
 * one. Callers pass a key naming what the alert is about, such as the abuse
 * kind and the shortened client; a key is delivered once per
 * ALERT_KEY_WINDOW_MS, and a process delivers at most MAX_ALERTS_PER_HOUR in
 * an hour. Alerts held back are counted and sent as one summary at the end of
 * the hour, so a sustained attack sends a handful of messages, not thousands.
 *
 * Messages must not contain tokens or other secrets; callers shorten client
 * identifiers (see describeTracker). Delivery runs in the background: raise
 * returns at once, so the request that crossed a threshold is not held up by
 * a slow mail server, and a failed delivery is only logged.
 */
@Injectable()
export class OperatorAlerts implements OnModuleDestroy {
  private readonly logger = new Logger("Alert");
  private readonly lastSent = new Map<string, number>();
  private readonly heldBack = new Map<string, number>();
  private hourStart = 0;
  private sentThisHour = 0;
  private summaryTimer?: NodeJS.Timeout;

  constructor(
    private readonly config: AppConfig,
    @Inject(ALERT_MAIL_TRANSPORT)
    private readonly mail: AlertMailTransport | null,
  ) {}

  onModuleDestroy() {
    clearTimeout(this.summaryTimer);
  }

  raise(key: string, message: string): void {
    this.logger.warn(message);
    const now = Date.now();
    if (now - this.hourStart >= 60 * 60_000) {
      this.hourStart = now;
      this.sentThisHour = 0;
    }
    const last = this.lastSent.get(key);
    const repeat = last !== undefined && now - last < ALERT_KEY_WINDOW_MS;
    if (repeat || this.sentThisHour >= MAX_ALERTS_PER_HOUR) {
      this.holdBack(key);
      return;
    }
    this.lastSent.set(key, now);
    this.sentThisHour += 1;
    this.inBackground(this.deliver(key, message));
  }

  /**
   * Lets the next alert with `key` through at once, for a condition that has
   * ended, such as a Redis outage, so that a new occurrence is reported.
   */
  forget(key: string): void {
    this.lastSent.delete(key);
  }

  private inBackground(delivery: Promise<void>) {
    delivery.catch((error: Error) =>
      this.logger.error(`Alert delivery failed: ${error.message}`),
    );
  }

  private holdBack(key: string) {
    this.heldBack.set(key, (this.heldBack.get(key) ?? 0) + 1);
    if (this.summaryTimer) return;
    const wait = Math.max(0, this.hourStart + 60 * 60_000 - Date.now());
    this.summaryTimer = setTimeout(
      () => this.inBackground(this.sendSummary()),
      wait,
    );
    this.summaryTimer.unref();
  }

  private async sendSummary() {
    this.summaryTimer = undefined;
    const held = [...this.heldBack.entries()].sort((a, b) => b[1] - a[1]);
    this.heldBack.clear();
    if (!held.length) return;
    const total = held.reduce((sum, [, count]) => sum + count, 0);
    const lines = held.slice(0, 20).map(([key, count]) => `- ${key}: ${count}`);
    if (held.length > 20) lines.push(`- and ${held.length - 20} more`);
    await this.deliver(
      "alerts held back",
      `${total} more alert${total === 1 ? " was" : "s were"} held back in the last hour:\n${lines.join("\n")}`,
    );
  }

  /** `key` doubles as the email subject: it is short and names the cause. */
  private async deliver(key: string, message: string) {
    await Promise.all([this.email(key, message), this.webhook(message)]);
  }

  private async email(key: string, message: string) {
    const settings = this.config.observability.alertEmail;
    if (!settings || !this.mail) return;
    try {
      await this.mail.sendMail({
        from: settings.from,
        to: settings.to,
        subject: `Loreum alert: ${key}`,
        text: `${message}\n\nSent by the Loreum API. Alerts on the same subject are sent at most once an hour.`,
      });
    } catch (error) {
      // The SMTP error text names the server, never the password.
      this.logger.error(`Alert email failed: ${(error as Error).message}`);
    }
  }

  private async webhook(message: string) {
    const url = this.config.observability.alertWebhookUrl;
    if (!url) return;
    try {
      // `text` is Slack's field and `content` is Discord's.
      const response = await fetch(url, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ text: message, content: message }),
        signal: AbortSignal.timeout(5000),
      });
      if (!response.ok) {
        this.logger.error(`Alert webhook answered ${response.status}`);
      }
    } catch (error) {
      // The URL is a secret, so only the error text is logged.
      this.logger.error(`Alert webhook failed: ${(error as Error).message}`);
    }
  }
}
