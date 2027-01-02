import {
  BadGatewayException,
  BadRequestException,
  ConflictException,
  HttpException,
  HttpStatus,
  Inject,
  Injectable,
  Logger,
  NotFoundException,
} from "@nestjs/common";
import type {
  CheckoutResult,
  CheckoutStart,
  PaidPlan,
  PlanChange,
} from "@loreum/types";
import Stripe from "stripe";
import { Prisma } from "../../generated/prisma/client";
import type { Tx } from "../audit/record-snapshot";
import { AppConfig, StripeSettings } from "../config/app.config";
import { PrismaService } from "../prisma/prisma.service";
import { ADDON_BLOCK_BYTES, EntitlementsService } from "./entitlements.service";
import { lockAccount, PlanLimitsService } from "./plan-limits.service";
import { paysForPlan, PLAN_RANK, readAccountPlan } from "./account-plan";
import { HistoryNotices } from "./history-notices";
import {
  type AgreedQuote,
  type ChangeQuote,
  earliestProration,
  isOutdated,
  paidPlanOf,
  planChangedError,
  type PlannedUpdate,
  planUpdate,
  quoteOf,
  quoteOutdated,
  TEAM_NOT_SOLD,
} from "./plan-changes";
import { WebhookRefusals } from "./webhook-refusals";
import { Clock } from "../common/clock";
import {
  BillingInterval,
  checkoutUserIdOf,
  hasUnknownPrice,
  idOf,
  type PendingChange,
  pricesFor,
  STRIPE_CLIENT,
  subscriptionIdOf,
  subscriptionItems,
  subscriptionState,
  subscriptionStatus,
} from "./stripe-subscription";
import {
  type CheckoutPage,
  checkoutParams,
  type CheckoutPlan,
  isReusable,
  type Purchase,
} from "./checkout-sessions";
import { FirstVatSales } from "./first-vat-sales";
import { dollars, isMissing } from "./stripe-prices";
import { StripeTransactions } from "./stripe-transactions";
import { OperatorAlerts } from "../observability/operator-alerts";

/** The most storage add-on blocks one account can buy (1 TB). */
export const MAX_STORAGE_ADDON_BLOCKS = 100;
/** The most Team seats one account can buy without contacting Loreum. */
export const MAX_TEAM_SEATS = 100;

/** The note in Stripe on a second subscription that was refunded and canceled. */
const REFUNDED_DUPLICATE = "Refunded by Loreum as a second subscription";
const UNKNOWN_PLAN =
  "You already pay for a plan that we can't recognize yet. Please don't pay again. We're looking into it, and you can write to support@loreum.app.";
const NEEDS_PAID_PLAN = "This needs a paid plan.";

/** The storage that `blocks` add-on blocks give. */
function addonBytes(blocks: number): bigint {
  return BigInt(blocks) * BigInt(ADDON_BLOCK_BYTES);
}

/**
 * Stripe billing: Checkout for Pro and Team, Team seats, the customer portal,
 * storage add-ons, and the webhook that keeps each account's Subscription row in step with
 * Stripe. Every endpoint is refused while billing is off.
 *
 * The webhook never trusts an event's copy of a subscription or the order
 * events arrive in: each handled event names a subscription, which is read
 * from Stripe as it is now and written to the account under the
 * subscription's lock. Applying any event twice, or an old event after a
 * newer one, therefore writes the same state. Event ids are recorded as
 * well, in the same transaction, so a redelivered event does no work.
 * SubscriptionReconciler reads subscriptions the same way on a schedule, for
 * events that never arrived.
 *
 * Locks are always taken in one order: a subscription's, then its account's.
 */
@Injectable()
export class BillingService {
  private readonly logger = new Logger(BillingService.name);
  private readonly transactions: StripeTransactions;
  private readonly webhookRefusals: WebhookRefusals;

  constructor(
    private prisma: PrismaService,
    private config: AppConfig,
    private entitlements: EntitlementsService,
    private planLimits: PlanLimitsService,
    private clock: Clock,
    private alerts: OperatorAlerts,
    private vatSales: FirstVatSales,
    private history: HistoryNotices,
    @Inject(STRIPE_CLIENT) private stripe: Stripe | null,
  ) {
    this.transactions = new StripeTransactions(prisma);
    this.webhookRefusals = new WebhookRefusals(clock, alerts);
  }

  /** Whether accounts can buy a plan here. */
  private get checkoutAvailable(): boolean {
    return this.config.billing.enabled && this.stripe !== null;
  }

  /** What accounts can buy here; the pricing page asks. */
  availability(): { checkout: boolean; team: boolean } {
    const checkout = this.checkoutAvailable;
    return { checkout, team: checkout && this.entitlements.teamOnSale };
  }

  /** The account page's billing section. */
  async summary(userId: string) {
    const [
      entitlements,
      subscription,
      overLimit,
      membersOverLimit,
      historyCut,
      worldAllowance,
    ] = await Promise.all([
      this.entitlements.summary(userId),
      this.prisma.subscription.findUnique({ where: { userId } }),
      this.planLimits.notice(userId),
      this.planLimits.membersNotice(userId),
      this.history.upcomingCut(userId),
      this.planLimits.worldAllowance(userId),
    ]);
    const paid = subscription !== null && paysForPlan(subscription);
    return {
      ...entitlements,
      subscription: paid
        ? {
            plan: subscription.plan,
            seats: subscription.seats,
            status: subscription.status,
            billingInterval: subscription.billingInterval,
            currentPeriodEnd: subscription.currentPeriodEnd,
            cancelAtPeriodEnd: subscription.cancelAtPeriodEnd,
            addonBlocks: Number(
              subscription.addonStorageBytes / BigInt(ADDON_BLOCK_BYTES),
            ),
            changePayBy:
              subscription.changePayBy &&
              subscription.changePayBy > this.clock.now()
                ? subscription.changePayBy
                : null,
            pendingChange:
              subscription.pendingChange as unknown as PendingChange | null,
          }
        : null,
      // The portal also shows past invoices, so it stays open after a
      // subscription ends.
      canManageBilling:
        this.config.billing.enabled && subscription?.externalCustomerId != null,
      overLimit,
      membersOverLimit,
      historyCut,
      worldAllowance,
    };
  }

  /**
   * The Checkout session that sells `purchase`, in the web app's own page or
   * on Stripe's. The account's open session for the same purchase is handed
   * out again, so a second click or tab shows the checkout that is already
   * there. Someone who went to Stripe's page for this purchase gets that
   * session again, unless `replace` says to end it and pay in the web app.
   *
   * All other open checkouts are expired, under the account's lock, so the
   * account has one open checkout at a time and cannot pay for a plan twice
   * from two tabs. A plan already bought whose event hasn't arrived is saved
   * first, and the checkout is then refused. A checkout completed in the
   * moment before it could be expired still makes a second subscription,
   * which the webhook cancels and refunds (see applySubscription).
   */
  async startCheckout(
    userId: string,
    purchase: Purchase,
    { page, replace = false }: { page: CheckoutPage; replace?: boolean },
  ): Promise<CheckoutStart> {
    const { stripe, settings } = this.client();
    const { plan, interval } = purchase;
    const price = pricesFor(interval, settings)[plan.plan];
    if (price === null) throw new ConflictException(TEAM_NOT_SOLD);
    const embeds = page === "embedded" && settings.publishableKey !== null;
    await this.saveUnreportedPlan(stripe, settings, userId);
    const session = await this.transactions.run(userId, async (tx) => {
      await lockAccount(tx, userId);
      const customer = await this.customerFor(tx, userId, stripe, plan.plan);
      const paramsFor = (which: CheckoutPage) =>
        checkoutParams(which, purchase, {
          userId,
          customer,
          price,
          webUrl: this.config.webUrl,
        });
      const params = paramsFor(embeds ? "embedded" : "hosted");
      const wanted =
        embeds && !replace ? [params, paramsFor("hosted")] : [params];
      const open = await this.openCheckouts(stripe, customer);
      const now = this.clock.now();
      const found = wanted
        .map((each) => open.find((session) => isReusable(session, each, now)))
        .find((session) => session !== undefined);
      const reused = found ? await this.withAddress(stripe, found) : null;
      await this.expireCheckouts(
        stripe,
        open.filter((session) => session.id !== reused?.id),
      );
      return (
        reused ??
        this.call("start a checkout", () =>
          stripe.checkout.sessions.create(params),
        )
      );
    });
    if (!hasAddress(session)) {
      throw new BadGatewayException("Stripe did not return a checkout page.");
    }
    return {
      sessionId: session.id,
      url: session.url,
      clientSecret: session.url ? null : session.client_secret,
      publishableKey: settings.publishableKey,
    };
  }

  /**
   * What became of a checkout the account started. A paid one's plan is saved
   * here, the way the webhook saves it, so the customer has it when they come
   * back even if Stripe's event is late. Either may be first, or both at
   * once: the subscription's lock puts them in order, and each writes what
   * Stripe has by then. Another account's checkout is refused as if it
   * didn't exist.
   */
  async confirmCheckout(
    userId: string,
    sessionId: string,
  ): Promise<CheckoutResult> {
    const { stripe, settings } = this.client();
    const session = await this.call("check your payment", () =>
      orMissing(stripe.checkout.sessions.retrieve(sessionId)),
    );
    if (session?.client_reference_id !== userId) {
      throw new NotFoundException("We couldn't find this checkout.");
    }
    const status =
      session.status === "complete"
        ? await this.savePaidCheckout(stripe, settings, userId, session)
        : session.status === "expired"
          ? "expired"
          : "open";
    const { plan, seats } = await this.entitlements.accountPlan(userId);
    return { status, plan, seats };
  }

  /**
   * Saves the plan of a completed checkout, and tells what became of that
   * plan, whichever other one the account may have.
   */
  private async savePaidCheckout(
    stripe: Stripe,
    settings: StripeSettings,
    userId: string,
    session: Stripe.Checkout.Session,
  ): Promise<CheckoutResult["status"]> {
    if (!session.subscription) return "pending";
    const subscriptionId = idOf(session.subscription);
    const accountHasIt = async () => {
      const row = await this.prisma.subscription.findUnique({
        where: { userId },
      });
      return paysForPlan(row) && row?.externalSubscriptionId === subscriptionId;
    };
    if (await accountHasIt()) return "active";
    await this.syncOrEnd(subscriptionId);
    if (await accountHasIt()) return "active";
    const subscription = await this.call("check your payment", () =>
      orMissing(stripe.subscriptions.retrieve(subscriptionId)),
    );
    if (subscription && hasUnknownPrice(subscription, settings)) {
      return "pending";
    }
    if (subscription?.cancellation_details?.comment === REFUNDED_DUPLICATE) {
      return "refunded";
    }
    return session.payment_status === "unpaid" ? "pending" : "ended";
  }

  /**
   * Opens Stripe's customer portal, where the owner updates their card,
   * sees invoices, and cancels (at the end of the period, as the portal is
   * configured; see docs/DEPLOYMENT.md). Switching between monthly and
   * yearly is changeInterval's, not the portal's.
   */
  async openPortal(userId: string): Promise<{ url: string }> {
    const { stripe, settings } = this.client();
    const subscription = await this.prisma.subscription.findUnique({
      where: { userId },
      select: { externalCustomerId: true },
    });
    if (!subscription?.externalCustomerId) {
      throw new ConflictException(
        "You have no billing account yet. Choose a plan on the pricing page first.",
      );
    }
    const customer = subscription.externalCustomerId;
    const session = await this.call("open the billing portal", () =>
      stripe.billingPortal.sessions.create({
        customer,
        return_url: `${this.config.webUrl}/account#plan`,
        ...(settings.portalConfiguration && {
          configuration: settings.portalConfiguration,
        }),
      }),
    );
    return { url: session.url };
  }

  /**
   * Stripe's page for the payment the account still owes: the one a plan
   * change waits for, or a failed renewal. There the owner confirms it with
   * their bank or pays with another card. The webhook then saves the result.
   * Without an open invoice, a past-due account goes to the billing portal;
   * any other has nothing to pay, and its row takes Stripe's state.
   */
  async openPayment(userId: string): Promise<{ url: string }> {
    this.client();
    const row = await this.prisma.subscription.findUnique({
      where: { userId },
      select: { externalSubscriptionId: true },
    });
    const subscriptionId = row?.externalSubscriptionId;
    if (!subscriptionId) throw new ConflictException(NEEDS_PAID_PLAN);
    const subscription = await this.orEnded(subscriptionId, () =>
      this.readSubscription(subscriptionId),
    );
    const invoice = subscription.latest_invoice;
    if (
      invoice &&
      typeof invoice !== "string" &&
      invoice.status === "open" &&
      invoice.hosted_invoice_url
    ) {
      return { url: invoice.hosted_invoice_url };
    }
    if (subscriptionStatus(subscription.status) === "PAST_DUE") {
      return this.openPortal(userId);
    }
    await this.syncSubscription(subscriptionId);
    throw planChangedError("There's nothing left to pay.");
  }

  /**
   * What `change` would cost the account now. It reads Stripe without a lock
   * or a transaction and changes nothing. A change that the account can't
   * make is refused here already, so the owner sees why before they agree.
   */
  async previewChange(
    userId: string,
    change: PlanChange,
    shown: PaidPlan,
  ): Promise<ChangeQuote> {
    const { stripe, settings } = this.client();
    const subscriptionId = await this.paidSubscriptionOf(userId);
    const current = await this.orEnded(subscriptionId, () =>
      this.readSubscription(subscriptionId),
    );
    const planned = await this.plannedUpdate(
      this.prisma,
      userId,
      change,
      shown,
      current,
      settings,
    );
    if (planned === null) {
      await this.syncSubscription(subscriptionId);
      throw planChangedError("Your plan already has this change.");
    }
    if (planned instanceof ConflictException) {
      await this.syncSubscription(subscriptionId);
      throw planned;
    }
    return this.quote(
      stripe,
      current,
      settings,
      planned,
      Math.max(
        Math.floor(this.clock.now().getTime() / 1000),
        earliestProration(current),
      ),
    );
  }

  /**
   * Makes `change` to the account's paid plan, at the price in `agreed`. The
   * subscription is read and changed under its lock, and a refused or
   * repeated change still saves what Stripe has, so the next summary shows
   * the numbers the request was compared with. Members and worlds the plan
   * limits then follow the plan at once, without waiting for Stripe's event.
   *
   * Stripe works the price out again before the lock is taken, so that no
   * connection waits for it: a price other than the agreed one is refused.
   * Under the lock the subscription must still have the same latest invoice,
   * which every paid change and renewal replaces.
   *
   * Seats, storage, the move to Team, and the billing period are charged at
   * once and apply once paid: this then throws a 402 with the error code
   * `payment_unfinished`. Stripe keeps the day the period started when the
   * billing period changes, as subscriptions in its flexible billing mode do.
   * A change that takes seats or storage away applies now, and can't go below
   * the seats people are using or the storage their images use. Co-authors of
   * an account that moves to Pro get the usual member notice.
   *
   * A past-due plan can't change: Stripe decides whether a subscription is
   * paid by its latest invoice, so paying for a small change would make the
   * plan active again with the failed renewal still unpaid.
   */
  async changePlan(
    userId: string,
    change: PlanChange,
    shown: PaidPlan,
    agreed: AgreedQuote,
  ) {
    const { stripe, settings } = this.client();
    const subscriptionId = await this.paidSubscriptionOf(userId);
    const pricedAt = await this.orEnded(subscriptionId, () =>
      this.confirmPrice(userId, subscriptionId, change, shown, agreed),
    );

    // Returned rather than thrown inside the transaction, which would
    // otherwise undo the state it saved.
    const refusal = await this.transactions.run(userId, async (tx) => {
      await lockSubscription(tx, subscriptionId);
      // Held until the new number is saved, so nobody joins in a seat that
      // is being removed.
      if (change.change === "seats") await lockAccount(tx, userId);
      const current = await this.readSubscription(subscriptionId);
      const planned = await this.plannedUpdate(
        tx,
        userId,
        change,
        shown,
        current,
        settings,
      );
      if (planned === null || planned instanceof ConflictException) {
        await this.applySubscription(tx, stripe, current, settings, userId);
        return planned;
      }
      if (pricedAt !== latestInvoiceId(current)) return quoteOutdated();
      const updated = await this.call("change your plan", () =>
        stripe.subscriptions.update(subscriptionId, {
          items: planned.items,
          ...planned.behavior,
          ...(planned.behavior.proration_behavior !== "none" && {
            proration_date: agreed.prorationDate,
          }),
          expand: ["latest_invoice"],
        }),
      );
      await this.applySubscription(tx, stripe, updated, settings, userId);
      return updated.pending_update ? paymentUnfinished() : null;
    });
    await this.planLimits.reconcile(userId);
    if (refusal) throw refusal;
    return this.summary(userId);
  }

  /**
   * Throws unless the change still costs what the owner agreed to. Resolves
   * to the latest invoice that price was worked out after; null too when
   * there is nothing to charge, which changePlan finds again under the lock.
   */
  private async confirmPrice(
    userId: string,
    subscriptionId: string,
    change: PlanChange,
    shown: PaidPlan,
    agreed: AgreedQuote,
  ): Promise<string | null> {
    const { stripe, settings } = this.client();
    const current = await this.readSubscription(subscriptionId);
    const planned = await this.plannedUpdate(
      this.prisma,
      userId,
      change,
      shown,
      current,
      settings,
    );
    if (planned === null || planned instanceof ConflictException) return null;
    if (isOutdated(agreed, current, this.clock.now())) throw quoteOutdated();
    const price = await this.quote(
      stripe,
      current,
      settings,
      planned,
      agreed.prorationDate,
    );
    if (price.dueNow !== agreed.dueNow || price.credit !== agreed.credit) {
      throw quoteOutdated();
    }
    return latestInvoiceId(current);
  }

  /** The Stripe subscription the account pays for its plan with. */
  private async paidSubscriptionOf(userId: string): Promise<string> {
    const row = await this.prisma.subscription.findUnique({
      where: { userId },
    });
    if (!row?.externalSubscriptionId || !paysForPlan(row)) {
      throw new ConflictException(NEEDS_PAID_PLAN);
    }
    return row.externalSubscriptionId;
  }

  /**
   * Runs work on the account's subscription. When Stripe doesn't have the
   * subscription, the plan ends and the request is refused.
   */
  private async orEnded<T>(
    subscriptionId: string,
    work: () => Promise<T>,
  ): Promise<T> {
    try {
      return await work();
    } catch (error) {
      if (!(error instanceof SubscriptionMissing)) throw error;
      if (!(await this.endMissingSubscription(subscriptionId))) throw error;
      throw planChangedError("Your plan has ended.");
    }
  }

  /** planUpdate, with the refusals that depend on the account's state. */
  private async plannedUpdate(
    db: Tx,
    userId: string,
    change: PlanChange,
    shown: PaidPlan,
    current: Stripe.Subscription,
    settings: StripeSettings,
  ): Promise<PlannedUpdate | ConflictException | null> {
    const status = subscriptionStatus(current.status);
    if (status === "CANCELED" || !paidPlanOf(current, settings)) {
      return new ConflictException(NEEDS_PAID_PLAN);
    }
    const planned = planUpdate(change, shown, current, settings);
    if (planned === null || planned instanceof ConflictException) {
      return planned;
    }
    if (status === "PAST_DUE") {
      return new ConflictException(
        "Your last payment didn't go through. Pay it before you change your plan.",
      );
    }
    if (planned.takesAway) {
      await this.assertNotInUse(db, userId, change, planned.target);
    }
    return planned;
  }

  private async assertNotInUse(
    db: Tx,
    userId: string,
    change: PlanChange,
    target: PaidPlan,
  ): Promise<void> {
    if (change.change === "seats") {
      const used = 1 + (await this.entitlements.authorsInSeats(db, userId));
      const { complimentary } = await this.entitlements.accountPlan(userId, db);
      const given = complimentary?.plan === "TEAM" ? complimentary.seats : 0;
      if (Math.max(target.seats, given) < used) {
        throw new ConflictException(
          `${used} seats are in use, counting yours. Remove someone on a world's Members page first.`,
        );
      }
    }
    await this.entitlements.assertImagesFit(db, userId, {
      plan: target.plan,
      seats: target.seats,
      addonStorageBytes: addonBytes(target.blocks),
    });
  }

  /** What Stripe would charge or credit for the update now. */
  private async quote(
    stripe: Stripe,
    subscription: Stripe.Subscription,
    settings: StripeSettings,
    { items, behavior }: PlannedUpdate,
    prorationDate: number,
  ): Promise<ChangeQuote> {
    const { currentPeriodEnd, cancelAtPeriodEnd } = subscriptionState(
      subscription,
      settings,
    );
    const renewsAt = cancelAtPeriodEnd ? null : currentPeriodEnd;
    if (behavior.proration_behavior === "none") {
      return {
        prorationDate,
        dueNow: 0,
        tax: 0,
        creditUsed: 0,
        credit: 0,
        renewsAt,
      };
    }
    const invoice = await this.call("work out the price", () =>
      stripe.invoices.createPreview({
        subscription: subscription.id,
        subscription_details: {
          items,
          proration_behavior: behavior.proration_behavior,
          proration_date: prorationDate,
        },
      }),
    );
    return quoteOf(invoice, prorationDate, renewsAt);
  }

  /**
   * Verifies and applies one webhook delivery. Throws BadRequest for a body
   * Stripe did not sign, so it is not retried; any other failure reaches
   * Stripe as an error and Stripe delivers the event again later.
   */
  async handleWebhook(
    body: Buffer,
    signature: string | undefined,
  ): Promise<void> {
    const { stripe, settings } = this.client();
    if (!signature) {
      throw new BadRequestException("Missing the Stripe-Signature header.");
    }
    let event: Stripe.Event;
    try {
      event = stripe.webhooks.constructEvent(
        body,
        signature,
        settings.webhookSecret,
      );
    } catch {
      this.webhookRefusals.refused();
      throw new BadRequestException("The webhook signature does not match.");
    }
    // A test-mode event can't carry a live signature, but an endpoint set
    // up in the wrong mode would; refuse it before it changes any account.
    if (event.livemode !== settings.livemode) {
      this.webhookRefusals.refused();
      throw new BadRequestException(
        `This API uses a ${settings.livemode ? "live" : "test"} Stripe key and refuses ${event.livemode ? "live" : "test"} events.`,
      );
    }
    this.webhookRefusals.accepted();
    if (event.type === "charge.dispute.created") {
      await this.endDisputedPlan(stripe, settings, event, event.data.object);
      return;
    }
    if (event.type === "invoice.finalization_failed") {
      this.alertUnfinishedInvoice(event.data.object);
    }
    const subscriptionId = subscriptionIdOf(event);
    if (subscriptionId !== null) {
      await this.syncSubscription(subscriptionId, event);
    }
  }

  /**
   * Reads a subscription from Stripe as it is now and saves it to its
   * account. An event that was saved before only brings the account up to
   * date with its plan again, in case that failed after the save.
   * Throws SubscriptionMissing when Stripe doesn't have it; see
   * endMissingSubscription.
   */
  async syncSubscription(
    subscriptionId: string,
    event?: Stripe.Event,
  ): Promise<void> {
    const { stripe, settings } = this.client();
    let firstVatSale = false;
    let unpaidInvoice: string | null = null;
    let savedBefore = false;
    const userId = await this.transactions.run(
      subscriptionId,
      async (tx) => {
        if (event && !(await isNewEvent(tx, event))) {
          savedBefore = true;
          return null;
        }
        await lockSubscription(tx, subscriptionId);
        const subscription = await this.readSubscription(subscriptionId);
        const invoice = subscription.latest_invoice;
        if (invoice && typeof invoice !== "string") {
          firstVatSale = await this.vatSales.record(tx, invoice);
          if (subscription.status === "canceled" && invoice.status === "open") {
            unpaidInvoice = invoice.id;
          }
        }
        return this.applySubscription(
          tx,
          stripe,
          subscription,
          settings,
          event ? checkoutUserIdOf(event) : null,
        );
      },
      { fromStripe: event !== undefined },
    );
    if (savedBefore) return this.reconcileHolder(subscriptionId);
    if (firstVatSale) await this.vatSales.notify();
    if (userId && unpaidInvoice) {
      await this.voidInvoice(stripe, unpaidInvoice, subscriptionId);
    }
    if (userId) await this.planLimits.reconcile(userId);
  }

  /** Brings the account that has the subscription up to date with its plan. */
  private async reconcileHolder(subscriptionId: string): Promise<void> {
    const row = await this.prisma.subscription.findFirst({
      where: { externalSubscriptionId: subscriptionId },
      select: { userId: true },
    });
    if (row) await this.planLimits.reconcile(row.userId);
  }

  /** The subscription as Stripe has it now, with its latest invoice. */
  private async readSubscription(
    subscriptionId: string,
  ): Promise<Stripe.Subscription> {
    const { stripe } = this.client();
    return this.call("read your subscription", async () => {
      try {
        return await stripe.subscriptions.retrieve(subscriptionId, {
          expand: ["latest_invoice"],
        });
      } catch (error) {
        if (isMissing(error)) throw new SubscriptionMissing();
        throw error;
      }
    });
  }

  /**
   * Ends the plan of an account whose subscription Stripe doesn't have,
   * which no event would ever end. A key for another Stripe account or mode
   * finds no subscription either, so the account's customer must be there,
   * even if only as a deleted one. Resolves to whether the plan ended; either
   * way the operators are told.
   */
  async endMissingSubscription(subscriptionId: string): Promise<boolean> {
    const { stripe } = this.client();
    const row = await this.prisma.subscription.findFirst({
      where: {
        externalSubscriptionId: subscriptionId,
        status: { not: "CANCELED" },
      },
      select: { userId: true, externalCustomerId: true },
    });
    if (!row) return false;
    const { userId, externalCustomerId: customer } = row;
    const sameStripeAccount =
      customer !== null &&
      (await this.call("read a customer", async () => {
        try {
          await stripe.customers.retrieve(customer);
          return true;
        } catch (error) {
          if (isMissing(error)) return false;
          throw error;
        }
      }));
    if (!sameStripeAccount) {
      await this.prisma.subscription.updateMany({
        where: { userId, externalSubscriptionId: subscriptionId },
        data: { stripeCheckedAt: this.clock.now() },
      });
      await this.alerts.raiseOnce(
        `missing customer ${subscriptionId}`,
        `Stripe has neither the subscription ${subscriptionId} of account ${userId} nor its customer, so Loreum left the plan as it was. Check that STRIPE_SECRET_KEY is for the right Stripe account and mode.`,
      );
      return false;
    }
    await this.prisma.$transaction(async (tx) => {
      await lockSubscription(tx, subscriptionId);
      await lockAccount(tx, userId);
      await tx.subscription.updateMany({
        where: { userId, externalSubscriptionId: subscriptionId },
        data: {
          status: "CANCELED",
          cancelAtPeriodEnd: false,
          changePayBy: null,
          pendingChange: Prisma.DbNull,
          pastDueSince: null,
          stripeCheckedAt: this.clock.now(),
        },
      });
    });
    await this.alerts.raiseOnce(
      `missing subscription ${subscriptionId}`,
      `Stripe doesn't have the subscription ${subscriptionId} of account ${userId}, so Loreum ended the plan. If the customer still pays, find their subscription in Stripe.`,
    );
    await this.planLimits.reconcile(userId);
    return true;
  }

  /**
   * Voids the invoice left unpaid by a subscription that ended. Stripe
   * leaves it open, so the link in its emails would still take a payment
   * and give no plan. Runs after the plan's end is saved, and a failure is
   * left to the operators, so it can't keep the plan running.
   */
  private async voidInvoice(
    stripe: Stripe,
    invoiceId: string,
    subscriptionId: string,
  ): Promise<void> {
    try {
      await this.call("void an unpaid invoice", () =>
        stripe.invoices.voidInvoice(invoiceId),
      );
    } catch {
      this.alerts.raise(
        `unpaid invoice ${invoiceId}`,
        `Stripe subscription ${subscriptionId} ended with its invoice ${invoiceId} unpaid, and Loreum couldn't void it. Void it in Stripe, so the customer can't pay for a plan that ended.`,
      );
    }
  }

  /**
   * Ends the subscription whose payment was disputed, since the customer's
   * bank takes the money back, and tells the operators, who have until a
   * deadline to answer in Stripe. The account then gets the same notices as
   * when any plan ends. A dispute of a payment that no subscription's invoice
   * was paid with ends nothing. The event is recorded with the change, so one
   * that arrives twice only brings the account up to date with its plan the
   * second time, and one that failed is done again.
   */
  private async endDisputedPlan(
    stripe: Stripe,
    settings: StripeSettings,
    event: Stripe.Event,
    dispute: Stripe.Dispute,
  ): Promise<void> {
    const handled = await this.prisma.stripeEvent.count({
      where: { id: event.id },
    });
    if (handled > 0) {
      const id = await this.disputedSubscription(stripe, dispute);
      if (id !== null) await this.reconcileHolder(id);
      return;
    }
    let outcome = "It isn't for a subscription Loreum knows.";
    let userId: string | null = null;
    try {
      const id = await this.disputedSubscription(stripe, dispute);
      if (id === null) {
        if (!(await isNewEvent(this.prisma, event))) return;
      } else {
        const ended = await this.transactions.run(
          id,
          async (tx) => {
            if (!(await isNewEvent(tx, event))) return null;
            await lockSubscription(tx, id);
            let current = await this.readSubscription(id);
            const live = current.status !== "canceled";
            if (live) {
              current = await this.call("end a disputed plan", () =>
                stripe.subscriptions.cancel(id, { prorate: false }),
              );
            }
            return {
              live,
              userId: await this.applySubscription(
                tx,
                stripe,
                current,
                settings,
                null,
              ),
            };
          },
          { fromStripe: true },
        );
        if (!ended) return;
        userId = ended.userId;
        outcome = ended.live
          ? `Loreum ended subscription ${id}.`
          : `Subscription ${id} had already ended.`;
      }
    } catch (error) {
      this.alertDispute(
        dispute,
        "Loreum couldn't end the plan yet. Check in Stripe that its subscription is canceled.",
      );
      throw error;
    }
    this.alertDispute(dispute, outcome);
    if (userId) await this.planLimits.reconcile(userId);
  }

  /** The subscription whose invoice the disputed payment paid. */
  private async disputedSubscription(
    stripe: Stripe,
    dispute: Stripe.Dispute,
  ): Promise<string | null> {
    if (!dispute.payment_intent) return null;
    const paymentIntent = idOf(dispute.payment_intent);
    const payments = await this.call("read a disputed payment", () =>
      stripe.invoicePayments.list({
        payment: { type: "payment_intent", payment_intent: paymentIntent },
        limit: 1,
        expand: ["data.invoice"],
      }),
    );
    const invoice = payments.data[0]?.invoice;
    if (!invoice || typeof invoice === "string" || invoice.deleted) return null;
    const subscription = invoice.parent?.subscription_details?.subscription;
    return subscription ? idOf(subscription) : null;
  }

  private alertDispute(dispute: Stripe.Dispute, outcome: string): void {
    const amount =
      dispute.currency === "usd"
        ? dollars(dispute.amount)
        : `${dispute.amount} ${dispute.currency.toUpperCase()} (in its smallest unit)`;
    const due = dispute.evidence_details.due_by;
    this.alerts.raise(
      `payment dispute ${dispute.id}`,
      `A customer disputed a payment of ${amount}. Reason: ${dispute.reason}. ` +
        (due
          ? `Answer it in Stripe by ${new Date(due * 1000).toISOString().slice(0, 10)}. `
          : "") +
        outcome,
    );
  }

  /**
   * Stripe couldn't finish an invoice, such as when it can't work out the
   * tax. It doesn't charge the customer until someone fixes the cause, and
   * leaves the subscription active meanwhile. Stripe's message can repeat
   * customer details, so only its code is passed on.
   */
  private alertUnfinishedInvoice(invoice: Stripe.Invoice): void {
    const reason = invoice.last_finalization_error?.code ?? "unknown";
    this.alerts.raise(
      `invoice Stripe can't finish ${invoice.id}`,
      `Stripe couldn't finish invoice ${invoice.id} (reason: ${reason}), so the customer isn't charged and the plan goes on unpaid. Open the invoice in Stripe, fix the cause, and finalize it.`,
    );
  }

  /**
   * Before a checkout, finds out whether the account already bought a plan
   * that Loreum hasn't heard about, or its plan ended, and saves it. Refuses
   * one that pays at a price the settings don't name: the sync tells the
   * operators, and another checkout would make it pay twice. A
   * customer deleted in Stripe is forgotten, so the checkout makes a new one.
   */
  private async saveUnreportedPlan(
    stripe: Stripe,
    settings: StripeSettings,
    userId: string,
  ): Promise<void> {
    const row = await this.prisma.subscription.findUnique({
      where: { userId },
    });
    const customer = row?.externalCustomerId;
    if (row && paysForPlan(row)) {
      await this.syncOrEnd(row.externalSubscriptionId!);
      return;
    }
    if (!customer) return;
    const [exists, live] = await this.call("start a checkout", () =>
      Promise.all([
        orMissing(stripe.customers.retrieve(customer)).then(
          (found) => found !== null && !found.deleted,
        ),
        // Without a status, Stripe lists every subscription that isn't
        // canceled.
        orMissing(stripe.subscriptions.list({ customer, limit: 100 })),
      ]),
    );
    if (!exists) {
      await this.prisma.subscription.updateMany({
        where: { userId, externalCustomerId: customer },
        data: { externalCustomerId: null },
      });
      return;
    }
    let paysForUnknownPlan = false;
    for (const subscription of live?.data ?? []) {
      if (subscriptionStatus(subscription.status) === "CANCELED") continue;
      paysForUnknownPlan ||= hasUnknownPrice(subscription, settings);
      await this.syncSubscription(subscription.id);
    }
    if (paysForUnknownPlan) throw new ConflictException(UNKNOWN_PLAN);
  }

  /** Saves a subscription as Stripe has it, or ends one it doesn't have. */
  private async syncOrEnd(subscriptionId: string): Promise<void> {
    try {
      await this.syncSubscription(subscriptionId);
    } catch (error) {
      if (!(error instanceof SubscriptionMissing)) throw error;
      if (!(await this.endMissingSubscription(subscriptionId))) throw error;
    }
  }

  /**
   * Writes a subscription's current state to its account's row. The
   * account is the one the Stripe customer belongs to, or for a new
   * customer the one named in the subscription's metadata (set at checkout)
   * or the checkout session. Resolves to the account, or null when the
   * subscription belongs to none.
   *
   * An account keeps one subscription. A different subscription that has
   * ended (an earlier one, reported late) is ignored. A second live one,
   * which two checkouts finished at once could create, is refunded and
   * canceled in Stripe while the account keeps the one it has, as long as
   * Stripe confirms that one is still live (see cancelDuplicate).
   */
  private async applySubscription(
    tx: Tx,
    stripe: Stripe,
    subscription: Stripe.Subscription,
    settings: StripeSettings,
    checkoutUserId: string | null,
  ): Promise<string | null> {
    const customerId =
      typeof subscription.customer === "string"
        ? subscription.customer
        : subscription.customer.id;
    const byCustomer = await tx.subscription.findUnique({
      where: { externalCustomerId: customerId },
      select: { userId: true },
    });
    const candidate =
      byCustomer?.userId ??
      subscription.metadata.userId ??
      checkoutUserId ??
      null;
    const user =
      candidate === null
        ? null
        : await tx.user.findUnique({
            where: { id: candidate },
            select: { id: true },
          });
    const state = subscriptionState(subscription, settings);
    if (!user) {
      if (state.status === "CANCELED") {
        this.logger.warn(
          `Stripe subscription ${subscription.id} belongs to no Loreum account; ignored`,
        );
      } else {
        this.alerts.raise(
          `subscription without an account ${subscription.id}`,
          `Stripe subscription ${subscription.id} is charged for a Loreum plan and belongs to no Loreum account. Cancel and refund it in Stripe, or find out whose it is.`,
        );
      }
      return null;
    }
    const userId = user.id;
    await lockAccount(tx, userId);

    const stripeCheckedAt = this.clock.now();
    const existing = await tx.subscription.findUnique({ where: { userId } });
    if (hasUnknownPrice(subscription, settings)) {
      // The customer is still charged, so taking the plan away would be
      // wrong. It stays as it was until an operator looks.
      this.alerts.raise(
        `subscription with an unknown price ${subscription.id}`,
        `Stripe subscription ${subscription.id} of account ${userId} is charged at a price that isn't in the STRIPE_PRICE_* settings, so Loreum can't tell its plan and left the account as it was.`,
      );
      await tx.subscription.updateMany({
        where: { userId, externalSubscriptionId: subscription.id },
        data: { stripeCheckedAt },
      });
      return userId;
    }
    if (
      existing?.externalSubscriptionId &&
      existing.externalSubscriptionId !== subscription.id
    ) {
      if (state.status === "CANCELED") return userId;
      if (existing.status !== "CANCELED") {
        // The row can trail Stripe: when its subscription has ended and
        // that event is still on its way, this one replaces it.
        const keptId = existing.externalSubscriptionId;
        const kept = await this.call("read a subscription", async () => {
          try {
            return await stripe.subscriptions.retrieve(keptId);
          } catch (error) {
            if (isMissing(error)) return null;
            throw error;
          }
        });
        if (kept && subscriptionStatus(kept.status) !== "CANCELED") {
          await this.cancelDuplicate(stripe, subscription, userId, keptId);
          return userId;
        }
      }
    }

    const data = {
      plan: state.plan,
      seats: state.seats,
      status: state.status,
      externalProvider: "stripe",
      externalCustomerId: customerId,
      externalSubscriptionId: subscription.id,
      currentPeriodEnd: state.currentPeriodEnd,
      cancelAtPeriodEnd: state.cancelAtPeriodEnd,
      billingInterval: state.billingInterval,
      changePayBy: state.changePayBy,
      pendingChange: state.pendingChange
        ? { ...state.pendingChange }
        : Prisma.DbNull,
      pastDueSince:
        state.status === "PAST_DUE"
          ? ((existing?.externalSubscriptionId === subscription.id
              ? existing.pastDueSince
              : null) ?? stripeCheckedAt)
          : null,
      stripeCheckedAt,
      addonStorageBytes: addonBytes(state.addonBlocks),
    };
    await tx.subscription.upsert({
      where: { userId },
      create: { userId, ...data },
      update: data,
    });
    return userId;
  }

  /**
   * Refunds what a second live subscription was paid and cancels it at
   * once, without proration, since the refund returns the whole payment.
   * The refund comes first: when the cancel fails, the webhook delivery
   * fails, Stripe delivers it again, and the subscription is still live, so
   * both steps run again. A payment refunded before is skipped, so
   * redeliveries and late events never refund twice. Once the cancel
   * succeeds, every later event about the subscription finds it ended and
   * ignores it.
   */
  private async cancelDuplicate(
    stripe: Stripe,
    duplicate: Stripe.Subscription,
    userId: string,
    keptId: string,
  ) {
    const invoiceId = duplicate.latest_invoice
      ? idOf(duplicate.latest_invoice)
      : null;
    const refunds: boolean[] = [];
    if (invoiceId) {
      const payments = await this.call("read a duplicate payment", () =>
        stripe.invoicePayments.list({
          invoice: invoiceId,
          status: "paid",
          limit: 100,
        }),
      );
      for (const { payment } of payments.data) {
        refunds.push(
          await this.refundDuplicatePayment(stripe, payment, duplicate.id),
        );
      }
    }
    await this.call("cancel a duplicate subscription", () =>
      stripe.subscriptions.cancel(duplicate.id, {
        prorate: false,
        // confirmCheckout tells the customer about the refund by this note.
        ...(refunds.length > 0 &&
          refunds.every(Boolean) && {
            cancellation_details: { comment: REFUNDED_DUPLICATE },
          }),
      }),
    );
    this.logger.warn(
      `Account ${userId} started a second subscription ${duplicate.id} while ${keptId} was live; refunded and canceled it`,
    );
  }

  /** Resolves to whether the payment is refunded; if not, operators are told. */
  private async refundDuplicatePayment(
    stripe: Stripe,
    payment: Stripe.InvoicePayment.Payment,
    subscriptionId: string,
  ): Promise<boolean> {
    const target =
      payment.type === "payment_intent" && payment.payment_intent
        ? { payment_intent: idOf(payment.payment_intent) }
        : payment.type === "charge" && payment.charge
          ? { charge: idOf(payment.charge) }
          : null;
    if (!target) {
      // A payment recorded outside Stripe's own processing (a payment
      // record) has nothing Stripe can refund.
      this.alerts.raise(
        `refund by hand ${subscriptionId}`,
        `Duplicate subscription ${subscriptionId} has a ${payment.type} payment that must be refunded by hand.`,
      );
      return false;
    }
    const paymentId = target.payment_intent ?? target.charge;
    await this.call("refund a duplicate payment", async () => {
      try {
        await stripe.refunds.create(
          {
            ...target,
            reason: "duplicate",
            metadata: { duplicateSubscription: subscriptionId },
          },
          { idempotencyKey: `loreum-duplicate-refund-${paymentId}` },
        );
      } catch (error) {
        // Stripe's idempotency key lasts 24 hours; after that a payment
        // refunded before is refused with this code.
        if (
          error instanceof Stripe.errors.StripeError &&
          error.code === "charge_already_refunded"
        ) {
          return;
        }
        throw error;
      }
    });
    return true;
  }

  /**
   * The account's Stripe customer, created on its first checkout and kept
   * on its Subscription row. Refuses an account whose complimentary plan
   * covers `plan`, which has nothing to pay for, and one that already pays,
   * which changes its plan on the account page instead. Call holding the
   * account's lock.
   */
  private async customerFor(
    tx: Tx,
    userId: string,
    stripe: Stripe,
    plan: CheckoutPlan["plan"],
  ): Promise<string> {
    const { complimentary, subscription: row } = await readAccountPlan(
      tx,
      userId,
      this.clock.now(),
    );
    if (complimentary && PLAN_RANK[complimentary.plan] >= PLAN_RANK[plan]) {
      throw new ConflictException(complimentaryCheckoutMessage(complimentary));
    }
    if (paysForPlan(row)) {
      throw new ConflictException(
        "You already have a paid plan. Change it on your account page.",
      );
    }
    if (row?.externalCustomerId) return row.externalCustomerId;
    const user = await tx.user.findUniqueOrThrow({
      where: { id: userId },
      select: { email: true, name: true },
    });
    // No idempotency key of our own: Stripe refuses a reused key for 24 hours
    // once the email or name differs. A customer whose id isn't saved because
    // the transaction failed has no subscription, and costs nothing.
    const customer = await this.call("set up your billing account", () =>
      stripe.customers.create({
        email: user.email,
        ...(user.name && { name: user.name }),
        metadata: { userId },
      }),
    );
    await tx.subscription.upsert({
      where: { userId },
      create: {
        userId,
        plan: "FREE",
        status: "ACTIVE",
        externalProvider: "stripe",
        externalCustomerId: customer.id,
      },
      update: { externalProvider: "stripe", externalCustomerId: customer.id },
    });
    return customer.id;
  }

  /**
   * The customer's open Checkout sessions. Each checkout expires the others,
   * so at most one is open; a page of 100 covers any made outside Loreum too.
   */
  private async openCheckouts(
    stripe: Stripe,
    customer: string,
  ): Promise<Stripe.Checkout.Session[]> {
    const { data } = await this.call("start a checkout", () =>
      stripe.checkout.sessions.list({ customer, status: "open", limit: 100 }),
    );
    return data;
  }

  /**
   * A session from a list with what opens it, read by itself when the list
   * left that out; null when Stripe doesn't give it there either.
   */
  private async withAddress(
    stripe: Stripe,
    session: Stripe.Checkout.Session,
  ): Promise<Stripe.Checkout.Session | null> {
    if (hasAddress(session)) return session;
    const read = await this.call("start a checkout", () =>
      stripe.checkout.sessions.retrieve(session.id),
    );
    return hasAddress(read) ? read : null;
  }

  /**
   * Expires open Checkout sessions. One the customer completes while this
   * runs can no longer be expired; Stripe refuses that with an
   * invalid-request error, which is left to the webhook's handling of a
   * second subscription.
   */
  private async expireCheckouts(
    stripe: Stripe,
    sessions: Stripe.Checkout.Session[],
  ) {
    for (const session of sessions) {
      await this.call("start a checkout", async () => {
        try {
          await stripe.checkout.sessions.expire(session.id);
        } catch (error) {
          if (!(error instanceof Stripe.errors.StripeInvalidRequestError)) {
            throw error;
          }
          this.logger.warn(
            `Checkout session ${session.id} could not be expired (${error.code ?? error.type}); it was probably completed`,
          );
        }
      });
    }
  }

  private client(): { stripe: Stripe; settings: StripeSettings } {
    const settings = this.config.stripe;
    if (!this.config.billing.enabled || !this.stripe || !settings) {
      throw new NotFoundException("Billing is not enabled.");
    }
    return { stripe: this.stripe, settings };
  }

  /**
   * Runs a Stripe request. A Stripe error becomes a 502 that names what
   * failed, logged with Stripe's error type and request id but not its
   * message, which can repeat customer details.
   */
  private async call<T>(action: string, request: () => Promise<T>): Promise<T> {
    try {
      return await request();
    } catch (error) {
      if (!(error instanceof Stripe.errors.StripeError)) throw error;
      this.logger.error(
        `Stripe request to ${action} failed: ${error.type}${error.code ? ` (${error.code})` : ""}, request ${error.requestId ?? "unknown"}`,
      );
      throw new BadGatewayException(
        `Stripe couldn't ${action} just now. Try again in a moment.`,
      );
    }
  }
}

/** Why an account on a complimentary plan can't start a checkout. */
function complimentaryCheckoutMessage(complimentary: {
  plan: string;
  endsAt: Date | null;
}): string {
  const plan = complimentary.plan === "TEAM" ? "Team" : "Pro";
  const until = complimentary.endsAt
    ? ` until ${complimentary.endsAt.toLocaleDateString("en-US", {
        year: "numeric",
        month: "long",
        day: "numeric",
        timeZone: "UTC",
      })}`
    : "";
  return `You're on a complimentary ${plan} plan${until}, so there's nothing to pay for. You can subscribe once it ends.`;
}

/**
 * Stripe answered that it has no such subscription. To a client this is the
 * same failure as any other answer from Stripe.
 */
export class SubscriptionMissing extends BadGatewayException {
  constructor() {
    super("Stripe couldn't read your subscription just now.");
  }
}

/** What Stripe answers, or null when it has no such object. */
async function orMissing<T>(answer: Promise<T>): Promise<T | null> {
  try {
    return await answer;
  } catch (error) {
    if (isMissing(error)) return null;
    throw error;
  }
}

/** Whether a session can be opened, on Stripe's page or in the web app. */
function hasAddress(session: Stripe.Checkout.Session): boolean {
  return Boolean(session.url ?? session.client_secret);
}

function latestInvoiceId(subscription: Stripe.Subscription): string | null {
  return subscription.latest_invoice ? idOf(subscription.latest_invoice) : null;
}

/**
 * The answer to a change that waits for the owner to pay. The web app loads
 * the plan again, and the account page then offers Stripe's payment page.
 */
function paymentUnfinished(): HttpException {
  return new HttpException(
    {
      statusCode: HttpStatus.PAYMENT_REQUIRED,
      error: "payment_unfinished",
      message:
        "Your plan changes once the payment goes through. Finish it on your account page.",
    },
    HttpStatus.PAYMENT_REQUIRED,
  );
}

/** Records a webhook event; false when it was recorded before. */
async function isNewEvent(db: Tx, event: Stripe.Event): Promise<boolean> {
  const { count } = await db.stripeEvent.createMany({
    data: [{ id: event.id, type: event.type }],
    skipDuplicates: true,
  });
  return count > 0;
}

/**
 * Serializes work on one Stripe subscription, so two webhook deliveries
 * read and write its state one after the other and the later read wins.
 */
async function lockSubscription(tx: Tx, subscriptionId: string) {
  const key = `stripe-subscription:${subscriptionId}`;
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${key}))`;
}
