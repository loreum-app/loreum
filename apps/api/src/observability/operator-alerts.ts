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
 * identifiers (see describeTracker). Never throws: a failed delivery is
 * logged and must not affect the request that raised it.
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

  async raise(key: string, message: string): Promise<void> {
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
    await this.deliver(key, message);
  }

  private holdBack(key: string) {
    this.heldBack.set(key, (this.heldBack.get(key) ?? 0) + 1);
    if (this.summaryTimer) return;
    const wait = Math.max(0, this.hourStart + 60 * 60_000 - Date.now());
    this.summaryTimer = setTimeout(() => void this.sendSummary(), wait);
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
