import { Injectable, Logger, OnModuleDestroy } from "@nestjs/common";
import { EventEmitter2 } from "@nestjs/event-emitter";
import { AppConfig } from "../config/app.config";
import { OutboundMail, OutgoingMessage } from "../mail/outbound-mail";
import { OperatorRecipients } from "./operator-recipients";

/** One alert per key is delivered in this window; repeats are summarized. */
export const ALERT_KEY_WINDOW_MS = 60 * 60_000;
/** Alerts one API process delivers in an hour; the rest are summarized. */
export const MAX_ALERTS_PER_HOUR = 10;

/**
 * Sends operator alerts by email (through OutboundMail) to the admins who
 * turned them on, or ALERT_EMAIL_TO while none has (see
 * OperatorRecipients), and to ALERT_WEBHOOK_URL (Slack- or Discord-compatible, when set), and logs
 * every one. Callers pass a key naming what the alert is about, such as the abuse
 * kind and the client; a key is delivered once per
 * ALERT_KEY_WINDOW_MS, and a process delivers at most MAX_ALERTS_PER_HOUR in
 * an hour. Alerts held back are counted and sent as one summary at the end of
 * the hour, so a sustained attack sends a handful of messages, not thousands.
 *
 * Messages must not contain tokens or other secrets.
 *
 * An email is queued (the email.send event becomes a send-email job on the
 * notifications queue, sent on the retry ladder), so the request that crossed
 * a threshold only adds a job to Redis. An alert about Redis itself cannot go
 * through a queue kept in Redis: raise with `direct` sends it from this
 * process in the background, with OutboundMail's timeout. OutboundMail adds a
 * daily cap across all processes, with a digest of what it held back.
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
    private readonly events: EventEmitter2,
    private readonly mail: OutboundMail,
    private readonly recipients: OperatorRecipients,
  ) {}

  onModuleDestroy() {
    clearTimeout(this.summaryTimer);
  }

  raise(
    key: string,
    message: string,
    options: { direct?: boolean; once?: boolean } = {},
  ): void {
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
    // Delivery runs in the background and logs its own failures, so an
    // alert raised on the request path never fails or delays the request.
    this.deliver(key, message, options);
  }

  /**
   * Raises an alert whose email is sent once, however often and by whichever
   * process it is raised, for a condition that is found again on every check.
   */
  async raiseOnce(key: string, message: string): Promise<void> {
    if (await this.mail.wasTried(onceKey(key))) return;
    this.raise(key, message, { once: true });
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
    this.summaryTimer = setTimeout(() => this.sendSummary(), wait);
    this.summaryTimer.unref();
  }

  private sendSummary(): void {
    this.summaryTimer = undefined;
    const held = [...this.heldBack.entries()].sort((a, b) => b[1] - a[1]);
    this.heldBack.clear();
    if (!held.length) return;
    const total = held.reduce((sum, [, count]) => sum + count, 0);
    const lines = held.slice(0, 20).map(([key, count]) => `- ${key}: ${count}`);
    if (held.length > 20) lines.push(`- and ${held.length - 20} more`);
    this.deliver(
      "alerts held back",
      `${total} more alert${total === 1 ? " was" : "s were"} held back in the last hour:\n${lines.join("\n")}`,
      {},
    );
  }

  private deliver(
    key: string,
    message: string,
    options: { direct?: boolean; once?: boolean },
  ) {
    this.inBackground(this.webhook(message));
    this.inBackground(this.email(key, message, options));
  }

  /** `key` doubles as the email subject: it is short and names the cause. */
  private async email(
    key: string,
    message: string,
    { direct, once }: { direct?: boolean; once?: boolean },
  ) {
    const to = await this.recipients.list();
    if (to.length === 0) return;
    const email: OutgoingMessage = {
      kind: "OPS_ALERT",
      periodKey: null,
      to,
      subject: `Loreum alert: ${key}`,
      text: `${message}\n\nSent by the Loreum API. Alerts on the same subject are sent at most once an hour.`,
      ...(once && { idempotencyKey: onceKey(key) }),
    };
    if (direct) {
      const outcome = await this.mail.send(email);
      if (outcome.status === "FAILED") {
        this.logger.error(`Alert email failed: ${outcome.error}`);
      }
    } else {
      this.events.emit("email.send", email);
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

function onceKey(key: string): string {
  return `alert-${key}`;
}
