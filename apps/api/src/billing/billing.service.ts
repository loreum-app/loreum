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
import Stripe from "stripe";
import type { Tx } from "../audit/record-snapshot";
import { AppConfig, StripeSettings } from "../config/app.config";
import { PrismaService } from "../prisma/prisma.service";
import { EntitlementsService, PLAN_LIMITS } from "./entitlements.service";
import { lockAccount, PlanLimitsService } from "./plan-limits.service";
import { grantedPlan, paysForPlan, readAccountPlan } from "./account-plan";
import { Clock } from "../common/clock";
import {
  BillingInterval,
  checkoutUserIdOf,
  type PlanItem,
  pricesFor,
  STRIPE_CLIENT,
  subscriptionIdOf,
  subscriptionItems,
  subscriptionState,
} from "./stripe-subscription";

/** The most storage add-on blocks one account can buy (1 TB). */
export const MAX_STORAGE_ADDON_BLOCKS = 100;
/** The most Team seats one account can buy without contacting Loreum. */
export const MAX_TEAM_SEATS = 100;

/** The plan a checkout buys. Only Team has a number of seats to choose. */
export type CheckoutPlan = { plan: "PRO" } | { plan: "TEAM"; seats: number };

/**
 * The plan and billing period the owner was looking at when they chose a
 * change. They decide its price, so once the subscription has others the
 * change is refused (see planChanged).
 */
export type ShownPlan = Pick<PlanItem, "plan" | "interval">;

const TEAM_NOT_SOLD = "The Team plan isn't on sale here.";
/**
 * For a change that costs more: it is invoiced at once, waits for the
 * payment, and is dropped if that fails, so nothing unpaid is granted.
 */
const ONCE_PAID = {
  proration_behavior: "always_invoice",
  payment_behavior: "pending_if_incomplete",
} as const;
const ADDON_BLOCK_BYTES = PLAN_LIMITS.PRO.addonBlockBytes!;
// Each webhook transaction reads the subscription from Stripe while it holds
// the subscription's lock; the SDK's own timeout and retries fit inside.
const STRIPE_TRANSACTION_OPTIONS = { maxWait: 10_000, timeout: 60_000 };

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
 */
@Injectable()
export class BillingService {
  private readonly logger = new Logger(BillingService.name);

  constructor(
    private prisma: PrismaService,
    private config: AppConfig,
    private entitlements: EntitlementsService,
    private planLimits: PlanLimitsService,
    private clock: Clock,
    @Inject(STRIPE_CLIENT) private stripe: Stripe | null,
  ) {}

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
      worldAllowance,
    ] = await Promise.all([
      this.entitlements.summary(userId),
      this.prisma.subscription.findUnique({ where: { userId } }),
      this.planLimits.notice(userId),
      this.planLimits.membersNotice(userId),
      this.planLimits.worldAllowance(userId),
    ]);
    const paid = subscription !== null && paysForPlan(subscription);
    return {
      ...entitlements,
      subscription: paid
        ? {
            plan: subscription.plan,
            status: subscription.status,
            billingInterval: subscription.billingInterval,
            currentPeriodEnd: subscription.currentPeriodEnd,
            cancelAtPeriodEnd: subscription.cancelAtPeriodEnd,
            addonBlocks: Number(
              subscription.addonStorageBytes / BigInt(ADDON_BLOCK_BYTES),
            ),
          }
        : null,
      // The portal also shows past invoices, so it stays open after a
      // subscription ends.
      canManageBilling:
        this.config.billing.enabled && subscription?.externalCustomerId != null,
      overLimit,
      membersOverLimit,
      worldAllowance,
    };
  }

  /**
   * Starts a hosted Checkout for Pro or Team; resolves to the URL to send the user
   * to. The account's other open checkouts are expired first, under the
   * account's lock, so the account has one open checkout at a time and
   * cannot pay for a plan twice from two tabs. A checkout completed in the
   * moment before it could be expired still makes a second subscription,
   * which the webhook cancels and refunds (see applySubscription).
   */
  async startCheckout(
    userId: string,
    interval: BillingInterval,
    chosen: CheckoutPlan,
    /** A path on the web app to come back to, from normalizeReturnTo. */
    returnTo?: string,
  ): Promise<{ url: string }> {
    const { stripe, settings } = this.client();
    const price = pricesFor(interval, settings)[chosen.plan];
    if (price === null) throw new ConflictException(TEAM_NOT_SOLD);
    const quantity = chosen.plan === "TEAM" ? chosen.seats : 1;
    const returnUrls = checkoutReturnUrls(this.config.webUrl, returnTo);
    const session = await this.prisma.$transaction(async (tx) => {
      await lockAccount(tx, userId);
      const customer = await this.customerFor(tx, userId, stripe);
      await this.expireOpenCheckouts(stripe, customer);
      return this.call("start a checkout", () =>
        stripe.checkout.sessions.create({
          mode: "subscription",
          customer,
          client_reference_id: userId,
          line_items: [{ price, quantity }],
          // Prices are tax exclusive; Stripe Tax adds tax for the address
          // the customer gives, which Checkout saves to the customer.
          automatic_tax: { enabled: true },
          billing_address_collection: "required",
          customer_update: { address: "auto", name: "auto" },
          subscription_data: { metadata: { userId } },
          success_url: returnUrls.success,
          cancel_url: returnUrls.cancel,
        }),
      );
    }, STRIPE_TRANSACTION_OPTIONS);
    if (!session.url) {
      throw new BadGatewayException("Stripe did not return a checkout page.");
    }
    return { url: session.url };
  }

  /**
   * Opens Stripe's customer portal, where the owner updates their card,
   * sees invoices, and cancels (at the end of the period, as the portal is
   * configured; see docs/DEPLOYMENT.md). Switching between monthly and
   * yearly is changeInterval's, not the portal's.
   */
  async openPortal(userId: string): Promise<{ url: string }> {
    const { stripe } = this.client();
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
      }),
    );
    return { url: session.url };
  }

  /**
   * Sets how many storage add-on blocks a paid subscription has, at the
   * add-on price of the plan's interval. An outdated `shown` is refused
   * and a repeated request changes nothing, as in setSeats. More blocks are
   * invoiced at once, prorated, and take effect only once paid; fewer are
   * credited against the next invoice.
   */
  async setStorageAddon(
    userId: string,
    blocks: number,
    shown: ShownPlan & { blocks: number },
  ) {
    if (
      !Number.isInteger(blocks) ||
      blocks < 0 ||
      blocks > MAX_STORAGE_ADDON_BLOCKS
    ) {
      throw new BadRequestException(
        `Choose from 0 to ${MAX_STORAGE_ADDON_BLOCKS} storage blocks.`,
      );
    }
    return this.changeSubscription(
      userId,
      "change your storage",
      ({ planItem, addonItem }, settings) => {
        const have = addonItem?.quantity ?? 0;
        if (!isShown(planItem, shown)) return planChanged(planItem, have);
        if (blocks === have) return null;
        if (shown.blocks !== have) return planChanged(planItem, have);
        const price = pricesFor(planItem.interval, settings).addon;
        const items: Stripe.SubscriptionUpdateParams.Item[] =
          blocks === 0
            ? [{ id: addonItem!.id, deleted: true }]
            : addonItem
              ? [{ id: addonItem.id, price, quantity: blocks }]
              : [{ price, quantity: blocks }];
        return blocks > have
          ? {
              items,
              ...ONCE_PAID,
            }
          : { items, proration_behavior: "create_prorations" };
      },
    );
  }

  /**
   * Sets how many seats a Team subscription has, the owner's included.
   * `shown` is what the owner was looking at when they chose: once the
   * subscription differs, the change is refused, since adding to an old
   * number could remove seats, removing from it could buy them, and another
   * billing period has another price. A subscription that already has
   * `seats` on the plan and period shown is left as it is, so a repeated
   * request succeeds without a second charge. More seats are invoiced at
   * once, prorated, and can be used once paid; fewer are credited against
   * the next invoice, and can't go below the seats people are using.
   */
  async setSeats(
    userId: string,
    seats: number,
    shown: ShownPlan & { seats: number },
  ) {
    return this.changeSubscription(
      userId,
      "change your seats",
      async ({ planItem, addonItem }, _settings, tx) => {
        const blocks = addonItem?.quantity ?? 0;
        if (!isShown(planItem, shown)) return planChanged(planItem, blocks);
        if (planItem.plan !== "TEAM") {
          throw new ConflictException("Seats need the Team plan.");
        }
        if (seats === planItem.quantity) return null;
        if (shown.seats !== planItem.quantity) {
          return planChanged(planItem, blocks);
        }
        const items = [{ id: planItem.id, quantity: seats }];
        if (seats > planItem.quantity) return { items, ...ONCE_PAID };
        // Held until the new number is saved, so nobody joins in a seat
        // that is being removed.
        await lockAccount(tx, userId);
        const used = 1 + (await this.entitlements.authorsInSeats(tx, userId));
        if (seats < used) {
          throw new ConflictException(
            `${used} seats are in use, counting yours. Remove someone from your worlds before you remove a seat.`,
          );
        }
        return { items, proration_behavior: "create_prorations" };
      },
    );
  }

  /**
   * Moves a Pro subscription to Team with `seats` seats, at Team's price for
   * the interval it is billed at. The difference is invoiced at once, and
   * the account is on Team once it is paid. An outdated `shown` is refused,
   * unless the subscription is what the request asked for already: then it
   * is a repeat, and succeeds without a second charge.
   */
  async upgradeToTeam(userId: string, seats: number, shown: ShownPlan) {
    return this.changeSubscription(
      userId,
      "move you to Team",
      ({ planItem, addonItem }, settings) => {
        const moved =
          planItem.plan === "TEAM" &&
          planItem.quantity === seats &&
          planItem.interval === shown.interval;
        if (moved) return null;
        if (!isShown(planItem, shown)) {
          return planChanged(planItem, addonItem?.quantity ?? 0);
        }
        if (planItem.plan === "TEAM") {
          throw new ConflictException(
            "You're already on the Team plan. Change its number of seats instead.",
          );
        }
        const price = pricesFor(planItem.interval, settings).TEAM;
        if (price === null) throw new ConflictException(TEAM_NOT_SOLD);
        return {
          items: [{ id: planItem.id, price, quantity: seats }],
          ...ONCE_PAID,
        };
      },
    );
  }

  /**
   * Switches a paid plan between monthly and yearly billing. Team keeps its
   * seats. The storage add-on moves to the new interval's price in the same update, keeping its
   * blocks: a subscription's items must share one interval, so Stripe
   * would refuse the plan's price changing alone. For that reason the
   * customer portal does not offer the switch (see docs/DEPLOYMENT.md).
   * Stripe starts a new billing period at the switch and invoices it at
   * once, crediting the unused time; the switch waits for that payment.
   */
  async changeInterval(userId: string, interval: BillingInterval) {
    return this.changeSubscription(
      userId,
      "change your billing period",
      ({ planItem, addonItem }, settings) => {
        if (planItem.interval === interval) return null;
        const prices = pricesFor(interval, settings);
        return {
          items: [
            {
              id: planItem.id,
              // A subscription on Team was read by its price, so it is set.
              price: prices[planItem.plan]!,
              quantity: planItem.quantity,
            },
            ...(addonItem
              ? [
                  {
                    id: addonItem.id,
                    price: prices.addon,
                    quantity: addonItem.quantity ?? 0,
                  },
                ]
              : []),
          ],
          ...ONCE_PAID,
        };
      },
    );
  }

  /**
   * Changes the account's paid subscription in Stripe and applies the
   * result. `plan` reads the subscription as Stripe has it now, under the
   * subscription's lock, and returns the update, null when there is nothing
   * to change, or the refusal of a request made from outdated numbers. In
   * the last two cases Stripe is left alone and the account's row still
   * takes Stripe's state, so the next summary shows the numbers the request
   * was compared with. Members and worlds the plan limits then follow the
   * plan at once, without waiting for Stripe's event. Resolves to the
   * account's billing summary.
   */
  private async changeSubscription(
    userId: string,
    action: string,
    plan: (
      items: {
        planItem: PlanItem;
        addonItem: Stripe.SubscriptionItem | undefined;
      },
      settings: StripeSettings,
      tx: Tx,
    ) =>
      | Stripe.SubscriptionUpdateParams
      | ConflictException
      | null
      | Promise<Stripe.SubscriptionUpdateParams | ConflictException | null>,
  ) {
    const { stripe, settings } = this.client();
    const row = await this.prisma.subscription.findUnique({
      where: { userId },
    });
    if (!row?.externalSubscriptionId || grantedPlan(row) === "FREE") {
      throw new ConflictException("This needs a paid plan.");
    }
    const subscriptionId = row.externalSubscriptionId;

    const refusal = await this.prisma.$transaction(async (tx) => {
      await lockSubscription(tx, subscriptionId);
      const current = await this.call("read your subscription", () =>
        stripe.subscriptions.retrieve(subscriptionId),
      );
      const { planItem, addonItem } = subscriptionItems(current, settings);
      if (!planItem) {
        throw new ConflictException("This needs a paid plan.");
      }
      const params = await plan({ planItem, addonItem }, settings, tx);
      if (params === null || params instanceof ConflictException) {
        await this.applySubscription(tx, stripe, current, settings, userId);
        // Thrown after the transaction, which would otherwise be undone.
        return params;
      }
      const updated = await this.call(action, () =>
        stripe.subscriptions.update(subscriptionId, params),
      );
      if (updated.pending_update) {
        throw new HttpException(
          `Your payment didn't go through, so nothing changed. Update your payment method under Manage billing and try again.`,
          HttpStatus.PAYMENT_REQUIRED,
        );
      }
      await this.applySubscription(tx, stripe, updated, settings, userId);
      return null;
    }, STRIPE_TRANSACTION_OPTIONS);
    await this.planLimits.reconcile(userId);
    if (refusal) throw refusal;
    return this.summary(userId);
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
      throw new BadRequestException("The webhook signature does not match.");
    }
    // A test-mode event can't carry a live signature, but an endpoint set
    // up in the wrong mode would; refuse it before it changes any account.
    if (event.livemode !== settings.livemode) {
      throw new BadRequestException(
        `This API uses a ${settings.livemode ? "live" : "test"} Stripe key and refuses ${event.livemode ? "live" : "test"} events.`,
      );
    }
    const subscriptionId = subscriptionIdOf(event);
    if (subscriptionId === null) return;

    const userId = await this.prisma.$transaction(async (tx) => {
      const { count } = await tx.stripeEvent.createMany({
        data: [{ id: event.id, type: event.type }],
        skipDuplicates: true,
      });
      if (count === 0) return null;
      await lockSubscription(tx, subscriptionId);
      const subscription = await this.call("read a subscription", () =>
        stripe.subscriptions.retrieve(subscriptionId),
      );
      return this.applySubscription(
        tx,
        stripe,
        subscription,
        settings,
        checkoutUserIdOf(event),
      );
    }, STRIPE_TRANSACTION_OPTIONS);
    if (userId) await this.planLimits.reconcile(userId);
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
    if (!user) {
      this.logger.warn(
        `Stripe subscription ${subscription.id} belongs to no Loreum account; ignored`,
      );
      return null;
    }
    const userId = user.id;
    await lockAccount(tx, userId);

    const state = subscriptionState(subscription, settings);
    const existing = await tx.subscription.findUnique({ where: { userId } });
    if (
      existing?.externalSubscriptionId &&
      existing.externalSubscriptionId !== subscription.id
    ) {
      if (state.status === "CANCELED") return userId;
      if (existing.status !== "CANCELED") {
        // The row can trail Stripe: when its subscription has ended and
        // that event is still on its way, this one replaces it.
        const keptId = existing.externalSubscriptionId;
        const kept = await this.call("read a subscription", () =>
          stripe.subscriptions.retrieve(keptId),
        );
        if (subscriptionState(kept, settings).status !== "CANCELED") {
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
      addonStorageBytes: BigInt(state.addonBlocks) * BigInt(ADDON_BLOCK_BYTES),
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
    if (invoiceId) {
      const payments = await this.call("read a duplicate payment", () =>
        stripe.invoicePayments.list({
          invoice: invoiceId,
          status: "paid",
          limit: 100,
        }),
      );
      for (const { payment } of payments.data) {
        await this.refundDuplicatePayment(stripe, payment, duplicate.id);
      }
    }
    await this.call("cancel a duplicate subscription", () =>
      stripe.subscriptions.cancel(duplicate.id, { prorate: false }),
    );
    this.logger.warn(
      `Account ${userId} started a second subscription ${duplicate.id} while ${keptId} was live; refunded and canceled it`,
    );
  }

  private async refundDuplicatePayment(
    stripe: Stripe,
    payment: Stripe.InvoicePayment.Payment,
    subscriptionId: string,
  ) {
    const target =
      payment.type === "payment_intent" && payment.payment_intent
        ? { payment_intent: idOf(payment.payment_intent) }
        : payment.type === "charge" && payment.charge
          ? { charge: idOf(payment.charge) }
          : null;
    if (!target) {
      // A payment recorded outside Stripe's own processing (a payment
      // record) has nothing Stripe can refund.
      this.logger.error(
        `Duplicate subscription ${subscriptionId} has a ${payment.type} payment that must be refunded by hand`,
      );
      return;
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
  }

  /**
   * The account's Stripe customer, created on its first checkout and kept
   * on its Subscription row. Refuses an account on a complimentary plan,
   * which has nothing to pay for, and one that already pays, which changes
   * its plan on the account page instead. Call holding the account's lock.
   */
  private async customerFor(
    tx: Tx,
    userId: string,
    stripe: Stripe,
  ): Promise<string> {
    const { complimentary, subscription: row } = await readAccountPlan(
      tx,
      userId,
      this.clock.now(),
    );
    if (complimentary) {
      throw new ConflictException(complimentaryCheckoutMessage(complimentary));
    }
    if (row && row.externalSubscriptionId && grantedPlan(row) !== "FREE") {
      throw new ConflictException(
        "You already have a paid plan. Change it on your account page.",
      );
    }
    if (row?.externalCustomerId) return row.externalCustomerId;
    const user = await tx.user.findUniqueOrThrow({
      where: { id: userId },
      select: { email: true, name: true },
    });
    const customer = await this.call("set up your billing account", () =>
      stripe.customers.create(
        {
          email: user.email,
          ...(user.name && { name: user.name }),
          metadata: { userId },
        },
        // A retry within Stripe's 24 hours returns the same customer.
        { idempotencyKey: `loreum-customer-${userId}` },
      ),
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
   * Expires the customer's open Checkout sessions. One the customer
   * completes while this runs can no longer be expired; Stripe refuses
   * that with an invalid-request error, which is left to the webhook's
   * handling of a second subscription.
   */
  private async expireOpenCheckouts(stripe: Stripe, customer: string) {
    // Each checkout expires the ones before it, so at most one is open;
    // a page of 100 covers any made outside Loreum as well.
    const open = await this.call("start a checkout", () =>
      stripe.checkout.sessions.list({ customer, status: "open", limit: 100 }),
    );
    for (const session of open.data) {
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

/**
 * Where Stripe sends the browser after checkout: back to `returnTo` with
 * checkout=success added, or to it unchanged when the customer cancels.
 * Without one, the account page's plan section and the pricing page.
 */
function checkoutReturnUrls(
  webUrl: string,
  returnTo: string | undefined,
): { success: string; cancel: string } {
  if (returnTo === undefined) {
    return {
      success: `${webUrl}/account?checkout=success#plan`,
      cancel: `${webUrl}/pricing`,
    };
  }
  const success = new URL(`${webUrl}${returnTo}`);
  success.searchParams.set("checkout", "success");
  return { success: success.toString(), cancel: `${webUrl}${returnTo}` };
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

function isShown(planItem: PlanItem, shown: ShownPlan): boolean {
  return planItem.plan === shown.plan && planItem.interval === shown.interval;
}

/**
 * Refuses a change chosen from an outdated page. The web app knows it by its
 * `error` code, and loads the plan again before it shows the message.
 */
function planChanged(planItem: PlanItem, blocks: number): ConflictException {
  const seats =
    planItem.plan === "TEAM"
      ? `${planItem.quantity} ${planItem.quantity === 1 ? "seat" : "seats"} and `
      : "";
  const storage =
    blocks === 0
      ? "no extra storage"
      : `${blocks} ${blocks === 1 ? "block" : "blocks"} of extra storage`;
  return new ConflictException({
    statusCode: HttpStatus.CONFLICT,
    error: "plan_changed",
    message: `Your plan changed since this page loaded, so nothing was changed now. It's ${planItem.plan === "TEAM" ? "Team" : "Pro"}, billed ${planItem.interval === "year" ? "yearly" : "monthly"}, with ${seats}${storage}. Check the price, then try again.`,
  });
}

function idOf(value: string | { id: string }): string {
  return typeof value === "string" ? value : value.id;
}

/**
 * Serializes work on one Stripe subscription, so two webhook deliveries
 * read and write its state one after the other and the later read wins.
 */
async function lockSubscription(tx: Tx, subscriptionId: string) {
  const key = `stripe-subscription:${subscriptionId}`;
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${key}))`;
}
