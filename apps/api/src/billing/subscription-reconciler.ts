import { Inject, Injectable, Logger } from "@nestjs/common";
import Stripe from "stripe";
import { Clock } from "../common/clock";
import { AppConfig } from "../config/app.config";
import { PrismaService } from "../prisma/prisma.service";
import { OperatorAlerts } from "../observability/operator-alerts";
import { PAST_DUE_DAYS, pastDueCutoff } from "./account-plan";
import { BillingService, SubscriptionMissing } from "./billing.service";
import { FirstVatSales } from "./first-vat-sales";
import { STRIPE_CLIENT } from "./stripe-subscription";

const MINUTE_MS = 60_000;
const HOUR_MS = 60 * MINUTE_MS;
/** Every live subscription is compared with Stripe this often. */
const CHECK_EVERY_MS = 24 * HOUR_MS;
/** One whose state is about to change, or should have, on each hourly run. */
const CHECK_SOON_MS = 50 * MINUTE_MS;
/** The most subscriptions one run reads from each source. */
const MAX_CHECKS = 200;
const MAX_LISTED = 1_000;
/** Stops a run that Stripe isn't answering. */
const MAX_FAILURES = 3;
/**
 * More subscriptions than this missing from Stripe in one run mean that the
 * key is for another account, not that they all ended.
 */
const MAX_MISSING = 3;

/**
 * Reads subscriptions from Stripe again on a schedule (the hourly
 * stripe-subscriptions maintenance job), for webhook events that never
 * arrived. Each goes through BillingService.syncSubscription, as an event
 * does, so a run can be repeated or overlap with the webhook. Does nothing
 * while billing is off.
 */
@Injectable()
export class SubscriptionReconciler {
  private readonly logger = new Logger(SubscriptionReconciler.name);

  constructor(
    private prisma: PrismaService,
    private config: AppConfig,
    private clock: Clock,
    private billing: BillingService,
    private vatSales: FirstVatSales,
    private alerts: OperatorAlerts,
    @Inject(STRIPE_CLIENT) private stripe: Stripe | null,
  ) {}

  /** Returns how many subscriptions it read; throws when some failed. */
  async run(): Promise<number> {
    if (!this.config.billing.enabled || !this.stripe) return 0;
    await this.vatSales.notify();
    const ids = new Set([
      ...(await this.unknownToLoreum(this.stripe)),
      ...(await this.due()),
    ]);
    let read = 0;
    let failed = 0;
    const missing: string[] = [];
    for (const id of ids) {
      try {
        await this.billing.syncSubscription(id);
        read += 1;
      } catch (error) {
        if (error instanceof SubscriptionMissing) {
          missing.push(id);
          if (missing.length > MAX_MISSING) break;
          continue;
        }
        failed += 1;
        this.logger.error(
          `Couldn't compare subscription ${id} with Stripe: ${error instanceof Error ? error.message : "unknown error"}`,
        );
        // It goes to the back of the line, so one that always fails doesn't
        // keep the others from being read.
        await this.prisma.subscription.updateMany({
          where: { externalSubscriptionId: id },
          data: { stripeCheckedAt: this.clock.now() },
        });
        if (failed >= MAX_FAILURES) break;
      }
    }
    if (missing.length > MAX_MISSING) {
      throw new Error(
        `Stripe has none of the subscriptions ${missing.join(", ")}, so no plan was ended; check that STRIPE_SECRET_KEY is for the right Stripe account and mode`,
      );
    }
    for (const id of missing) await this.billing.endMissingSubscription(id);
    await this.alertLongPastDue();
    if (failed > 0) {
      throw new Error(
        `${failed} of ${ids.size} subscriptions couldn't be compared with Stripe`,
      );
    }
    return read;
  }

  /**
   * Tells the operators about a subscription whose plan ended because it was
   * past due for too long: Stripe should have ended it by then, and still
   * sends its customer invoices.
   */
  private async alertLongPastDue(): Promise<void> {
    const rows = await this.prisma.subscription.findMany({
      where: {
        status: "PAST_DUE",
        pastDueSince: { lte: pastDueCutoff(this.clock.now()) },
      },
      select: { userId: true, externalSubscriptionId: true },
    });
    for (const { userId, externalSubscriptionId: id } of rows) {
      await this.alerts.raiseOnce(
        `plan unpaid for ${PAST_DUE_DAYS} days ${id}`,
        `Stripe subscription ${id} of account ${userId} has been past due for ${PAST_DUE_DAYS} days, so Loreum ended the plan. Cancel the subscription in Stripe, and set Stripe to cancel a subscription when its payment retries run out.`,
      );
    }
  }

  /**
   * Live subscriptions due for a check: all of them daily, and hourly those
   * past due, past their period's end, or past the time to pay for a change.
   */
  private async due(): Promise<string[]> {
    const now = this.clock.now();
    const before = (ms: number) => new Date(now.getTime() - ms);
    const rows = await this.prisma.subscription.findMany({
      where: {
        externalSubscriptionId: { not: null },
        status: { not: "CANCELED" },
        OR: [
          { stripeCheckedAt: null },
          { stripeCheckedAt: { lt: before(CHECK_EVERY_MS) } },
          {
            stripeCheckedAt: { lt: before(CHECK_SOON_MS) },
            OR: [
              { status: "PAST_DUE" },
              { currentPeriodEnd: { lt: now } },
              { changePayBy: { not: null } },
            ],
          },
        ],
      },
      select: { externalSubscriptionId: true },
      orderBy: { stripeCheckedAt: { sort: "asc", nulls: "first" } },
      take: MAX_CHECKS,
    });
    return rows.map((row) => row.externalSubscriptionId!);
  }

  /**
   * Subscriptions that are live in Stripe and that no account has as a live
   * one: the customer pays, and the event that grants the plan was lost.
   */
  private async unknownToLoreum(stripe: Stripe): Promise<string[]> {
    // Without a status, Stripe lists every subscription that isn't canceled.
    const listed = await stripe.subscriptions
      .list({ limit: 100 })
      .autoPagingToArray({ limit: MAX_LISTED });
    if (listed.length === MAX_LISTED) {
      this.logger.warn(
        `Compared only the newest ${MAX_LISTED} live Stripe subscriptions`,
      );
    }
    const bought = listed.filter(
      (subscription) =>
        ["active", "trialing", "past_due"].includes(subscription.status) &&
        subscription.metadata.userId,
    );
    const known = await this.prisma.subscription.findMany({
      where: {
        externalSubscriptionId: { in: bought.map(({ id }) => id) },
        status: { not: "CANCELED" },
      },
      select: { externalSubscriptionId: true },
    });
    const users = await this.prisma.user.findMany({
      where: { id: { in: bought.map(({ metadata }) => metadata.userId!) } },
      select: { id: true },
    });
    const knownIds = new Set(known.map((row) => row.externalSubscriptionId));
    const userIds = new Set(users.map((user) => user.id));
    return bought
      .filter(
        ({ id, metadata }) =>
          !knownIds.has(id) && userIds.has(metadata.userId!),
      )
      .map(({ id }) => id);
  }
}
