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
import {
  grantedPlan,
  lockAccount,
  PlanLimitsService,
} from "./plan-limits.service";
import {
  BillingInterval,
  checkoutUserIdOf,
  STRIPE_CLIENT,
  subscriptionIdOf,
  subscriptionState,
} from "./stripe-subscription";

/** The most storage add-on blocks one account can buy (1 TB). */
export const MAX_STORAGE_ADDON_BLOCKS = 100;

const ADDON_BLOCK_BYTES = PLAN_LIMITS.PRO.addonBlockBytes!;
// Each webhook transaction reads the subscription from Stripe while it holds
// the subscription's lock; the SDK's own timeout and retries fit inside.
const STRIPE_TRANSACTION_OPTIONS = { maxWait: 10_000, timeout: 60_000 };

/**
 * Stripe billing: Checkout for Pro, the customer portal, storage add-ons,
 * and the webhook that keeps each account's Subscription row in step with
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
    @Inject(STRIPE_CLIENT) private stripe: Stripe | null,
  ) {}

  /** Whether accounts can buy a plan here; the pricing page asks. */
  get checkoutAvailable(): boolean {
    return this.config.billing.enabled && this.stripe !== null;
  }

  /** The account page's billing section. */
  async summary(userId: string) {
    const [entitlements, subscription, overLimit] = await Promise.all([
      this.entitlements.summary(userId),
      this.prisma.subscription.findUnique({ where: { userId } }),
      this.planLimits.notice(userId),
    ]);
    const paid =
      subscription !== null &&
      subscription.externalSubscriptionId !== null &&
      grantedPlan(subscription) !== "FREE";
    return {
      ...entitlements,
      subscription: paid
        ? {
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
    };
  }

  /** Starts a hosted Checkout for Pro; resolves to the URL to send the user to. */
  async startCheckout(
    userId: string,
    interval: BillingInterval,
  ): Promise<{ url: string }> {
    const { stripe, settings } = this.client();
    const customer = await this.customerFor(userId, stripe);
    const session = await this.call("start a checkout", () =>
      stripe.checkout.sessions.create({
        mode: "subscription",
        customer,
        client_reference_id: userId,
        line_items: [
          {
            price:
              interval === "year"
                ? settings.proYearlyPrice
                : settings.proMonthlyPrice,
            quantity: 1,
          },
        ],
        // Prices are tax exclusive; Stripe Tax adds tax for the address
        // the customer gives, which Checkout saves to the customer.
        automatic_tax: { enabled: true },
        billing_address_collection: "required",
        customer_update: { address: "auto", name: "auto" },
        subscription_data: { metadata: { userId } },
        success_url: `${this.config.webUrl}/account?checkout=success#plan`,
        cancel_url: `${this.config.webUrl}/pricing`,
      }),
    );
    if (!session.url) {
      throw new BadGatewayException("Stripe did not return a checkout page.");
    }
    return { url: session.url };
  }

  /**
   * Opens Stripe's customer portal, where the owner updates their card,
   * sees invoices, switches between monthly and yearly, and cancels (at the
   * end of the period, as the portal is configured; see docs/DEPLOYMENT.md).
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
   * Sets how many storage add-on blocks a Pro subscription has. The number
   * is absolute, so sending it twice changes nothing the second time. More
   * blocks are invoiced at once, prorated, and take effect only once paid;
   * fewer are credited against the next invoice.
   *
   * The add-on is a monthly price and a subscription's items share one
   * billing interval, so a yearly plan cannot carry it.
   */
  async setStorageAddon(userId: string, blocks: number) {
    const { stripe, settings } = this.client();
    if (
      !Number.isInteger(blocks) ||
      blocks < 0 ||
      blocks > MAX_STORAGE_ADDON_BLOCKS
    ) {
      throw new BadRequestException(
        `Choose from 0 to ${MAX_STORAGE_ADDON_BLOCKS} storage blocks.`,
      );
    }
    const row = await this.prisma.subscription.findUnique({
      where: { userId },
    });
    if (!row?.externalSubscriptionId || grantedPlan(row) !== "PRO") {
      throw new ConflictException("Storage add-ons need a Pro plan.");
    }
    if (row.billingInterval === "year") {
      throw new ConflictException(
        "Storage add-ons are billed monthly, so they can't be added to a yearly plan yet.",
      );
    }
    const subscriptionId = row.externalSubscriptionId;

    await this.prisma.$transaction(async (tx) => {
      await lockSubscription(tx, subscriptionId);
      const current = await this.call("read your subscription", () =>
        stripe.subscriptions.retrieve(subscriptionId),
      );
      const addon = current.items.data.find(
        (item) => item.price.id === settings.storageAddonPrice,
      );
      const have = addon?.quantity ?? 0;
      if (blocks === have) return;
      const items: Stripe.SubscriptionUpdateParams.Item[] =
        blocks === 0
          ? [{ id: addon!.id, deleted: true }]
          : addon
            ? [{ id: addon.id, quantity: blocks }]
            : [{ price: settings.storageAddonPrice, quantity: blocks }];
      const updated = await this.call("change your storage", () =>
        stripe.subscriptions.update(
          subscriptionId,
          blocks > have
            ? {
                items,
                proration_behavior: "always_invoice",
                // The change waits for the payment and is dropped if it
                // fails, so unpaid storage is never granted.
                payment_behavior: "pending_if_incomplete",
              }
            : { items, proration_behavior: "create_prorations" },
        ),
      );
      if (updated.pending_update) {
        throw new HttpException(
          "Your payment didn't go through, so your storage is unchanged. Update your payment method under Manage billing and try again.",
          HttpStatus.PAYMENT_REQUIRED,
        );
      }
      await this.applySubscription(tx, updated, settings, userId);
    }, STRIPE_TRANSACTION_OPTIONS);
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
   * which two checkouts finished at once could create, is logged for the
   * operator to refund, and the account keeps its first.
   */
  private async applySubscription(
    tx: Tx,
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
        this.logger.error(
          `Account ${userId} has two live Stripe subscriptions, ${existing.externalSubscriptionId} and ${subscription.id}; it keeps the first. Refund and cancel the second in Stripe.`,
        );
        return userId;
      }
    }

    const data = {
      plan: state.plan,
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
   * The account's Stripe customer, created on its first checkout and kept
   * on its Subscription row. Refuses an account that already pays, which
   * changes its plan in the portal instead.
   */
  private async customerFor(userId: string, stripe: Stripe): Promise<string> {
    return this.prisma.$transaction(async (tx) => {
      await lockAccount(tx, userId);
      const row = await tx.subscription.findUnique({ where: { userId } });
      if (row && row.externalSubscriptionId && grantedPlan(row) !== "FREE") {
        throw new ConflictException(
          "You already have a paid plan. Change it with Manage billing on your account page.",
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
    }, STRIPE_TRANSACTION_OPTIONS);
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
 * Serializes work on one Stripe subscription, so two webhook deliveries
 * read and write its state one after the other and the later read wins.
 */
async function lockSubscription(tx: Tx, subscriptionId: string) {
  const key = `stripe-subscription:${subscriptionId}`;
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${key}))`;
}
