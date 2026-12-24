import {
  afterAll,
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest";
import request from "supertest";
import { INestApplication } from "@nestjs/common";
import { TestingModule } from "@nestjs/testing";
import Stripe from "stripe";
import { AbuseMonitor } from "../observability/abuse-monitor";
import { PrismaService } from "../prisma/prisma.service";
import {
  cleanDatabase,
  createAuthenticatedUser,
  createTestApp,
} from "../test/helpers";
import { STRIPE_CLIENT } from "./stripe-subscription";

const GB = 1024 ** 3;
const WEBHOOK_SECRET = "whsec_test_secret";
const STRIPE_ENV = {
  BILLING_ENABLED: "true",
  STRIPE_SECRET_KEY: "sk_test_loreum",
  STRIPE_WEBHOOK_SECRET: WEBHOOK_SECRET,
  STRIPE_PRICE_PRO_MONTHLY: "price_pro_month",
  STRIPE_PRICE_PRO_YEARLY: "price_pro_year",
  STRIPE_PRICE_STORAGE_ADDON: "price_storage",
  STRIPE_PRICE_STORAGE_ADDON_YEARLY: "price_storage_year",
  STRIPE_PRICE_TEAM_MONTHLY: "price_team_month",
  STRIPE_PRICE_TEAM_YEARLY: "price_team_year",
};
// 2027-01-15T00:00:00Z
const PERIOD_END = 1_799_971_200;

interface FakeSubscription {
  id: string;
  customer: string;
  status: Stripe.Subscription["status"];
  price: string;
  /** The plan item's quantity, which is Team's seats; 1 unless set. */
  seats?: number;
  storageBlocks?: number;
  /** The add-on's price; the monthly one unless set. */
  storagePrice?: string;
  cancelAtPeriodEnd?: boolean;
  userId?: string;
  pendingUpdate?: boolean;
  latestInvoice?: string;
}

/** A subscription as Stripe's API returns it, with the fields Loreum reads. */
function stripeSubscription(fake: FakeSubscription): Stripe.Subscription {
  const item = (id: string, price: string, quantity: number) => ({
    id,
    object: "subscription_item",
    price: { id: price, object: "price" },
    quantity,
    current_period_end: PERIOD_END,
  });
  return {
    id: fake.id,
    object: "subscription",
    customer: fake.customer,
    status: fake.status,
    cancel_at_period_end: fake.cancelAtPeriodEnd ?? false,
    cancel_at: null,
    metadata: fake.userId ? { userId: fake.userId } : {},
    pending_update: fake.pendingUpdate ? { expires_at: PERIOD_END } : null,
    latest_invoice: fake.latestInvoice ?? null,
    items: {
      object: "list",
      data: [
        item(`si_${fake.id}_plan`, fake.price, fake.seats ?? 1),
        ...(fake.storageBlocks
          ? [
              item(
                `si_${fake.id}_storage`,
                fake.storagePrice ?? "price_storage",
                fake.storageBlocks,
              ),
            ]
          : []),
      ],
    },
  } as unknown as Stripe.Subscription;
}

describe("Stripe billing (integration)", () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let module: TestingModule;
  let stripe: Stripe;
  let cookie: string;
  let csrfToken: string;
  let userId: string;
  /** Subscriptions as Stripe holds them now, by id. */
  let stripeSide: Map<string, FakeSubscription>;
  let eventCounter = 0;

  beforeAll(async () => {
    Object.assign(process.env, STRIPE_ENV);
    ({ app, prisma, module } = await createTestApp());
    stripe = module.get(STRIPE_CLIENT);
  });

  afterAll(async () => {
    for (const name of Object.keys(STRIPE_ENV)) delete process.env[name];
    await cleanDatabase(prisma);
    await app.close();
  });

  beforeEach(async () => {
    Object.assign(process.env, STRIPE_ENV);
    await cleanDatabase(prisma);
    const auth = await createAuthenticatedUser(prisma, module, {
      email: "writer@example.test",
      name: "Writer",
    });
    cookie = auth.cookie;
    csrfToken = auth.csrfToken;
    userId = auth.user.id;
    stripeSide = new Map();
    vi.spyOn(stripe.customers, "create").mockResolvedValue({
      id: "cus_writer",
    } as Stripe.Response<Stripe.Customer>);
    vi.spyOn(stripe.checkout.sessions, "create").mockResolvedValue({
      url: "https://checkout.stripe.com/c/pay/cs_test_1",
    } as Stripe.Response<Stripe.Checkout.Session>);
    openCheckouts([]);
    vi.spyOn(stripe.checkout.sessions, "expire").mockResolvedValue(
      {} as Stripe.Response<Stripe.Checkout.Session>,
    );
    vi.spyOn(stripe.billingPortal.sessions, "create").mockResolvedValue({
      url: "https://billing.stripe.com/p/session/test_1",
    } as Stripe.Response<Stripe.BillingPortal.Session>);
    vi.spyOn(stripe.subscriptions, "retrieve").mockImplementation((async (
      id: string,
    ) => {
      const fake = stripeSide.get(id);
      if (!fake) throw new Error(`no subscription ${id}`);
      return stripeSubscription(fake);
    }) as unknown as typeof stripe.subscriptions.retrieve);
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  /** The customer's open Checkout sessions, as Stripe lists them. */
  function openCheckouts(ids: string[]) {
    return vi.spyOn(stripe.checkout.sessions, "list").mockResolvedValue({
      object: "list",
      data: ids.map((id) => ({ id, object: "checkout.session" })),
      has_more: false,
    } as unknown as Stripe.Response<Stripe.ApiList<Stripe.Checkout.Session>>);
  }

  function post(path: string, body: object = {}) {
    return request(app.getHttpServer())
      .post(`/v1/billing${path}`)
      .set("Cookie", cookie)
      .set("x-csrf-token", csrfToken)
      .send(body);
  }

  async function billingSummary() {
    const res = await request(app.getHttpServer())
      .get("/v1/billing/me")
      .set("Cookie", cookie)
      .expect(200);
    return res.body;
  }

  /** Posts an event signed the way Stripe signs it. */
  function deliver(
    event: { id?: string; type: string; object: object; livemode?: boolean },
    secret = WEBHOOK_SECRET,
  ) {
    const payload = JSON.stringify({
      id: event.id ?? `evt_${++eventCounter}`,
      object: "event",
      type: event.type,
      livemode: event.livemode ?? false,
      created: 1_790_000_000,
      data: { object: event.object },
    });
    return request(app.getHttpServer())
      .post("/v1/billing/webhook")
      .set("Content-Type", "application/json")
      .set(
        "Stripe-Signature",
        stripe.webhooks.generateTestHeaderString({ payload, secret }),
      )
      .send(payload);
  }

  /** The account finishes checkout for a monthly Pro subscription. */
  async function completeCheckout(subscriptionId = "sub_1") {
    stripeSide.set(subscriptionId, {
      id: subscriptionId,
      customer: "cus_writer",
      status: "active",
      price: "price_pro_month",
      userId,
    });
    await post("/checkout", { interval: "month" }).expect(201);
    await deliver({
      type: "checkout.session.completed",
      object: {
        id: "cs_test_1",
        object: "checkout.session",
        mode: "subscription",
        subscription: subscriptionId,
        client_reference_id: userId,
      },
    }).expect(200);
  }

  /** Stripe takes every subscription update and its payment succeeds. */
  function stripeAppliesUpdates() {
    return vi.spyOn(stripe.subscriptions, "update").mockImplementation((async (
      id: string,
      params: Stripe.SubscriptionUpdateParams,
    ) => {
      const fake = stripeSide.get(id)!;
      for (const item of params.items!) {
        if (item.id === `si_${id}_plan`) {
          fake.price = item.price ?? fake.price;
          fake.seats = item.quantity ?? fake.seats;
        } else if (item.deleted) {
          fake.storageBlocks = 0;
        } else {
          fake.storageBlocks = item.quantity!;
          fake.storagePrice = item.price!;
        }
      }
      return stripeSubscription(fake);
    }) as unknown as typeof stripe.subscriptions.update);
  }

  function put(path: string, body: object) {
    return request(app.getHttpServer())
      .put(`/v1/billing${path}`)
      .set("Cookie", cookie)
      .set("x-csrf-token", csrfToken)
      .send(body);
  }

  /** The account pays for Team with `seats`, on the monthly plan. */
  async function onTeam(seats: number) {
    stripeSide.set("sub_1", {
      id: "sub_1",
      customer: "cus_writer",
      status: "active",
      price: "price_team_month",
      seats,
      userId,
    });
    await subscriptionEvent("customer.subscription.created").expect(200);
  }

  /** The plan and billing period a page shows, as its requests name them. */
  function page(currentPlan: "PRO" | "TEAM", currentInterval = "month") {
    return { currentPlan, currentInterval };
  }

  /** Asks for `seats` from a page that shows `currentSeats`. */
  function putSeats(seats: number, currentSeats: number, shown = page("TEAM")) {
    return put("/seats", { seats, currentSeats, ...shown });
  }

  /** Asks for Team with `seats`. */
  function putTeam(seats: number, shown = page("PRO")) {
    return put("/team", { seats, ...shown });
  }

  /** Asks for `blocks` from a page that shows `currentBlocks`. */
  function putBlocks(
    blocks: number,
    currentBlocks: number,
    shown = page("PRO"),
  ) {
    return put("/storage-addon", { blocks, currentBlocks, ...shown });
  }

  /** A person who edits one of the account's worlds, using a seat. */
  async function addAuthors(names: string[]) {
    const world = await prisma.project.create({
      data: { name: "Saltmere", slug: "saltmere", ownerId: userId },
    });
    for (const name of names) {
      const { user } = await createAuthenticatedUser(prisma, module, {
        email: `${name}@example.test`,
        name,
      });
      await prisma.worldMember.create({
        data: { projectId: world.id, userId: user.id, role: "AUTHOR" },
      });
    }
  }

  function subscriptionEvent(
    type: string,
    subscriptionId = "sub_1",
    id?: string,
  ) {
    return deliver({
      id,
      type,
      object: { id: subscriptionId, object: "subscription" },
    });
  }

  describe("checkout", () => {
    it("opens a subscription checkout with Stripe Tax and a required billing address for a new customer", async () => {
      const res = await post("/checkout", { interval: "year" }).expect(201);

      expect(res.body).toEqual({
        url: "https://checkout.stripe.com/c/pay/cs_test_1",
      });
      expect(stripe.customers.create).toHaveBeenCalledWith(
        {
          email: "writer@example.test",
          name: "Writer",
          metadata: { userId },
        },
        { idempotencyKey: `loreum-customer-${userId}` },
      );
      expect(stripe.checkout.sessions.create).toHaveBeenCalledWith({
        mode: "subscription",
        customer: "cus_writer",
        client_reference_id: userId,
        line_items: [{ price: "price_pro_year", quantity: 1 }],
        automatic_tax: { enabled: true },
        billing_address_collection: "required",
        customer_update: { address: "auto", name: "auto" },
        subscription_data: { metadata: { userId } },
        success_url: "http://localhost:3020/account?checkout=success#plan",
        cancel_url: "http://localhost:3020/pricing",
      });
    });

    it("returns to the page that started checkout when it names one on this site", async () => {
      await post("/checkout", {
        interval: "month",
        returnTo: "/projects/new?template=5e-campaign",
      }).expect(201);

      expect(stripe.checkout.sessions.create).toHaveBeenCalledWith(
        expect.objectContaining({
          success_url:
            "http://localhost:3020/projects/new?template=5e-campaign&checkout=success",
          cancel_url: "http://localhost:3020/projects/new?template=5e-campaign",
        }),
      );
    });

    it("refuses a return page on another site without opening a checkout", async () => {
      for (const returnTo of [
        "https://evil.example/pay",
        "//evil.example/pay",
        "/\\evil.example/pay",
        "/\t/evil.example/pay",
        "/\n/evil.example/pay",
      ]) {
        await post("/checkout", { interval: "month", returnTo }).expect(400);
      }

      expect(stripe.checkout.sessions.create).not.toHaveBeenCalled();
    });

    it("expires the customer's other open checkouts before opening a new one", async () => {
      await post("/checkout", { interval: "month" }).expect(201);
      const list = openCheckouts(["cs_earlier_tab"]);

      await post("/checkout", { interval: "month" }).expect(201);

      expect(list).toHaveBeenLastCalledWith({
        customer: "cus_writer",
        status: "open",
        limit: 100,
      });
      expect(stripe.checkout.sessions.expire).toHaveBeenCalledExactlyOnceWith(
        "cs_earlier_tab",
      );
      const [expired] = vi.mocked(stripe.checkout.sessions.expire).mock
        .invocationCallOrder;
      const [, created] = vi.mocked(stripe.checkout.sessions.create).mock
        .invocationCallOrder;
      expect(expired).toBeLessThan(created!);
    });

    it("opens the new checkout when an earlier one was completed before it could be expired", async () => {
      openCheckouts(["cs_just_paid"]);
      vi.mocked(stripe.checkout.sessions.expire).mockRejectedValue(
        new Stripe.errors.StripeInvalidRequestError({
          type: "invalid_request_error",
          message:
            "Only Checkout Sessions with a status in [open] can be expired.",
        }),
      );

      const res = await post("/checkout", { interval: "month" }).expect(201);

      expect(res.body).toEqual({
        url: "https://checkout.stripe.com/c/pay/cs_test_1",
      });
    });

    it("reuses the account's Stripe customer on a later checkout", async () => {
      await post("/checkout", { interval: "month" }).expect(201);
      await post("/checkout", { interval: "month" }).expect(201);

      expect(stripe.customers.create).toHaveBeenCalledTimes(1);
      expect(
        await prisma.subscription.findUniqueOrThrow({ where: { userId } }),
      ).toMatchObject({
        plan: "FREE",
        externalProvider: "stripe",
        externalCustomerId: "cus_writer",
        externalSubscriptionId: null,
      });
    });

    it("sends an account that already pays to its account page instead", async () => {
      await completeCheckout();

      const res = await post("/checkout", { interval: "year" }).expect(409);

      expect(res.body.message).toBe(
        "You already have a paid plan. Change it on your account page.",
      );
    });

    it("refuses an interval other than month or year", async () => {
      await post("/checkout", { interval: "week" }).expect(400);
      expect(stripe.checkout.sessions.create).not.toHaveBeenCalled();
    });

    it("is not offered while billing is off", async () => {
      delete process.env.BILLING_ENABLED;

      await post("/checkout", { interval: "month" }).expect(404);
      const availability = await request(app.getHttpServer())
        .get("/v1/billing/availability")
        .expect(200);

      expect(availability.body).toEqual({ checkout: false, team: false });
      expect(stripe.customers.create).not.toHaveBeenCalled();
    });
  });

  describe("portal", () => {
    it("opens the portal for the account's customer and returns to the account page", async () => {
      await completeCheckout();

      const res = await post("/portal").expect(201);

      expect(res.body).toEqual({
        url: "https://billing.stripe.com/p/session/test_1",
      });
      expect(stripe.billingPortal.sessions.create).toHaveBeenCalledWith({
        customer: "cus_writer",
        return_url: "http://localhost:3020/account#plan",
      });
    });

    it("refuses an account that has never checked out", async () => {
      await post("/portal").expect(409);
    });
  });

  describe("webhook", () => {
    it("gives the account Pro once its checkout completes", async () => {
      await completeCheckout();

      const summary = await billingSummary();
      expect({
        plan: summary.plan,
        effectivePlan: summary.effectivePlan,
        subscription: summary.subscription,
        canManageBilling: summary.canManageBilling,
        storageLimit: summary.imageStorage.limitBytes,
      }).toEqual({
        plan: "PRO",
        effectivePlan: "PRO",
        subscription: {
          plan: "PRO",
          status: "ACTIVE",
          billingInterval: "month",
          currentPeriodEnd: "2027-01-15T00:00:00.000Z",
          cancelAtPeriodEnd: false,
          addonBlocks: 0,
        },
        canManageBilling: true,
        storageLimit: 10 * GB,
      });
    });

    it("refuses a body whose signature does not match, and changes nothing", async () => {
      stripeSide.set("sub_1", {
        id: "sub_1",
        customer: "cus_writer",
        status: "active",
        price: "price_pro_month",
        userId,
      });

      const res = await deliver(
        {
          type: "customer.subscription.created",
          object: { id: "sub_1", object: "subscription" },
        },
        "whsec_someone_else",
      ).expect(400);

      expect(res.body.message).toBe("The webhook signature does not match.");
      expect(await prisma.subscription.count()).toBe(0);
      expect(await prisma.stripeEvent.count()).toBe(0);
    });

    it("refuses a delivery without a signature", async () => {
      await request(app.getHttpServer())
        .post("/v1/billing/webhook")
        .set("Content-Type", "application/json")
        .send({ id: "evt_unsigned", type: "customer.subscription.created" })
        .expect(400);
    });

    it("refuses a live-mode event on a test-mode key", async () => {
      const res = await deliver({
        type: "customer.subscription.created",
        object: { id: "sub_1", object: "subscription" },
        livemode: true,
      }).expect(400);

      expect(res.body.message).toBe(
        "This API uses a test Stripe key and refuses live events.",
      );
    });

    it("applies a redelivered event once", async () => {
      await completeCheckout();
      const reads = vi.mocked(stripe.subscriptions.retrieve).mock.calls.length;

      await subscriptionEvent(
        "customer.subscription.updated",
        "sub_1",
        "evt_same",
      ).expect(200);
      await subscriptionEvent(
        "customer.subscription.updated",
        "sub_1",
        "evt_same",
      ).expect(200);

      expect(
        vi.mocked(stripe.subscriptions.retrieve).mock.calls.length - reads,
      ).toBe(1);
      expect(
        await prisma.stripeEvent.count({ where: { id: "evt_same" } }),
      ).toBe(1);
    });

    it("ends with the subscription's current state when an older event arrives after a newer one", async () => {
      await completeCheckout();
      stripeSide.get("sub_1")!.status = "canceled";

      // The deletion is delivered first, then the update that preceded it.
      await subscriptionEvent("customer.subscription.deleted").expect(200);
      await subscriptionEvent("customer.subscription.updated").expect(200);

      const summary = await billingSummary();
      expect([summary.plan, summary.subscription]).toEqual(["FREE", null]);
      expect(
        await prisma.subscription.findUniqueOrThrow({ where: { userId } }),
      ).toMatchObject({ plan: "PRO", status: "CANCELED" });
    });

    it("keeps Pro while Stripe retries a failed payment", async () => {
      await completeCheckout();
      stripeSide.get("sub_1")!.status = "past_due";

      await deliver({
        type: "invoice.payment_failed",
        object: {
          id: "in_1",
          object: "invoice",
          parent: {
            type: "subscription_details",
            subscription_details: { subscription: "sub_1", metadata: {} },
          },
        },
      }).expect(200);

      const summary = await billingSummary();
      expect([
        summary.effectivePlan,
        summary.subscription.status,
        summary.imageStorage.limitBytes,
      ]).toEqual(["PRO", "PAST_DUE", 10 * GB]);
    });

    it("keeps Pro until the period ends after the owner cancels", async () => {
      await completeCheckout();
      stripeSide.get("sub_1")!.cancelAtPeriodEnd = true;

      await subscriptionEvent("customer.subscription.updated").expect(200);

      const summary = await billingSummary();
      expect([summary.effectivePlan, summary.subscription]).toEqual([
        "PRO",
        {
          plan: "PRO",
          status: "ACTIVE",
          billingInterval: "month",
          currentPeriodEnd: "2027-01-15T00:00:00.000Z",
          cancelAtPeriodEnd: true,
          addonBlocks: 0,
        },
      ]);
    });

    it("ignores a late event about an earlier subscription the account has replaced", async () => {
      await completeCheckout("sub_old");
      stripeSide.get("sub_old")!.status = "canceled";
      await subscriptionEvent("customer.subscription.deleted", "sub_old");
      await completeCheckout("sub_new");

      await subscriptionEvent(
        "customer.subscription.deleted",
        "sub_old",
      ).expect(200);

      expect(
        await prisma.subscription.findUniqueOrThrow({ where: { userId } }),
      ).toMatchObject({
        externalSubscriptionId: "sub_new",
        plan: "PRO",
        status: "ACTIVE",
      });
    });

    describe("a second live subscription", () => {
      function stripeRefunds() {
        return vi.spyOn(stripe.refunds, "create").mockResolvedValue({
          id: "re_1",
        } as Stripe.Response<Stripe.Refund>);
      }

      function stripeCancels() {
        return vi
          .spyOn(stripe.subscriptions, "cancel")
          .mockImplementation((async (id: string) => {
            const fake = stripeSide.get(id)!;
            fake.status = "canceled";
            return stripeSubscription(fake);
          }) as unknown as typeof stripe.subscriptions.cancel);
      }

      /** A second checkout's subscription, paid with pi_second. */
      function secondCheckoutCompletes(eventId?: string) {
        stripeSide.set("sub_2", {
          id: "sub_2",
          customer: "cus_writer",
          status: "active",
          price: "price_pro_year",
          userId,
          latestInvoice: "in_second",
        });
        return deliver({
          id: eventId,
          type: "checkout.session.completed",
          object: {
            id: "cs_test_2",
            object: "checkout.session",
            mode: "subscription",
            subscription: "sub_2",
            client_reference_id: userId,
          },
        });
      }

      beforeEach(() => {
        vi.spyOn(stripe.invoicePayments, "list").mockResolvedValue({
          object: "list",
          data: [
            {
              id: "inpay_second",
              object: "invoice_payment",
              payment: { type: "payment_intent", payment_intent: "pi_second" },
            },
          ],
          has_more: false,
        } as unknown as Stripe.Response<Stripe.ApiList<Stripe.InvoicePayment>>);
      });

      it("is refunded and canceled while the account keeps its first", async () => {
        await completeCheckout("sub_1");
        const refund = stripeRefunds();
        const cancel = stripeCancels();

        await secondCheckoutCompletes().expect(200);

        expect(stripe.invoicePayments.list).toHaveBeenCalledExactlyOnceWith({
          invoice: "in_second",
          status: "paid",
          limit: 100,
        });
        expect(refund).toHaveBeenCalledExactlyOnceWith(
          {
            payment_intent: "pi_second",
            reason: "duplicate",
            metadata: { duplicateSubscription: "sub_2" },
          },
          { idempotencyKey: "loreum-duplicate-refund-pi_second" },
        );
        expect(cancel).toHaveBeenCalledExactlyOnceWith("sub_2", {
          prorate: false,
        });
        expect(
          await prisma.subscription.findUniqueOrThrow({ where: { userId } }),
        ).toMatchObject({
          externalSubscriptionId: "sub_1",
          plan: "PRO",
          status: "ACTIVE",
          billingInterval: "month",
        });
      });

      it("is not refunded again by later events about it", async () => {
        await completeCheckout("sub_1");
        const refund = stripeRefunds();
        const cancel = stripeCancels();
        await secondCheckoutCompletes().expect(200);

        await subscriptionEvent(
          "customer.subscription.updated",
          "sub_2",
        ).expect(200);
        await subscriptionEvent(
          "customer.subscription.deleted",
          "sub_2",
        ).expect(200);

        expect([refund.mock.calls.length, cancel.mock.calls.length]).toEqual([
          1, 1,
        ]);
        expect(
          await prisma.subscription.findUniqueOrThrow({ where: { userId } }),
        ).toMatchObject({ externalSubscriptionId: "sub_1", status: "ACTIVE" });
      });

      it("is canceled on Stripe's redelivery after the cancel failed, taking Stripe's already-refunded answer as done", async () => {
        await completeCheckout("sub_1");
        const refund = stripeRefunds();
        refund.mockResolvedValueOnce({
          id: "re_1",
        } as Stripe.Response<Stripe.Refund>);
        refund.mockRejectedValue(
          new Stripe.errors.StripeInvalidRequestError({
            type: "invalid_request_error",
            code: "charge_already_refunded",
            message: "Charge has already been refunded.",
          }),
        );
        const cancel = stripeCancels();
        cancel.mockRejectedValueOnce(
          new Stripe.errors.StripeAPIError({
            type: "api_error",
            message: "Stripe is having trouble.",
          }),
        );

        await secondCheckoutCompletes("evt_second").expect(502);
        await secondCheckoutCompletes("evt_second").expect(200);

        expect([refund.mock.calls.length, cancel.mock.calls.length]).toEqual([
          2, 2,
        ]);
        expect(stripeSide.get("sub_2")!.status).toBe("canceled");
        expect(
          await prisma.subscription.findUniqueOrThrow({ where: { userId } }),
        ).toMatchObject({ externalSubscriptionId: "sub_1", status: "ACTIVE" });
      });

      it("becomes the account's subscription when Stripe says the first has already ended", async () => {
        await completeCheckout("sub_1");
        // The first ended, and its event has not arrived yet.
        stripeSide.get("sub_1")!.status = "canceled";
        const refund = stripeRefunds();
        const cancel = stripeCancels();

        await secondCheckoutCompletes().expect(200);

        expect(refund).not.toHaveBeenCalled();
        expect(cancel).not.toHaveBeenCalled();
        expect(
          await prisma.subscription.findUniqueOrThrow({ where: { userId } }),
        ).toMatchObject({
          externalSubscriptionId: "sub_2",
          plan: "PRO",
          status: "ACTIVE",
          billingInterval: "year",
        });
      });
    });

    it("accepts a burst of deliveries past the rate limit without reporting the sender as abusive", async () => {
      const abuse = vi.spyOn(module.get(AbuseMonitor), "record");
      const throttleSetting = process.env.THROTTLE_DISABLED;
      process.env.THROTTLE_DISABLED = "false";
      try {
        // More than the default limit allows one address in ten seconds.
        const responses = await Promise.all(
          Array.from({ length: 60 }, () =>
            deliver({
              type: "customer.created",
              object: { id: "cus_writer", object: "customer" },
            }),
          ),
        );

        expect(new Set(responses.map((res) => res.status))).toEqual(
          new Set([200]),
        );
        expect(abuse).not.toHaveBeenCalled();
      } finally {
        process.env.THROTTLE_DISABLED = throttleSetting;
      }
    });

    it("ignores a subscription that belongs to no Loreum account", async () => {
      stripeSide.set("sub_stray", {
        id: "sub_stray",
        customer: "cus_stranger",
        status: "active",
        price: "price_pro_month",
      });

      await subscriptionEvent(
        "customer.subscription.created",
        "sub_stray",
      ).expect(200);

      expect(await prisma.subscription.count()).toBe(0);
    });

    it("acknowledges an event type Loreum does not act on", async () => {
      await deliver({
        type: "customer.created",
        object: { id: "cus_writer", object: "customer" },
      }).expect(200);

      expect(stripe.subscriptions.retrieve).not.toHaveBeenCalled();
    });
  });

  describe("Team", () => {
    it("opens a checkout for the chosen number of seats", async () => {
      await post("/checkout", {
        plan: "TEAM",
        seats: 3,
        interval: "year",
      }).expect(201);

      expect(stripe.checkout.sessions.create).toHaveBeenCalledWith(
        expect.objectContaining({
          line_items: [{ price: "price_team_year", quantity: 3 }],
          automatic_tax: { enabled: true },
        }),
      );
    });

    it.each([
      { plan: "TEAM", interval: "month" },
      { plan: "TEAM", interval: "month", seats: 0 },
      { plan: "TEAM", interval: "month", seats: 1.5 },
      { plan: "PRO", interval: "month", seats: 3 },
    ])("refuses the checkout %o", async (body) => {
      await post("/checkout", body).expect(400);

      expect(stripe.checkout.sessions.create).not.toHaveBeenCalled();
    });

    it("is not sold without its prices, while Pro still is", async () => {
      delete process.env.STRIPE_PRICE_TEAM_MONTHLY;
      delete process.env.STRIPE_PRICE_TEAM_YEARLY;

      const res = await post("/checkout", {
        plan: "TEAM",
        seats: 2,
        interval: "month",
      }).expect(409);
      expect(res.body.message).toBe("The Team plan isn't on sale here.");
      const availability = await request(app.getHttpServer())
        .get("/v1/billing/availability")
        .expect(200);
      expect(availability.body).toEqual({ checkout: true, team: false });
      await post("/checkout", { interval: "month" }).expect(201);
    });

    it("gives the account its paid seats once Stripe reports them", async () => {
      await onTeam(3);

      const summary = await billingSummary();
      expect([
        summary.plan,
        summary.teamSeats,
        summary.subscription.plan,
        summary.imageStorage.limitBytes,
      ]).toEqual(["TEAM", { used: 1, total: 3 }, "TEAM", 75 * GB]);
    });

    it("moves a Pro subscription to Team at its own interval, charged at once", async () => {
      await completeCheckout();
      const update = stripeAppliesUpdates();

      const res = await putTeam(2).expect(200);

      expect(update).toHaveBeenCalledExactlyOnceWith("sub_1", {
        items: [
          { id: "si_sub_1_plan", price: "price_team_month", quantity: 2 },
        ],
        proration_behavior: "always_invoice",
        payment_behavior: "pending_if_incomplete",
      });
      expect([res.body.plan, res.body.teamSeats]).toEqual([
        "TEAM",
        { used: 1, total: 2 },
      ]);
    });

    it("changes nothing when an account already on Team asks to move to it", async () => {
      await onTeam(2);
      const update = stripeAppliesUpdates();

      const res = await putTeam(5, page("TEAM")).expect(409);

      expect(res.body.message).toBe(
        "You're already on the Team plan. Change its number of seats instead.",
      );
      expect(update).not.toHaveBeenCalled();
    });

    it("charges once when a move to Team that already succeeded is sent again", async () => {
      await completeCheckout();
      const update = stripeAppliesUpdates();

      const first = await putTeam(2).expect(200);
      const second = await putTeam(2).expect(200);

      expect([first.body.teamSeats, second.body.teamSeats]).toEqual([
        { used: 1, total: 2 },
        { used: 1, total: 2 },
      ]);
      expect(update).toHaveBeenCalledTimes(1);
    });

    it("changes nothing when the account moved to Team with other seats after the page showed Pro", async () => {
      await onTeam(3);
      const update = stripeAppliesUpdates();

      const res = await putTeam(2).expect(409);

      expect(res.body.error).toBe("plan_changed");
      expect(update).not.toHaveBeenCalled();
    });

    it("adds a seat, invoiced at once", async () => {
      await onTeam(2);
      const update = stripeAppliesUpdates();

      const res = await putSeats(3, 2).expect(200);

      expect(update).toHaveBeenCalledExactlyOnceWith("sub_1", {
        items: [{ id: "si_sub_1_plan", quantity: 3 }],
        proration_behavior: "always_invoice",
        payment_behavior: "pending_if_incomplete",
      });
      expect(res.body.teamSeats).toEqual({ used: 1, total: 3 });
    });

    it("changes nothing when the seats changed after the page showed them", async () => {
      await onTeam(3);
      const update = stripeAppliesUpdates();

      const res = await putSeats(4, 5).expect(409);

      expect(res.body).toMatchObject({
        error: "plan_changed",
        message:
          "Your plan changed since this page loaded, so nothing was changed now. It's Team, billed monthly, with 3 seats and no extra storage. Check the price, then try again.",
      });
      expect(update).not.toHaveBeenCalled();
      expect((await billingSummary()).teamSeats).toEqual({ used: 1, total: 3 });
    });

    it("shows Stripe's number of seats after refusing a change made from an outdated one", async () => {
      await onTeam(5);
      // Changed in Stripe, and its event has not arrived yet.
      stripeSide.get("sub_1")!.seats = 3;
      const update = stripeAppliesUpdates();

      await putSeats(4, 5).expect(409);

      expect(update).not.toHaveBeenCalled();
      expect((await billingSummary()).teamSeats).toEqual({ used: 1, total: 3 });
    });

    it("charges once when a request that already succeeded is sent again", async () => {
      await onTeam(2);
      const update = stripeAppliesUpdates();

      const first = await putSeats(3, 2).expect(200);
      const second = await putSeats(3, 2).expect(200);

      expect([first.body.teamSeats, second.body.teamSeats]).toEqual([
        { used: 1, total: 3 },
        { used: 1, total: 3 },
      ]);
      expect(update).toHaveBeenCalledTimes(1);
    });

    it("charges once when the same request arrives twice at once", async () => {
      await onTeam(2);
      const update = stripeAppliesUpdates();

      const responses = await Promise.all([putSeats(3, 2), putSeats(3, 2)]);

      expect(responses.map((res) => res.status)).toEqual([200, 200]);
      expect(update).toHaveBeenCalledTimes(1);
    });

    it("gives the paid seats when a request is sent again after Stripe took it but the API didn't save it", async () => {
      await onTeam(2);
      stripeSide.get("sub_1")!.seats = 3;
      const update = stripeAppliesUpdates();

      const res = await putSeats(3, 2).expect(200);

      expect(res.body.teamSeats).toEqual({ used: 1, total: 3 });
      expect(update).not.toHaveBeenCalled();
    });

    it("refuses a change that doesn't say how many seats the page showed", async () => {
      await onTeam(2);
      const update = stripeAppliesUpdates();

      await put("/seats", { seats: 3, ...page("TEAM") }).expect(400);

      expect(update).not.toHaveBeenCalled();
    });

    it("keeps the seats the account has when the payment for more fails", async () => {
      await onTeam(2);
      vi.spyOn(stripe.subscriptions, "update").mockResolvedValue(
        stripeSubscription({
          ...stripeSide.get("sub_1")!,
          pendingUpdate: true,
        }) as Stripe.Response<Stripe.Subscription>,
      );

      await putSeats(3, 2).expect(402);

      expect((await billingSummary()).teamSeats).toEqual({ used: 1, total: 2 });
    });

    it("removes a free seat with a credit, and refuses to go below the seats in use", async () => {
      await onTeam(4);
      await addAuthors(["ravi", "priya"]);
      const update = stripeAppliesUpdates();

      const res = await putSeats(3, 4).expect(200);
      expect(res.body.teamSeats).toEqual({ used: 3, total: 3 });
      expect(update).toHaveBeenCalledExactlyOnceWith("sub_1", {
        items: [{ id: "si_sub_1_plan", quantity: 3 }],
        proration_behavior: "create_prorations",
      });

      const refused = await putSeats(2, 3).expect(409);
      expect(refused.body.message).toBe(
        "3 seats are in use, counting yours. Remove someone from your worlds before you remove a seat.",
      );
      expect(update).toHaveBeenCalledTimes(1);
    });

    it("makes a read-only author active as soon as a seat is added", async () => {
      await onTeam(2);
      await addAuthors(["ravi", "priya"]);
      await prisma.worldMember.updateMany({
        where: { user: { email: "priya@example.test" } },
        data: { status: "READ_ONLY", statusReason: "plan_limit" },
      });
      stripeAppliesUpdates();

      await putSeats(3, 2).expect(200);

      expect(
        await prisma.worldMember.count({ where: { status: "ACTIVE" } }),
      ).toBe(2);
    });

    it("keeps the seats when billing switches to yearly", async () => {
      await onTeam(3);
      const update = stripeAppliesUpdates();

      const res = await put("/interval", { interval: "year" }).expect(200);

      expect(update).toHaveBeenCalledExactlyOnceWith("sub_1", {
        items: [{ id: "si_sub_1_plan", price: "price_team_year", quantity: 3 }],
        proration_behavior: "always_invoice",
        payment_behavior: "pending_if_incomplete",
      });
      expect([
        res.body.teamSeats.total,
        res.body.subscription.billingInterval,
      ]).toEqual([3, "year"]);
    });

    it("sells storage blocks on Team", async () => {
      await onTeam(2);
      stripeAppliesUpdates();

      const res = await putBlocks(1, 0, page("TEAM")).expect(200);

      expect(res.body.imageStorage.limitBytes).toBe(60 * GB);
    });

    it("has no seats to change on Pro", async () => {
      await completeCheckout();
      const update = stripeAppliesUpdates();

      const res = await putSeats(2, 1, page("PRO")).expect(409);

      expect(res.body.message).toBe("Seats need the Team plan.");
      expect(update).not.toHaveBeenCalled();
    });

    it("can't change seats while billing is off", async () => {
      await onTeam(2);
      delete process.env.BILLING_ENABLED;

      await putSeats(3, 2).expect(404);
      await putTeam(3).expect(404);
    });
  });

  describe("a plan switched to yearly after the page showed it monthly", () => {
    it.each([
      {
        change: "a new seat",
        prices: ["price_team_month", "price_team_year"],
        send: () => putSeats(2, 1),
        now: "Team, billed yearly, with 1 seat and no extra storage",
      },
      {
        change: "a new storage block",
        prices: ["price_pro_month", "price_pro_year"],
        send: () => putBlocks(1, 0),
        now: "Pro, billed yearly, with no extra storage",
      },
      {
        change: "a move to Team",
        prices: ["price_pro_month", "price_pro_year"],
        send: () => putTeam(2),
        now: "Pro, billed yearly, with no extra storage",
      },
    ])(
      "is not charged for $change, and shows as yearly afterwards",
      async ({ prices, send, now }) => {
        const [monthly, yearly] = prices as [string, string];
        await completeCheckout();
        stripeSide.get("sub_1")!.price = monthly;
        await subscriptionEvent("customer.subscription.updated").expect(200);
        // Switched in Stripe, and its event has not arrived yet.
        stripeSide.get("sub_1")!.price = yearly;
        const update = stripeAppliesUpdates();

        const res = await send().expect(409);

        expect(res.body).toMatchObject({
          error: "plan_changed",
          message: `Your plan changed since this page loaded, so nothing was changed now. It's ${now}. Check the price, then try again.`,
        });
        expect(update).not.toHaveBeenCalled();
        expect((await billingSummary()).subscription.billingInterval).toBe(
          "year",
        );
      },
    );

    it("is refused even when it already has the number asked for", async () => {
      await onTeam(3);
      stripeSide.get("sub_1")!.price = "price_team_year";
      stripeSide.get("sub_1")!.storageBlocks = 2;
      stripeSide.get("sub_1")!.storagePrice = "price_storage_year";
      const update = stripeAppliesUpdates();

      const seats = await putSeats(3, 2).expect(409);
      const storage = await putBlocks(2, 1, page("TEAM")).expect(409);
      const team = await putTeam(3).expect(409);

      expect([seats, storage, team].map((res) => res.body.error)).toEqual([
        "plan_changed",
        "plan_changed",
        "plan_changed",
      ]);
      expect(update).not.toHaveBeenCalled();
    });

    it.each([
      ["/seats", { seats: 2, currentSeats: 1 }],
      ["/storage-addon", { blocks: 1, currentBlocks: 0 }],
      ["/team", { seats: 2 }],
    ])(
      "can't be changed through %s without naming the plan and period shown",
      async (path, body) => {
        await completeCheckout();
        const update = stripeAppliesUpdates();

        await put(path, body).expect(400);

        expect(update).not.toHaveBeenCalled();
      },
    );
  });

  describe("storage add-on", () => {
    async function hasBlocks(blocks: number) {
      await completeCheckout();
      stripeSide.get("sub_1")!.storageBlocks = blocks;
      await subscriptionEvent("customer.subscription.updated").expect(200);
    }

    it("changes nothing when the blocks changed after the page showed them", async () => {
      await hasBlocks(3);
      const update = stripeAppliesUpdates();

      const res = await putBlocks(4, 5).expect(409);

      expect(res.body).toMatchObject({
        error: "plan_changed",
        message:
          "Your plan changed since this page loaded, so nothing was changed now. It's Pro, billed monthly, with 3 blocks of extra storage. Check the price, then try again.",
      });
      expect(update).not.toHaveBeenCalled();
      expect((await billingSummary()).subscription.addonBlocks).toBe(3);
    });

    it("charges once for more blocks when a request that already succeeded is sent again", async () => {
      await hasBlocks(1);
      const update = stripeAppliesUpdates();

      const first = await putBlocks(2, 1).expect(200);
      const second = await putBlocks(2, 1).expect(200);

      expect([
        first.body.subscription.addonBlocks,
        second.body.subscription.addonBlocks,
      ]).toEqual([2, 2]);
      expect(update).toHaveBeenCalledTimes(1);
    });

    it("refuses a change that doesn't say how many blocks the page showed", async () => {
      await completeCheckout();
      const update = stripeAppliesUpdates();

      await put("/storage-addon", { blocks: 1, ...page("PRO") }).expect(400);

      expect(update).not.toHaveBeenCalled();
    });

    it("adds storage blocks, invoiced at once and granted once paid", async () => {
      await completeCheckout();
      const update = stripeAppliesUpdates();

      const res = await putBlocks(2, 0).expect(200);

      expect(update).toHaveBeenCalledWith("sub_1", {
        items: [{ price: "price_storage", quantity: 2 }],
        proration_behavior: "always_invoice",
        payment_behavior: "pending_if_incomplete",
      });
      expect([
        res.body.subscription.addonBlocks,
        res.body.imageStorage.limitBytes,
      ]).toEqual([2, 30 * GB]);
    });

    it("removes the add-on with a credit toward the next invoice", async () => {
      await completeCheckout();
      stripeSide.get("sub_1")!.storageBlocks = 3;
      await subscriptionEvent("customer.subscription.updated");
      const update = stripeAppliesUpdates();

      const res = await putBlocks(0, 3).expect(200);

      expect(update).toHaveBeenCalledWith("sub_1", {
        items: [{ id: "si_sub_1_storage", deleted: true }],
        proration_behavior: "create_prorations",
      });
      expect(res.body.imageStorage.limitBytes).toBe(10 * GB);
    });

    it("changes nothing when the account already has that many blocks", async () => {
      await completeCheckout();
      const update = stripeAppliesUpdates();

      await putBlocks(0, 0).expect(200);

      expect(update).not.toHaveBeenCalled();
    });

    it("leaves storage unchanged when the payment for more fails", async () => {
      await completeCheckout();
      vi.spyOn(stripe.subscriptions, "update").mockResolvedValue({
        ...stripeSubscription({
          ...stripeSide.get("sub_1")!,
          pendingUpdate: true,
        }),
      } as Stripe.Response<Stripe.Subscription>);

      const res = await putBlocks(1, 0).expect(402);

      expect(res.body.message).toBe(
        "Your payment didn't go through, so nothing changed. Update your payment method under Manage billing and try again.",
      );
      expect((await billingSummary()).imageStorage.limitBytes).toBe(10 * GB);
    });

    it("adds storage to a yearly plan at the yearly add-on price", async () => {
      stripeSide.set("sub_1", {
        id: "sub_1",
        customer: "cus_writer",
        status: "active",
        price: "price_pro_year",
        userId,
      });
      await subscriptionEvent("customer.subscription.created").expect(200);
      const update = stripeAppliesUpdates();

      const res = await putBlocks(1, 0, page("PRO", "year")).expect(200);

      expect(update).toHaveBeenCalledWith("sub_1", {
        items: [{ price: "price_storage_year", quantity: 1 }],
        proration_behavior: "always_invoice",
        payment_behavior: "pending_if_incomplete",
      });
      expect([
        res.body.subscription.billingInterval,
        res.body.subscription.addonBlocks,
        res.body.imageStorage.limitBytes,
      ]).toEqual(["year", 1, 20 * GB]);
    });

    it("moves the add-on to the yearly price, keeping its blocks, when the plan switches to yearly", async () => {
      await completeCheckout();
      stripeSide.get("sub_1")!.storageBlocks = 3;
      await subscriptionEvent("customer.subscription.updated");
      const update = stripeAppliesUpdates();

      const res = await request(app.getHttpServer())
        .put("/v1/billing/interval")
        .set("Cookie", cookie)
        .set("x-csrf-token", csrfToken)
        .send({ interval: "year" })
        .expect(200);

      expect(update).toHaveBeenCalledWith("sub_1", {
        items: [
          { id: "si_sub_1_plan", price: "price_pro_year", quantity: 1 },
          { id: "si_sub_1_storage", price: "price_storage_year", quantity: 3 },
        ],
        proration_behavior: "always_invoice",
        payment_behavior: "pending_if_incomplete",
      });
      expect([
        res.body.subscription.billingInterval,
        res.body.subscription.addonBlocks,
        res.body.imageStorage.limitBytes,
      ]).toEqual(["year", 3, 40 * GB]);
    });

    it("changes nothing when the plan is already billed at the chosen interval", async () => {
      await completeCheckout();
      const update = stripeAppliesUpdates();

      await request(app.getHttpServer())
        .put("/v1/billing/interval")
        .set("Cookie", cookie)
        .set("x-csrf-token", csrfToken)
        .send({ interval: "month" })
        .expect(200);

      expect(update).not.toHaveBeenCalled();
    });

    it("is not offered on Free", async () => {
      const res = await putBlocks(1, 0).expect(409);
      expect(res.body.message).toBe("This needs a paid plan.");
    });
  });
});
