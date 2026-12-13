import { Injectable, Logger } from "@nestjs/common";
import { AppConfig } from "../config/app.config";

/**
 * Posts operator alerts to ALERT_WEBHOOK_URL (Slack- or Discord-compatible)
 * and logs them. Never throws: an alert must not fail the work that raised it.
 */
@Injectable()
export class AlertWebhook {
  private readonly logger = new Logger("Alert");

  constructor(private readonly config: AppConfig) {}

  async send(message: string): Promise<void> {
    this.logger.warn(message);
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
