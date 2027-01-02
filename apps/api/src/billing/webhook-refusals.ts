import type { Clock } from "../common/clock";
import type { OperatorAlerts } from "../observability/operator-alerts";

const HOUR_MS = 60 * 60_000;
/** Refusals in an hour, with no delivery accepted between, that raise an alert. */
const ALERT_AFTER = 5;

/**
 * Notices when Stripe's events stop getting in, as they do when the webhook's
 * signing secret is wrong. Anyone can post to the webhook, so the alert is
 * sent once a day at most, however much is refused.
 */
export class WebhookRefusals {
  private count = 0;
  private since = 0;

  constructor(
    private clock: Clock,
    private alerts: OperatorAlerts,
  ) {}

  accepted(): void {
    this.count = 0;
  }

  refused(): void {
    const now = this.clock.now();
    if (this.count === 0 || now.getTime() - this.since > HOUR_MS) {
      this.count = 0;
      this.since = now.getTime();
    }
    this.count += 1;
    if (this.count !== ALERT_AFTER) return;
    void this.alerts.raiseOnce(
      `refused Stripe events ${now.toISOString().slice(0, 10)}`,
      `The Stripe webhook refused ${ALERT_AFTER} deliveries in a row because of their signature or mode. If Stripe shows failed deliveries, check that STRIPE_WEBHOOK_SECRET is the secret of the webhook endpoint. If it shows none, someone else posted them and nothing is wrong.`,
    );
  }
}
