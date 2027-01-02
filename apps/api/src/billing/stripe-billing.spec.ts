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
import { EventEmitter2 } from "@nestjs/event-emitter";
import type { Job } from "bullmq";
import Stripe from "stripe";
import { Clock } from "../common/clock";
import type { OutgoingMessage } from "../mail/outbound-mail";
import { MaintenanceProcessor } from "../queue/processors/maintenance.processor";
import { OperatorAlerts } from "../observability/operator-alerts";
import { AbuseMonitor } from "../observability/abuse-monitor";
import { PrismaService } from "../prisma/prisma.service";
import {
  cleanDatabase,
  createAuthenticatedUser,
  createTestApp,
  withoutStripePrices,
} from "../test/helpers";
import { FirstVatSales } from "./first-vat-sales";
import { PlanLimitsService } from "./plan-limits.service";
import { STRIPE_CLIENT } from "./stripe-subscription";

const GB = 1024 ** 3;
const WEBHOOK_SECRET = "whsec_test_secret";
const STRIPE_ENV = {
  BILLING_ENABLED: "true",
  STRIPE_SECRET_KEY: "sk_test_loreum",
  STRIPE_PUBLISHABLE_KEY: "pk_test_loreum",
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
  /** The plan item as the change that waits for its payment makes it. */
  pendingItem?: { price: string; seats: number };
  /** What that change still costs, on the latest invoice. */
  amountRemaining?: number;
  latestInvoice?: string;
  /** The latest invoice, paid by a customer in this country. */
  paidFrom?: { country: string; at: string };
  /** When the latest invoice, which has been paid, was made. */
  invoicedAt?: string;
  /** The id of the latest invoice, still unpaid. */
  unpaidInvoice?: string;
  /** The note it was canceled with. */
  cancellationComment?: string;
}

/** A subscription as Stripe's API returns it, with the fields Loreum reads. */
function stripeSubscription(fake: FakeSubscription): Stripe.Subscription {
  const item = (id: string, price: string, quantity: number) => ({
    id,
    object: "subscription_item",
    price: { id: price, object: "price" },
    quantity,
    current_period_start: 0,
    current_period_end: PERIOD_END,
  });
  return {
    id: fake.id,
    object: "subscription",
    customer: fake.customer,
    status: fake.status,
    cancel_at_period_end: fake.cancelAtPeriodEnd ?? false,
    cancel_at: null,
    cancellation_details: { comment: fake.cancellationComment ?? null },
    metadata: fake.userId ? { userId: fake.userId } : {},
    pending_update: fake.pendingUpdate
      ? {
          expires_at: PERIOD_END,
          subscription_items: fake.pendingItem && [
            item(
              `si_${fake.id}_plan`,
              fake.pendingItem.price,
              fake.pendingItem.seats,
            ),
          ],
        }
      : null,
    latest_invoice: fake.paidFrom
      ? {
          id: `in_${fake.id}`,
          object: "invoice",
          status: "paid",
          created: 0,
          amount_paid: 800,
          customer_address: { country: fake.paidFrom.country },
          status_transitions: {
            paid_at: Date.parse(fake.paidFrom.at) / 1000,
          },
        }
      : fake.unpaidInvoice
        ? {
            id: fake.unpaidInvoice,
            object: "invoice",
            status: "open",
            created: 0,
            amount_remaining: fake.amountRemaining ?? 800,
          }
        : fake.invoicedAt
          ? {
              id: `in_${fake.invoicedAt}`,
              object: "invoice",
              status: "paid",
              created: Date.parse(fake.invoicedAt) / 1000,
            }
          : (fake.latestInvoice ?? null),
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
  /** Checkout sessions as Stripe holds them now, by id. */
  let checkouts: Map<string, Stripe.Checkout.Session>;
  let eventCounter = 0;

  beforeAll(async () => {
    Object.assign(process.env, STRIPE_ENV);
    ({ app, prisma, module } = await createTestApp({
      override: withoutStripePrices,
    }));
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
    stripeKeepsCheckouts();
    vi.spyOn(stripe.customers, "retrieve").mockImplementation((async (
      id: string,
    ) => ({
      id,
      object: "customer",
    })) as unknown as typeof stripe.customers.retrieve);
    vi.spyOn(stripe.subscriptions, "list").mockImplementation(((
      params: Stripe.SubscriptionListParams,
    ) => {
      const data = [...stripeSide.values()]
        .filter((fake) => fake.status !== "canceled")
        .filter((fake) => !params.customer || fake.customer === params.customer)
        .map(stripeSubscription);
      return Object.assign(
        Promise.resolve({ object: "list", data, has_more: false }),
        { autoPagingToArray: async () => data },
      );
    }) as unknown as typeof stripe.subscriptions.list);
    vi.spyOn(stripe.billingPortal.sessions, "create").mockResolvedValue({
      url: "https://billing.stripe.com/p/session/test_1",
    } as Stripe.Response<Stripe.BillingPortal.Session>);
    stripeQuotes({});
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

  /** One world more than Free allows. */
  async function ownTwoWorlds() {
    await prisma.project.createMany({
      data: ["First", "Second"].map((name) => ({
        name,
        slug: name.toLowerCase(),
        ownerId: userId,
      })),
    });
  }

  /** When the owner was told that they have too many worlds. */
  async function overLimitSince(): Promise<Date | null> {
    const row = await prisma.subscription.findUniqueOrThrow({
      where: { userId },
    });
    return row.overLimitSince;
  }

  function failsToReconcileOnce() {
    vi.spyOn(module.get(PlanLimitsService), "reconcile").mockRejectedValueOnce(
      new Error("the process stopped"),
    );
  }

  /** Checkout sessions cs_test_1, cs_test_2, and so on, as Stripe has them. */
  function stripeKeepsCheckouts() {
    checkouts = new Map();
    const sessions = stripe.checkout.sessions;
    vi.spyOn(sessions, "create").mockImplementation((async (
      params: Stripe.Checkout.SessionCreateParams,
    ) => {
      const id = `cs_test_${checkouts.size + 1}`;
      const embedded = params.ui_mode === "embedded_page";
      const session = {
        id,
        object: "checkout.session",
        status: "open",
        payment_status: "unpaid",
        customer: params.customer,
        client_reference_id: params.client_reference_id,
        metadata: params.metadata,
        expires_at: module.get(Clock).now().getTime() / 1000 + 24 * 60 * 60,
        subscription: null,
        url: embedded ? null : `https://checkout.stripe.com/c/pay/${id}`,
        client_secret: embedded ? `${id}_secret` : null,
      } as unknown as Stripe.Checkout.Session;
      checkouts.set(id, session);
      return session;
    }) as unknown as typeof sessions.create);
    vi.spyOn(sessions, "list").mockImplementation((async (
      params: Stripe.Checkout.SessionListParams,
    ) => ({
      object: "list",
      data: [...checkouts.values()].filter(
        ({ customer, status }) =>
          customer === params.customer && status === params.status,
      ),
      has_more: false,
    })) as unknown as typeof sessions.list);
    vi.spyOn(sessions, "expire").mockImplementation((async (id: string) => {
      checkouts.get(id)!.status = "expired";
    }) as unknown as typeof sessions.expire);
    vi.spyOn(sessions, "retrieve").mockImplementation((async (id: string) => {
      const session = checkouts.get(id);
      if (session) return session;
      throw new Stripe.errors.StripeInvalidRequestError({
        type: "invalid_request_error",
        code: "resource_missing",
        message: `No such checkout.session: '${id}'`,
      });
    }) as unknown as typeof sessions.retrieve);
  }

  /** Each checkout's status in Stripe. */
  function checkoutStatuses() {
    return Object.fromEntries(
      [...checkouts.values()].map(({ id, status }) => [id, status]),
    );
  }

  /** The customer pays `sessionId` for monthly Pro; no event is sent yet. */
  function payCheckout(sessionId: string, subscriptionId = "sub_1") {
    Object.assign(checkouts.get(sessionId)!, {
      status: "complete",
      payment_status: "paid",
      subscription: subscriptionId,
    });
    stripeSide.set(subscriptionId, {
      id: subscriptionId,
      customer: "cus_writer",
      status: "active",
      price: "price_pro_month",
      userId,
    });
  }

  /** Stripe's event for a checkout that payCheckout paid. */
  function checkoutEvent(sessionId: string) {
    return deliver({
      type: "checkout.session.completed",
      object: { ...checkouts.get(sessionId)!, mode: "subscription" },
    });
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
    await post("/checkout", { interval: "month" }).expect(201);
    stripeSide.set(subscriptionId, {
      id: subscriptionId,
      customer: "cus_writer",
      status: "active",
      price: "price_pro_month",
      userId,
    });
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

  function stripeCancels() {
    return vi.spyOn(stripe.subscriptions, "cancel").mockImplementation((async (
      id: string,
      params: Stripe.SubscriptionCancelParams,
    ) => {
      const fake = stripeSide.get(id)!;
      fake.status = "canceled";
      fake.cancellationComment =
        params.cancellation_details?.comment || undefined;
      return stripeSubscription(fake);
    }) as unknown as typeof stripe.subscriptions.cancel);
  }

  /** What Stripe's preview says a change costs: $10.00 unless given. */
  function stripeQuotes(invoice: Partial<Stripe.Invoice>) {
    return vi.spyOn(stripe.invoices, "createPreview").mockResolvedValue({
      total: 1000,
      amount_due: 1000,
      total_taxes: [],
      lines: { data: [] },
      ...invoice,
    } as unknown as Stripe.Response<Stripe.Invoice>);
  }

  /** The price the owner agrees to, as stripeQuotes gives it now. */
  function agreed() {
    return {
      prorationDate: Math.floor(module.get(Clock).now().getTime() / 1000),
      dueNow: 1000,
      credit: 0,
    };
  }

  /** Makes a change from a page that shows `shown`, at the agreed price. */
  function change(body: object, shown: object, price: object = agreed()) {
    return request(app.getHttpServer())
      .put("/v1/billing/change")
      .set("Cookie", cookie)
      .set("x-csrf-token", csrfToken)
      .send({ ...body, ...shown, ...price });
  }

  /** The update Stripe gets for a change that is charged at once. */
  function charged(items: object[]) {
    return {
      items,
      proration_behavior: "always_invoice",
      payment_behavior: "pending_if_incomplete",
      proration_date: expect.any(Number),
      expand: ["latest_invoice"],
    };
  }

  /** The update Stripe gets for one whose unused time becomes credit. */
  function credited(items: object[]) {
    return {
      items,
      proration_behavior: "always_invoice",
      proration_date: expect.any(Number),
      expand: ["latest_invoice"],
    };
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

  /** The plan a page shows, as its requests name it. */
  function page(
    currentPlan: "PRO" | "TEAM",
    currentInterval = "month",
    { seats = 1, blocks = 0 } = {},
  ) {
    return {
      currentPlan,
      currentInterval,
      currentSeats: seats,
      currentBlocks: blocks,
    };
  }

  /** Asks for `seats` from a page that shows `currentSeats`. */
  function putSeats(seats: number, currentSeats: number, shown = page("TEAM")) {
    return change({ change: "seats", seats }, { ...shown, currentSeats });
  }

  /** Asks for Team with `seats`. */
  function putTeam(seats: number, shown = page("PRO")) {
    return change({ change: "team", seats }, shown);
  }

  /** Asks for `blocks` from a page that shows `currentBlocks`. */
  function putBlocks(
    blocks: number,
    currentBlocks: number,
    shown = page("PRO"),
  ) {
    return change({ change: "storage", blocks }, { ...shown, currentBlocks });
  }

  function putInterval(interval: string, shown: object) {
    return change({ change: "interval", interval }, shown);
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

  /** The account's images take `bytes` of its storage. */
  async function imagesOf(bytes: number) {
    // A row holds less than 2 GB, so the total is spread over several.
    const sizes = Array.from({ length: Math.ceil(bytes / GB) }, (_, i) =>
      Math.min(GB, bytes - i * GB),
    );
    await prisma.image.createMany({
      data: sizes.map((byteSize, i) => ({
        accountOwnerId: userId,
        storageKey: `test/images-of-${userId}-${i}`,
        contentType: "image/png",
        byteSize,
        width: 1,
        height: 1,
      })),
    });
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
        sessionId: "cs_test_1",
        url: "https://checkout.stripe.com/c/pay/cs_test_1",
        clientSecret: null,
        publishableKey: "pk_test_loreum",
      });
      expect(stripe.customers.create).toHaveBeenCalledWith({
        email: "writer@example.test",
        name: "Writer",
        metadata: { userId },
      });
      expect(stripe.checkout.sessions.create).toHaveBeenCalledWith({
        mode: "subscription",
        customer: "cus_writer",
        client_reference_id: userId,
        line_items: [{ price: "price_pro_year", quantity: 1 }],
        automatic_tax: { enabled: true },
        billing_address_collection: "required",
        customer_update: { address: "auto", name: "auto" },
        allowed_payment_method_types: ["card", "link"],
        adaptive_pricing: { enabled: false },
        subscription_data: {
          metadata: { userId },
          billing_mode: { type: "flexible" },
        },
        success_url:
          "http://localhost:3020/checkout?session_id={CHECKOUT_SESSION_ID}",
        cancel_url: "http://localhost:3020/checkout?plan=pro&interval=year",
        metadata: { loreumPurchase: expect.stringMatching(/^[0-9a-f]{64}$/) },
      });
    });

    it("gives the web app a payment form of its own, on the same terms", async () => {
      await post("/checkout", { interval: "year" }).expect(201);
      const res = await post("/checkout", {
        interval: "year",
        embedded: true,
        replace: true,
      }).expect(201);

      expect(res.body).toEqual({
        sessionId: "cs_test_2",
        url: null,
        clientSecret: "cs_test_2_secret",
        publishableKey: "pk_test_loreum",
      });
      const [hosted, embedded] = vi
        .mocked(stripe.checkout.sessions.create)
        .mock.calls.map(([params]) => params!);
      const { success_url, cancel_url, metadata, ...terms } = hosted!;
      expect([success_url, cancel_url, metadata]).not.toContain(undefined);
      expect(embedded).toEqual({
        ...terms,
        ui_mode: "embedded_page",
        redirect_on_completion: "if_required",
        return_url:
          "http://localhost:3020/checkout?session_id={CHECKOUT_SESSION_ID}",
        metadata: { loreumPurchase: expect.stringMatching(/^[0-9a-f]{64}$/) },
      });
    });

    it("opens Stripe's page on a server without a publishable key", async () => {
      delete process.env.STRIPE_PUBLISHABLE_KEY;

      const res = await post("/checkout", {
        interval: "month",
        embedded: true,
      }).expect(201);

      expect(res.body).toEqual({
        sessionId: "cs_test_1",
        url: "https://checkout.stripe.com/c/pay/cs_test_1",
        clientSecret: null,
        publishableKey: null,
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
            "http://localhost:3020/checkout?session_id={CHECKOUT_SESSION_ID}&return_to=%2Fprojects%2Fnew%3Ftemplate%3D5e-campaign",
          cancel_url:
            "http://localhost:3020/checkout?plan=pro&interval=month&return_to=%2Fprojects%2Fnew%3Ftemplate%3D5e-campaign",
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

    it("hands out the open checkout again for the same purchase", async () => {
      const purchase = {
        interval: "month",
        plan: "TEAM",
        seats: 3,
        returnTo: "/projects/saltmere/members",
        embedded: true,
      };
      const first = await post("/checkout", purchase).expect(201);

      const again = await post("/checkout", purchase).expect(201);

      expect(again.body).toEqual(first.body);
      expect(checkoutStatuses()).toEqual({ cs_test_1: "open" });
    });

    describe("when Stripe's list leaves out the open checkout's address", () => {
      beforeEach(async () => {
        await post("/checkout", { interval: "month", embedded: true }).expect(
          201,
        );
        vi.mocked(stripe.checkout.sessions.list).mockImplementation(
          (async () => ({
            object: "list",
            data: [...checkouts.values()]
              .filter(({ status }) => status === "open")
              .map((session) => ({ ...session, client_secret: undefined })),
          })) as unknown as typeof stripe.checkout.sessions.list,
        );
      });

      it("reads the checkout by itself and hands it out again", async () => {
        const again = await post("/checkout", {
          interval: "month",
          embedded: true,
        }).expect(201);

        expect(again.body).toMatchObject({
          sessionId: "cs_test_1",
          clientSecret: "cs_test_1_secret",
        });
        expect(checkoutStatuses()).toEqual({ cs_test_1: "open" });
      });

      it("expires it and opens another when it has no address at all", async () => {
        checkouts.get("cs_test_1")!.client_secret = null;

        const again = await post("/checkout", {
          interval: "month",
          embedded: true,
        }).expect(201);

        expect(again.body).toMatchObject({
          sessionId: "cs_test_2",
          clientSecret: "cs_test_2_secret",
        });
        expect(checkoutStatuses()).toEqual({
          cs_test_1: "expired",
          cs_test_2: "open",
        });
      });
    });

    it("gives two clicks at once the same checkout", async () => {
      const answers = await Promise.all(
        [1, 2].map(() =>
          post("/checkout", { interval: "month", embedded: true }).expect(201),
        ),
      );

      expect(answers.map(({ body }) => body.sessionId)).toEqual([
        "cs_test_1",
        "cs_test_1",
      ]);
      expect(checkoutStatuses()).toEqual({ cs_test_1: "open" });
    });

    it.each([
      ["the billing period", { interval: "year" }],
      ["the plan", { plan: "PRO", seats: undefined }],
      ["the number of seats", { seats: 4 }],
      ["the page to return to", { returnTo: "/account" }],
    ])(
      "expires the open checkout before it opens one with a change to %s",
      async (_what, changed) => {
        const purchase = { interval: "month", plan: "TEAM", seats: 3 };
        await post("/checkout", purchase).expect(201);

        const res = await post("/checkout", { ...purchase, ...changed });

        expect(res.body.sessionId).toBe("cs_test_2");
        expect(checkoutStatuses()).toEqual({
          cs_test_1: "expired",
          cs_test_2: "open",
        });
        const [expired] = vi.mocked(stripe.checkout.sessions.expire).mock
          .invocationCallOrder;
        const [, created] = vi.mocked(stripe.checkout.sessions.create).mock
          .invocationCallOrder;
        expect(expired).toBeLessThan(created!);
      },
    );

    it("replaces a checkout that expires within the hour", async () => {
      await post("/checkout", { interval: "month" }).expect(201);
      checkouts.get("cs_test_1")!.expires_at =
        module.get(Clock).now().getTime() / 1000 + 59 * 60;

      await post("/checkout", { interval: "month" }).expect(201);

      expect(checkoutStatuses()).toEqual({
        cs_test_1: "expired",
        cs_test_2: "open",
      });
    });

    it("keeps someone's checkout on Stripe's page until they choose to pay in the web app", async () => {
      await post("/checkout", { interval: "month" }).expect(201);

      const again = await post("/checkout", {
        interval: "month",
        embedded: true,
      }).expect(201);
      expect(again.body).toMatchObject({
        sessionId: "cs_test_1",
        url: "https://checkout.stripe.com/c/pay/cs_test_1",
        clientSecret: null,
      });

      const here = await post("/checkout", {
        interval: "month",
        embedded: true,
        replace: true,
      }).expect(201);
      expect(here.body.clientSecret).toBe("cs_test_2_secret");
      expect(checkoutStatuses()).toEqual({
        cs_test_1: "expired",
        cs_test_2: "open",
      });
    });

    it("opens the new checkout when an earlier one was completed before it could be expired", async () => {
      await post("/checkout", { interval: "year" }).expect(201);
      vi.mocked(stripe.checkout.sessions.expire).mockRejectedValue(
        new Stripe.errors.StripeInvalidRequestError({
          type: "invalid_request_error",
          message:
            "Only Checkout Sessions with a status in [open] can be expired.",
        }),
      );

      const res = await post("/checkout", { interval: "month" }).expect(201);

      expect(res.body.url).toBe("https://checkout.stripe.com/c/pay/cs_test_2");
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

    it.each(["active", "trialing", "past_due"] as const)(
      "refuses an account whose %s subscription has a price the settings don't name, and tells the operators",
      async (status) => {
        await post("/checkout", { interval: "month" }).expect(201);
        payCheckout("cs_test_1");
        Object.assign(stripeSide.get("sub_1")!, {
          status,
          price: "price_pro_2025",
        });
        const alerts = operatorAlerts();

        const res = await post("/checkout", { interval: "month" }).expect(409);

        expect(res.body.message).toBe(
          "You already pay for a plan that we can't recognize yet. Please don't pay again. We're looking into it, and you can write to support@loreum.app.",
        );
        expect(alerts().map(([key]) => key)).toEqual([
          "subscription with an unknown price sub_1",
        ]);
        expect(stripe.checkout.sessions.create).toHaveBeenCalledTimes(1);
      },
    );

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

  describe("coming back from a checkout", () => {
    const confirm = (sessionId = "cs_test_1") =>
      post("/checkout/confirm", { sessionId });

    beforeEach(async () => {
      await post("/checkout", { interval: "month", embedded: true }).expect(
        201,
      );
    });

    it("gives the account its plan before Stripe's event arrives, and the event changes nothing", async () => {
      payCheckout("cs_test_1");

      const res = await confirm().expect(200);

      expect(res.body).toEqual({ status: "active", plan: "PRO", seats: 1 });
      const saved = await prisma.subscription.findUniqueOrThrow({
        where: { userId },
      });
      expect(saved).toMatchObject({
        plan: "PRO",
        status: "ACTIVE",
        externalSubscriptionId: "sub_1",
      });

      const cancel = stripeCancels();
      await checkoutEvent("cs_test_1").expect(200);
      expect(cancel).not.toHaveBeenCalled();
      expect(
        await prisma.subscription.findUniqueOrThrow({ where: { userId } }),
      ).toEqual({
        ...saved,
        stripeCheckedAt: expect.any(Date),
        updatedAt: expect.any(Date),
      });
    });

    it("doesn't read the subscription again when Stripe's event was first", async () => {
      payCheckout("cs_test_1");
      await checkoutEvent("cs_test_1").expect(200);
      vi.mocked(stripe.subscriptions.retrieve).mockClear();

      const res = await confirm().expect(200);

      expect(res.body).toEqual({ status: "active", plan: "PRO", seats: 1 });
      expect(stripe.subscriptions.retrieve).not.toHaveBeenCalled();
    });

    it("keeps one plan, without a refund, when the customer and Stripe's event come at once", async () => {
      payCheckout("cs_test_1");
      const cancel = stripeCancels();
      const refund = vi.spyOn(stripe.refunds, "create");

      const [event, ...answers] = await Promise.all([
        checkoutEvent("cs_test_1"),
        confirm(),
        confirm(),
      ]);

      expect(event.status).toBe(200);
      expect(answers.map(({ body }) => body)).toEqual([
        { status: "active", plan: "PRO", seats: 1 },
        { status: "active", plan: "PRO", seats: 1 },
      ]);
      expect(await prisma.subscription.count()).toBe(1);
      expect(cancel).not.toHaveBeenCalled();
      expect(refund).not.toHaveBeenCalled();
    });

    it.each(["open", "expired"] as const)(
      "says that an %s checkout wasn't paid, and leaves the account on Free",
      async (status) => {
        checkouts.get("cs_test_1")!.status = status;

        const res = await confirm().expect(200);

        expect(res.body).toEqual({ status, plan: "FREE", seats: 1 });
        expect((await billingSummary()).subscription).toBeNull();
      },
    );

    it("says that a plan paid at a price the settings don't name is still on its way, and tells the operators", async () => {
      payCheckout("cs_test_1");
      stripeSide.get("sub_1")!.price = "price_pro_2025";
      const alerts = operatorAlerts();

      const res = await confirm().expect(200);

      expect(res.body).toEqual({ status: "pending", plan: "FREE", seats: 1 });
      expect(alerts().map(([key]) => key)).toEqual([
        "subscription with an unknown price sub_1",
      ]);
    });

    it("says that a plan bought earlier has ended", async () => {
      payCheckout("cs_test_1");
      stripeSide.get("sub_1")!.status = "canceled";

      const res = await confirm().expect(200);

      expect(res.body).toEqual({ status: "ended", plan: "FREE", seats: 1 });
    });

    it.each(["the customer comes back", "Stripe's event arrives"])(
      "says that a second payment was refunded when %s first, and keeps the first plan",
      async (first) => {
        payCheckout("cs_test_1");
        await checkoutEvent("cs_test_1").expect(200);
        checkouts.set("cs_test_2", {
          ...checkouts.get("cs_test_1")!,
          id: "cs_test_2",
        });
        payCheckout("cs_test_2", "sub_2");
        stripeSide.get("sub_2")!.latestInvoice = "in_second";
        vi.spyOn(stripe.invoicePayments, "list").mockResolvedValue({
          data: [
            { payment: { type: "payment_intent", payment_intent: "pi_2" } },
          ],
        } as unknown as Stripe.Response<Stripe.ApiList<Stripe.InvoicePayment>>);
        const refund = vi
          .spyOn(stripe.refunds, "create")
          .mockResolvedValue({} as Stripe.Response<Stripe.Refund>);
        stripeCancels();
        if (first === "Stripe's event arrives")
          await checkoutEvent("cs_test_2").expect(200);

        const res = await confirm("cs_test_2").expect(200);

        expect(res.body).toEqual({ status: "refunded", plan: "PRO", seats: 1 });
        expect(refund).toHaveBeenCalledTimes(1);
        expect((await confirm("cs_test_1").expect(200)).body.status).toBe(
          "active",
        );
      },
    );

    it("says that an earlier plan has ended to an account that has another one now", async () => {
      payCheckout("cs_test_1");
      await checkoutEvent("cs_test_1").expect(200);
      stripeSide.get("sub_1")!.status = "canceled";
      await subscriptionEvent("customer.subscription.deleted").expect(200);
      await completeCheckout("sub_2");

      const res = await confirm("cs_test_1").expect(200);

      expect(res.body).toEqual({ status: "ended", plan: "PRO", seats: 1 });
    });

    it("refuses another account's checkout as if there were none, and saves nothing", async () => {
      payCheckout("cs_test_1");
      const other = await createAuthenticatedUser(prisma, module, {
        email: "reader@example.test",
        name: "Reader",
      });

      for (const sessionId of ["cs_test_1", "cs_test_none"]) {
        const res = await request(app.getHttpServer())
          .post("/v1/billing/checkout/confirm")
          .set("Cookie", other.cookie)
          .set("x-csrf-token", other.csrfToken)
          .send({ sessionId })
          .expect(404);
        expect(res.body.message).toBe("We couldn't find this checkout.");
      }

      expect(
        await prisma.subscription.findMany({ select: { plan: true } }),
      ).toEqual([{ plan: "FREE" }]);
    });

    it("refuses anything but a session's id without asking Stripe", async () => {
      for (const sessionId of ["sub_1", "cs_test_1/line_items", ""]) {
        await confirm(sessionId).expect(400);
      }
      expect(stripe.checkout.sessions.retrieve).not.toHaveBeenCalled();
    });

    it("refuses a visitor who isn't signed in", async () => {
      await request(app.getHttpServer())
        .post("/v1/billing/checkout/confirm")
        .send({ sessionId: "cs_test_1" })
        .expect((res) => expect([401, 403]).toContain(res.status));
    });

    it("shows the plan beside the signed-in account's name", async () => {
      const me = () =>
        request(app.getHttpServer())
          .get("/v1/auth/me")
          .set("Cookie", cookie)
          .expect(200);
      expect((await me()).body.plan).toBe("FREE");

      payCheckout("cs_test_1");
      await confirm().expect(200);

      expect((await me()).body.plan).toBe("PRO");
    });
  });

  it.each([
    ["checkout", () => post("/checkout", { interval: "month" })],
    ["the portal", () => post("/portal")],
    ["a payment", () => post("/payment")],
    ["storage", () => putBlocks(1, 0)],
    ["seats", () => putSeats(3, 2)],
    ["a move to Team", () => putTeam(2)],
    ["the billing period", () => putInterval("year", page("PRO"))],
    [
      "the price of a change",
      () => post("/change/preview", { change: "pro", ...page("TEAM") }),
    ],
  ])(
    "refuses an account that keeps asking Stripe for %s",
    async (_name, ask) => {
      await completeCheckout();
      stripeAppliesUpdates();

      const throttleSetting = process.env.THROTTLE_DISABLED;
      process.env.THROTTLE_DISABLED = "false";
      try {
        // Fewer than the default limit allows one client in a second.
        let last = 0;
        for (let i = 0; i < 8; i += 1) last = (await ask()).status;

        expect(last).toBe(429);
      } finally {
        process.env.THROTTLE_DISABLED = throttleSetting;
      }
    },
  );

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
          seats: 1,
          addonBlocks: 0,
          changePayBy: null,
          pendingChange: null,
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

    it("gives the owner the notice about their worlds on the next delivery when the first failed after the plan's end was saved", async () => {
      await completeCheckout();
      await ownTwoWorlds();
      stripeSide.get("sub_1")!.status = "canceled";
      const ended = () =>
        subscriptionEvent("customer.subscription.deleted", "sub_1", "evt_end");
      failsToReconcileOnce();

      await ended().expect(500);
      expect((await billingSummary()).plan).toBe("FREE");
      expect(await overLimitSince()).toBeNull();
      await ended().expect(200);

      expect(await overLimitSince()).toEqual(expect.any(Date));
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
          seats: 1,
          addonBlocks: 0,
          changePayBy: null,
          pendingChange: null,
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
          cancellation_details: {
            comment: "Refunded by Loreum as a second subscription",
          },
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

      expect(update).toHaveBeenCalledExactlyOnceWith(
        "sub_1",
        charged([
          { id: "si_sub_1_plan", price: "price_team_month", quantity: 2 },
        ]),
      );
      expect([res.body.plan, res.body.teamSeats]).toEqual([
        "TEAM",
        { used: 1, total: 2 },
      ]);
    });

    it("changes nothing when an account already on Team asks to move to it", async () => {
      await onTeam(2);
      const update = stripeAppliesUpdates();

      const res = await putTeam(5, page("TEAM", "month", { seats: 2 })).expect(
        409,
      );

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

      expect(update).toHaveBeenCalledExactlyOnceWith(
        "sub_1",
        charged([{ id: "si_sub_1_plan", quantity: 3 }]),
      );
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

      const { currentSeats, ...shown } = page("TEAM");
      expect(currentSeats).toBe(1);
      await change({ change: "seats", seats: 3 }, shown).expect(400);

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
      expect(update).toHaveBeenCalledExactlyOnceWith(
        "sub_1",
        credited([{ id: "si_sub_1_plan", quantity: 3 }]),
      );

      const refused = await putSeats(2, 3).expect(409);
      expect(refused.body.message).toBe(
        "3 seats are in use, counting yours. Remove someone on a world's Members page first.",
      );
      expect(update).toHaveBeenCalledTimes(1);
    });

    it("keeps a seat whose storage the account's images need, and says how much to free", async () => {
      await onTeam(3);
      await imagesOf(52.5 * GB);
      const update = stripeAppliesUpdates();

      const refused = await putSeats(2, 3).expect(409);

      expect(refused.body.message).toBe(
        "Free up 2.5 GB of image storage first. Images you remove keep counting while your history can restore them.",
      );
      expect(update).not.toHaveBeenCalled();
      expect((await billingSummary()).teamSeats.total).toBe(3);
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

      const res = await putInterval(
        "year",
        page("TEAM", "month", { seats: 3 }),
      ).expect(200);

      expect(update).toHaveBeenCalledExactlyOnceWith(
        "sub_1",
        charged([
          { id: "si_sub_1_plan", price: "price_team_year", quantity: 3 },
        ]),
      );
      expect([
        res.body.teamSeats.total,
        res.body.subscription.billingInterval,
      ]).toEqual([3, "year"]);
    });

    it("sells storage blocks on Team", async () => {
      await onTeam(2);
      stripeAppliesUpdates();

      const res = await putBlocks(
        1,
        0,
        page("TEAM", "month", { seats: 2 }),
      ).expect(200);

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
      const interval = await putInterval("year", page("TEAM")).expect(409);

      expect(
        [seats, storage, team, interval].map((res) => res.body.error),
      ).toEqual([
        "plan_changed",
        "plan_changed",
        "plan_changed",
        "plan_changed",
      ]);
      expect(update).not.toHaveBeenCalled();
    });

    it.each([
      { change: "seats", seats: 2 },
      { change: "storage", blocks: 1 },
      { change: "team", seats: 2 },
      { change: "pro" },
      { change: "interval", interval: "year" },
    ])("takes the change %o only with the plan shown", async (body) => {
      await completeCheckout();
      const update = stripeAppliesUpdates();

      await change(body, {}).expect(400);

      expect(update).not.toHaveBeenCalled();
    });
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

      const { currentBlocks, ...shown } = page("PRO");
      expect(currentBlocks).toBe(0);
      await change({ change: "storage", blocks: 1 }, shown).expect(400);

      expect(update).not.toHaveBeenCalled();
    });

    it("adds storage blocks, invoiced at once and granted once paid", async () => {
      await completeCheckout();
      const update = stripeAppliesUpdates();

      const res = await putBlocks(2, 0).expect(200);

      expect(update).toHaveBeenCalledWith(
        "sub_1",
        charged([{ price: "price_storage", quantity: 2 }]),
      );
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

      expect(update).toHaveBeenCalledWith(
        "sub_1",
        credited([{ id: "si_sub_1_storage", deleted: true }]),
      );
      expect(res.body.imageStorage.limitBytes).toBe(10 * GB);
    });

    it("keeps the blocks the account's images need, and says how much to free", async () => {
      await hasBlocks(3);
      await imagesOf(30 * GB + 1);
      const update = stripeAppliesUpdates();

      const refused = await putBlocks(1, 3).expect(409);
      expect(refused.body.message).toBe(
        "Free up 10.1 GB of image storage first. Images you remove keep counting while your history can restore them.",
      );
      await putBlocks(2, 3).expect(409);
      expect(update).not.toHaveBeenCalled();
      expect((await billingSummary()).subscription.addonBlocks).toBe(3);
    });

    it("removes blocks down to exactly the storage in use", async () => {
      await hasBlocks(3);
      await imagesOf(30 * GB);
      stripeAppliesUpdates();

      const res = await putBlocks(2, 3).expect(200);

      expect(res.body.imageStorage).toEqual({
        usedBytes: 30 * GB,
        limitBytes: 30 * GB,
        source: "plan",
      });
    });

    it("removes blocks from an account whose storage limit an admin raised past them", async () => {
      await hasBlocks(3);
      await imagesOf(30 * GB);
      await prisma.user.update({
        where: { id: userId },
        data: { imageStorageOverrideBytes: BigInt(50 * GB) },
      });
      stripeAppliesUpdates();

      const res = await putBlocks(0, 3).expect(200);

      expect(res.body.subscription.addonBlocks).toBe(0);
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

      expect(res.body).toEqual({
        statusCode: 402,
        error: "payment_unfinished",
        message:
          "Your plan changes once the payment goes through. Finish it on your account page.",
      });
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

      expect(update).toHaveBeenCalledWith(
        "sub_1",
        charged([{ price: "price_storage_year", quantity: 1 }]),
      );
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

      const res = await putInterval(
        "year",
        page("PRO", "month", { blocks: 3 }),
      ).expect(200);

      expect(update).toHaveBeenCalledWith(
        "sub_1",
        charged([
          { id: "si_sub_1_plan", price: "price_pro_year", quantity: 1 },
          { id: "si_sub_1_storage", price: "price_storage_year", quantity: 3 },
        ]),
      );
      expect([
        res.body.subscription.billingInterval,
        res.body.subscription.addonBlocks,
        res.body.imageStorage.limitBytes,
      ]).toEqual(["year", 3, 40 * GB]);
    });

    it("changes nothing when the plan is already billed at the chosen interval", async () => {
      await completeCheckout();
      const update = stripeAppliesUpdates();

      await putInterval("month", page("PRO", "year")).expect(200);

      expect(update).not.toHaveBeenCalled();
    });

    it("is not offered on Free", async () => {
      const res = await putBlocks(1, 0).expect(409);
      expect(res.body.message).toBe("This needs a paid plan.");
    });
  });

  /** Everything raised to the operators during the test, as [key, message]. */
  function operatorAlerts() {
    const raise = vi
      .spyOn(module.get(OperatorAlerts), "raise")
      .mockImplementation(() => {});
    return () => raise.mock.calls.map(([key, message]) => [key, message]);
  }

  function setClock(iso: string) {
    vi.spyOn(module.get(Clock), "now").mockReturnValue(new Date(iso));
  }

  describe("a plan change that waits for its payment", () => {
    /** The bank asks the owner to confirm the payment for a third seat. */
    async function seatWaits() {
      setClock("2027-01-14T12:00:00.000Z");
      await onTeam(2);
      vi.spyOn(stripe.subscriptions, "update").mockImplementation((async () => {
        const fake = stripeSide.get("sub_1")!;
        fake.pendingUpdate = true;
        fake.pendingItem = { price: "price_team_month", seats: 3 };
        fake.unpaidInvoice = "in_seat";
        fake.amountRemaining = 1_260;
        return stripeSubscription(fake);
      }) as unknown as typeof stripe.subscriptions.update);
      await putSeats(3, 2).expect(402);
    }

    /** What Stripe returns when the latest invoice is asked for as well. */
    function latestInvoice(invoice: Partial<Stripe.Invoice>) {
      vi.mocked(stripe.subscriptions.retrieve).mockImplementationOnce((async (
        id: string,
      ) => ({
        ...stripeSubscription(stripeSide.get(id)!),
        latest_invoice: { object: "invoice", ...invoice },
      })) as unknown as typeof stripe.subscriptions.retrieve);
    }

    it("shows on the account until when it can be paid, and opens Stripe's page for it", async () => {
      await seatWaits();

      const summary = await billingSummary();
      expect([
        summary.teamSeats.total,
        summary.subscription.changePayBy,
        summary.subscription.pendingChange,
      ]).toEqual([
        2,
        "2027-01-15T00:00:00.000Z",
        {
          plan: "TEAM",
          billingInterval: "month",
          seats: 3,
          addonBlocks: 0,
          amountDue: 1_260,
        },
      ]);
      latestInvoice({
        status: "open",
        hosted_invoice_url: "https://invoice.stripe.com/i/test_seat",
      });
      const res = await post("/payment").expect(201);
      expect(res.body).toEqual({
        url: "https://invoice.stripe.com/i/test_seat",
      });
      expect(stripe.subscriptions.retrieve).toHaveBeenLastCalledWith("sub_1", {
        expand: ["latest_invoice"],
      });
    });

    it("applies once Stripe reports the payment", async () => {
      await seatWaits();
      Object.assign(stripeSide.get("sub_1")!, {
        seats: 3,
        pendingUpdate: false,
      });

      await subscriptionEvent(
        "customer.subscription.pending_update_applied",
      ).expect(200);

      const summary = await billingSummary();
      expect([
        summary.teamSeats.total,
        summary.subscription.changePayBy,
      ]).toEqual([3, null]);
    });

    it("is forgotten when it expires unpaid, and the plan stays as it was", async () => {
      await seatWaits();
      stripeSide.get("sub_1")!.pendingUpdate = false;

      await subscriptionEvent(
        "customer.subscription.pending_update_expired",
      ).expect(200);

      const summary = await billingSummary();
      expect([
        summary.teamSeats.total,
        summary.subscription.changePayBy,
      ]).toEqual([2, null]);
    });

    it("has nothing left to pay once it was paid, and the account takes the change", async () => {
      await seatWaits();
      Object.assign(stripeSide.get("sub_1")!, {
        seats: 3,
        pendingUpdate: false,
      });
      latestInvoice({ status: "paid" });

      const res = await post("/payment").expect(409);

      expect(res.body).toMatchObject({
        error: "plan_changed",
        message: "There's nothing left to pay.",
      });
      expect((await billingSummary()).teamSeats.total).toBe(3);
    });
  });

  describe("a plan whose renewal failed", () => {
    beforeEach(async () => {
      await onTeam(2);
      stripeSide.get("sub_1")!.status = "past_due";
      await subscriptionEvent("customer.subscription.updated").expect(200);
    });

    it("can't be made active again by paying for a small change", async () => {
      const update = stripeAppliesUpdates();

      const seats = await putSeats(3, 2).expect(409);
      const shown = page("TEAM", "month", { seats: 2 });
      await putBlocks(1, 0, shown).expect(409);
      await putInterval("year", shown).expect(409);

      expect(seats.body.message).toBe(
        "Your last payment didn't go through. Pay it before you change your plan.",
      );
      expect(update).not.toHaveBeenCalled();
    });

    it("opens the billing portal when its invoice can't be paid on Stripe's page", async () => {
      const res = await post("/payment").expect(201);

      expect(res.body.url).toBe("https://billing.stripe.com/p/session/test_1");
    });
  });

  it("isn't charged for a new billing period when the plan is set to end", async () => {
    await completeCheckout();
    stripeSide.get("sub_1")!.cancelAtPeriodEnd = true;
    const update = stripeAppliesUpdates();

    const res = await putInterval("year", page("PRO")).expect(409);

    expect(res.body.message).toBe(
      "Your plan is set to end. Renew it under Manage billing first.",
    );
    expect(update).not.toHaveBeenCalled();
  });

  it("saves that the plan ended when a change finds it ended in Stripe", async () => {
    await completeCheckout();
    stripeSide.get("sub_1")!.status = "canceled";

    await putBlocks(1, 0).expect(409);

    expect((await billingSummary()).plan).toBe("FREE");
  });

  describe("a checkout", () => {
    it("is refused when the account already paid and the event hasn't arrived, and grants the plan", async () => {
      await post("/checkout", { interval: "month" }).expect(201);
      stripeSide.set("sub_1", {
        id: "sub_1",
        customer: "cus_writer",
        status: "active",
        price: "price_pro_month",
        userId,
      });

      await post("/checkout", { interval: "month" }).expect(409);

      expect(stripe.checkout.sessions.create).toHaveBeenCalledTimes(1);
      expect((await billingSummary()).plan).toBe("PRO");
    });

    it("makes a new customer when the old one was deleted in Stripe", async () => {
      await post("/checkout", { interval: "month" }).expect(201);
      vi.mocked(stripe.customers.retrieve).mockResolvedValue({
        id: "cus_writer",
        object: "customer",
        deleted: true,
      } as unknown as Stripe.Response<Stripe.DeletedCustomer>);
      vi.mocked(stripe.customers.create).mockResolvedValue({
        id: "cus_second",
      } as Stripe.Response<Stripe.Customer>);

      await post("/checkout", { interval: "month" }).expect(201);

      expect(stripe.checkout.sessions.create).toHaveBeenLastCalledWith(
        expect.objectContaining({ customer: "cus_second" }),
      );
    });
  });

  describe("operator alerts", () => {
    /** A dispute of the payment of a subscription's invoice, or of no invoice. */
    function dispute(paid: "sub_1" | "sub_old" | null = "sub_1") {
      vi.spyOn(stripe.invoicePayments, "list").mockResolvedValue({
        data: paid
          ? [
              {
                invoice: {
                  id: "in_1",
                  parent: { subscription_details: { subscription: paid } },
                },
              },
            ]
          : [],
      } as unknown as Stripe.Response<Stripe.ApiList<Stripe.InvoicePayment>>);
      return {
        id: "evt_dispute",
        type: "charge.dispute.created",
        object: {
          id: "dp_1",
          object: "dispute",
          amount: 800,
          currency: "usd",
          reason: "fraudulent",
          payment_intent: "pi_1",
          evidence_details: { due_by: PERIOD_END },
        },
      };
    }

    it("ends a plan whose payment is disputed without credit, and reports it once", async () => {
      await completeCheckout();
      const alerts = operatorAlerts();
      const cancel = stripeCancels();

      await deliver(dispute()).expect(200);
      await deliver(dispute()).expect(200);

      expect(cancel).toHaveBeenCalledExactlyOnceWith("sub_1", {
        prorate: false,
      });
      expect(alerts()).toEqual([
        [
          "payment dispute dp_1",
          "A customer disputed a payment of $8.00. Reason: fraudulent. Answer it in Stripe by 2027-01-15. Loreum ended subscription sub_1.",
        ],
      ]);
      expect((await billingSummary()).plan).toBe("FREE");
    });

    it("gives the owner the usual notice about their worlds when a dispute ends the plan", async () => {
      await completeCheckout();
      await ownTwoWorlds();
      operatorAlerts();
      stripeCancels();

      await deliver(dispute()).expect(200);

      const row = await prisma.subscription.findUniqueOrThrow({
        where: { userId },
      });
      const readOnly = await prisma.project.count({
        where: { ownerId: userId, readOnlySince: { not: null } },
      });
      expect([row.overLimitSince, readOnly]).toEqual([expect.any(Date), 0]);
    });

    it("gives that notice on the next delivery when the first failed after the plan's end was saved, and reports the dispute once", async () => {
      await completeCheckout();
      await ownTwoWorlds();
      const alerts = operatorAlerts();
      const cancel = stripeCancels();
      failsToReconcileOnce();

      await deliver(dispute()).expect(500);
      expect(await overLimitSince()).toBeNull();
      await deliver(dispute()).expect(200);

      expect(await overLimitSince()).toEqual(expect.any(Date));
      expect(alerts()).toHaveLength(1);
      expect(cancel).toHaveBeenCalledTimes(1);
    });

    it("ends the plan on Stripe's next delivery when the first failed, after saying so", async () => {
      await completeCheckout();
      const alerts = operatorAlerts();
      stripeCancels().mockRejectedValueOnce(
        new Stripe.errors.StripeConnectionError({} as never),
      );

      await deliver(dispute()).expect(502);
      await deliver(dispute()).expect(200);

      expect(
        alerts().map(([, message]) => message!.split(" by 2027-01-15. ")[1]),
      ).toEqual([
        "Loreum couldn't end the plan yet. Check in Stripe that its subscription is canceled.",
        "Loreum ended subscription sub_1.",
      ]);
      expect((await billingSummary()).plan).toBe("FREE");
    });

    it("only reports a dispute of a subscription that had already ended", async () => {
      await completeCheckout();
      stripeSide.get("sub_1")!.status = "canceled";
      const alerts = operatorAlerts();
      const cancel = stripeCancels();

      await deliver(dispute()).expect(200);

      expect(cancel).not.toHaveBeenCalled();
      expect(alerts()[0]![1]).toContain(
        "Subscription sub_1 had already ended.",
      );
    });

    it("keeps the plan when the disputed payment was for an earlier subscription", async () => {
      await completeCheckout();
      stripeSide.set("sub_old", {
        id: "sub_old",
        customer: "cus_writer",
        status: "canceled",
        price: "price_pro_month",
        userId,
      });
      operatorAlerts();
      const cancel = stripeCancels();

      await deliver(dispute("sub_old")).expect(200);

      expect(cancel).not.toHaveBeenCalled();
      expect((await billingSummary()).plan).toBe("PRO");
    });

    it("keeps the plan when the disputed payment wasn't for a subscription", async () => {
      await completeCheckout();
      const alerts = operatorAlerts();
      const cancel = stripeCancels();

      await deliver(dispute(null)).expect(200);

      expect(cancel).not.toHaveBeenCalled();
      expect(alerts()).toHaveLength(1);
      expect((await billingSummary()).plan).toBe("PRO");
    });

    it("reports an invoice Stripe can't finish, without the customer's details", async () => {
      await completeCheckout();
      const alerts = operatorAlerts();

      await deliver({
        type: "invoice.finalization_failed",
        object: {
          id: "in_9",
          object: "invoice",
          parent: { subscription_details: { subscription: "sub_1" } },
          last_finalization_error: {
            code: "customer_tax_location_invalid",
            message: "12 Harbour Lane can't be found",
          },
        },
      }).expect(200);

      expect(alerts()).toEqual([
        [
          "invoice Stripe can't finish in_9",
          "Stripe couldn't finish invoice in_9 (reason: customer_tax_location_invalid), so the customer isn't charged and the plan goes on unpaid. Open the invoice in Stripe, fix the cause, and finalize it.",
        ],
      ]);
      expect((await billingSummary()).plan).toBe("PRO");
    });

    it("reports once a day that deliveries with a wrong signature keep coming", async () => {
      const alerts = operatorAlerts();
      const junk = () =>
        deliver(
          { type: "invoice.paid", object: { id: "in_1", object: "invoice" } },
          "whsec_of_another_endpoint",
        ).expect(400);

      for (let i = 0; i < 4; i++) await junk();
      expect(alerts()).toEqual([]);
      for (let i = 0; i < 20; i++) await junk();

      expect(alerts()).toHaveLength(1);
      expect(alerts()[0]![0]).toMatch(
        /^refused Stripe events \d{4}-\d\d-\d\d$/,
      );
    });

    it("reports nothing about a few wrong signatures between good deliveries", async () => {
      await completeCheckout();
      const alerts = operatorAlerts();

      for (let i = 0; i < 8; i++) {
        await deliver(
          { type: "invoice.paid", object: { id: "in_1", object: "invoice" } },
          "whsec_of_another_endpoint",
        ).expect(400);
        await subscriptionEvent("customer.subscription.updated").expect(200);
      }

      expect(alerts()).toEqual([]);
    });

    it("keeps the plan of a customer still charged at a price the settings no longer name", async () => {
      await completeCheckout();
      stripeSide.get("sub_1")!.price = "price_pro_2026";
      const alerts = operatorAlerts();

      await subscriptionEvent("customer.subscription.updated").expect(200);

      expect((await billingSummary()).plan).toBe("PRO");
      expect(alerts().map(([key]) => key)).toEqual([
        "subscription with an unknown price sub_1",
      ]);
    });

    it("reports a paid subscription that belongs to no account", async () => {
      stripeSide.set("sub_stray", {
        id: "sub_stray",
        customer: "cus_stranger",
        status: "active",
        price: "price_pro_month",
      });
      const alerts = operatorAlerts();

      await subscriptionEvent("customer.subscription.created", "sub_stray");

      expect(alerts().map(([key]) => key)).toEqual([
        "subscription without an account sub_stray",
      ]);
    });
  });

  describe("a plan that ends with its last invoice unpaid", () => {
    async function endUnpaid() {
      await completeCheckout();
      Object.assign(stripeSide.get("sub_1")!, {
        status: "canceled",
        unpaidInvoice: "in_last",
      });
      return subscriptionEvent("customer.subscription.deleted").expect(200);
    }

    it("leaves no invoice the customer could still pay", async () => {
      const voided = vi
        .spyOn(stripe.invoices, "voidInvoice")
        .mockResolvedValue({} as Stripe.Response<Stripe.Invoice>);

      await endUnpaid();

      expect(voided).toHaveBeenCalledExactlyOnceWith("in_last");
      expect((await billingSummary()).plan).toBe("FREE");
    });

    it("ends and alerts the operators when Stripe refuses to void it", async () => {
      vi.spyOn(stripe.invoices, "voidInvoice").mockRejectedValue(
        new Stripe.errors.StripePermissionError({} as never),
      );
      const alerts = operatorAlerts();

      await endUnpaid();

      expect((await billingSummary()).plan).toBe("FREE");
      expect(alerts().map(([key]) => key)).toEqual(["unpaid invoice in_last"]);
    });
  });

  describe("the first paid sale in a VAT region", () => {
    beforeEach(() => {
      process.env.ALERT_EMAIL_TO = "ops@example.test";
    });

    afterEach(() => {
      delete process.env.ALERT_EMAIL_TO;
    });

    function vatEmails() {
      const emit = vi.spyOn(module.get(EventEmitter2), "emit");
      return () =>
        emit.mock.calls
          .filter(([name]) => name === "email.send")
          .map(([, message]) => message as OutgoingMessage)
          .filter(({ kind }) => kind === "FIRST_VAT_SALE");
    }

    async function sale(id: string, country: string, at: string) {
      stripeSide.set(id, {
        id,
        customer: `cus_${id}`,
        status: "active",
        price: "price_pro_month",
        userId,
        paidFrom: { country, at },
      });
      await subscriptionEvent("customer.subscription.updated", id).expect(200);
    }

    it("is emailed with the country and the last day to register", async () => {
      const emails = vatEmails();

      await sale("sub_1", "DE", "2027-01-15T12:00:00Z");

      expect(emails()).toEqual([
        {
          kind: "FIRST_VAT_SALE",
          periodKey: null,
          idempotencyKey: "first-vat-sale-EU",
          to: ["ops@example.test"],
          subject: "Register for EU VAT by February 10, 2027",
          text:
            "Loreum made its first paid sale to a customer in the EU on January 15, 2027. The customer's country is Germany (DE), and the Stripe invoice is in_sub_1.\n\n" +
            "Register for the EU's VAT One Stop Shop (the non-Union scheme) by February 10, 2027, then add the registration in Stripe Tax so Stripe charges the VAT.",
        },
      ]);
    });

    it("is emailed once for the EU and once for the UK", async () => {
      const emails = vatEmails();

      await sale("sub_1", "DE", "2027-01-15T12:00:00Z");
      // The owner's next invoices, and the events Stripe sends about them.
      await sale("sub_1", "FR", "2027-02-15T12:00:00Z");
      await sale("sub_1", "GB", "2027-03-01T12:00:00Z");
      await Promise.all([
        subscriptionEvent("customer.subscription.updated"),
        subscriptionEvent("customer.subscription.created"),
      ]);

      expect(new Set(emails().map(({ subject }) => subject))).toEqual(
        new Set([
          "Register for EU VAT by February 10, 2027",
          "Register for UK VAT by March 31, 2027",
        ]),
      );
      expect(
        await prisma.firstVatSale.findMany({
          select: { region: true, country: true },
          orderBy: { region: "asc" },
        }),
      ).toEqual([
        { region: "EU", country: "DE" },
        { region: "UK", country: "GB" },
      ]);
    });

    it("is not emailed again once the email was sent", async () => {
      await sale("sub_1", "DE", "2027-01-15T12:00:00Z");
      await prisma.outboundEmail.create({
        data: {
          kind: "FIRST_VAT_SALE",
          recipientCount: 1,
          subject: "Register for EU VAT by February 10, 2027",
          status: "SENT",
          idempotencyKey: "first-vat-sale-EU",
        },
      });
      const emails = vatEmails();

      await module.get(FirstVatSales).notify();

      expect(emails()).toEqual([]);
    });

    it("is emailed by the hourly job when no one received alerts before", async () => {
      delete process.env.ALERT_EMAIL_TO;
      const emails = vatEmails();
      await sale("sub_1", "GB", "2027-01-15T12:00:00Z");
      expect(emails()).toEqual([]);

      process.env.ALERT_EMAIL_TO = "ops@example.test";
      await module.get(FirstVatSales).notify();

      expect(emails().map(({ subject }) => subject)).toEqual([
        "Register for UK VAT by February 14, 2027",
      ]);
    });

    it("is none for a customer elsewhere", async () => {
      const emails = vatEmails();

      await sale("sub_1", "US", "2027-01-15T12:00:00Z");

      expect(emails()).toEqual([]);
      expect(await prisma.firstVatSale.count()).toBe(0);
    });
  });

  describe("what a plan change costs", () => {
    function preview(body: object, shown: object) {
      return post("/change/preview", { ...body, ...shown });
    }

    it("is Stripe's price with tax, worked out without changing anything", async () => {
      setClock("2027-01-10T00:00:00.000Z");
      await onTeam(2);
      const quote = stripeQuotes({
        total: 1_260,
        amount_due: 760,
        total_taxes: [{ amount: 60, tax_behavior: "exclusive" }],
      } as never);
      const update = stripeAppliesUpdates();

      const res = await preview(
        { change: "seats", seats: 3 },
        page("TEAM", "month", { seats: 2 }),
      ).expect(200);

      const prorationDate = Date.parse("2027-01-10T00:00:00.000Z") / 1000;
      expect(quote).toHaveBeenCalledExactlyOnceWith({
        subscription: "sub_1",
        subscription_details: {
          items: [{ id: "si_sub_1_plan", quantity: 3 }],
          proration_behavior: "always_invoice",
          proration_date: prorationDate,
        },
      });
      expect(res.body).toEqual({
        prorationDate,
        dueNow: 760,
        tax: 60,
        creditUsed: 500,
        credit: 0,
        renewsAt: "2027-01-15T00:00:00.000Z",
      });
      expect(update).not.toHaveBeenCalled();
    });

    it("renews a year later after a switch to yearly", async () => {
      await completeCheckout();
      const yearEnd = Date.parse("2027-12-15T00:00:00.000Z") / 1000;
      stripeQuotes({
        lines: {
          data: [
            { amount: -700, period: { end: PERIOD_END } },
            { amount: 8_000, period: { end: yearEnd } },
          ],
        },
      } as never);

      const res = await preview(
        { change: "interval", interval: "year" },
        page("PRO"),
      ).expect(200);

      expect(res.body.renewsAt).toBe("2027-12-15T00:00:00.000Z");
    });

    it("is a credit for less, and nothing at all on a plan set to end", async () => {
      await onTeam(3);
      const quote = stripeQuotes({ total: -900, amount_due: 0 });
      const shown = page("TEAM", "month", { seats: 3 });

      const credit = await preview({ change: "seats", seats: 2 }, shown);
      stripeSide.get("sub_1")!.cancelAtPeriodEnd = true;
      quote.mockClear();
      const ending = await preview({ change: "seats", seats: 2 }, shown);

      expect([credit.body.dueNow, credit.body.credit]).toEqual([0, 900]);
      expect(ending.body).toMatchObject({
        dueNow: 0,
        credit: 0,
        renewsAt: null,
      });
      expect(quote).not.toHaveBeenCalled();
    });

    it("is refused like the change itself when the plan can't make it", async () => {
      await onTeam(3);
      await addAuthors(["ravi", "priya"]);

      const res = await preview(
        { change: "seats", seats: 2 },
        page("TEAM", "month", { seats: 3 }),
      ).expect(409);

      expect(res.body.message).toBe(
        "3 seats are in use, counting yours. Remove someone on a world's Members page first.",
      );
    });

    it("is charged from the moment the owner saw it", async () => {
      setClock("2027-01-10T00:00:00.000Z");
      await onTeam(2);
      const update = stripeAppliesUpdates();
      const price = agreed();

      setClock("2027-01-10T00:14:00.000Z");
      await change(
        { change: "seats", seats: 3 },
        page("TEAM", "month", { seats: 2 }),
        price,
      ).expect(200);

      expect(update.mock.calls[0]![1]).toMatchObject({
        proration_date: price.prorationDate,
      });
    });

    it.each([
      {
        when: "Stripe works out another amount",
        price: () => ({ ...agreed(), dueNow: 900 }),
      },
      {
        when: "the credit is another",
        price: () => ({ ...agreed(), credit: 5 }),
      },
      {
        when: "the owner saw it over 15 minutes ago",
        price: () => ({
          ...agreed(),
          prorationDate: agreed().prorationDate - 16 * 60,
        }),
      },
      {
        when: "its moment is in the future",
        price: () => ({
          ...agreed(),
          prorationDate: agreed().prorationDate + 600,
        }),
      },
    ])("is not charged when $when", async ({ price }) => {
      await onTeam(2);
      const update = stripeAppliesUpdates();

      const res = await change(
        { change: "seats", seats: 3 },
        page("TEAM", "month", { seats: 2 }),
        price(),
      ).expect(409);

      expect(res.body).toEqual({
        statusCode: 409,
        error: "quote_outdated",
        message:
          "The price changed, so nothing was charged. Check the new one.",
      });
      expect(update).not.toHaveBeenCalled();
    });

    it("is not charged when the plan renewed after the price was checked", async () => {
      await onTeam(2);
      const update = stripeAppliesUpdates();
      vi.mocked(stripe.invoices.createPreview).mockImplementationOnce(
        (async () => {
          stripeSide.get("sub_1")!.latestInvoice = "in_renewal";
          return {
            total: 1000,
            amount_due: 1000,
            total_taxes: [],
            lines: { data: [] },
          };
        }) as never,
      );

      const res = await putSeats(3, 2).expect(409);

      expect(res.body.error).toBe("quote_outdated");
      expect(update).not.toHaveBeenCalled();
    });

    it("can't be used after another change, whose unused time it would count from too early", async () => {
      setClock("2027-01-10T00:00:00.000Z");
      await onTeam(2);
      stripeQuotes({ total: -900, amount_due: 0 });
      const old = {
        prorationDate: agreed().prorationDate,
        dueNow: 0,
        credit: 900,
      };
      const update = stripeAppliesUpdates();
      setClock("2027-01-10T00:10:00.000Z");
      // Five seats are bought, and credited from before then if the old
      // moment counted.
      Object.assign(stripeSide.get("sub_1")!, {
        seats: 5,
        invoicedAt: "2027-01-10T00:10:00.000Z",
      });

      const res = await change(
        { change: "seats", seats: 2 },
        page("TEAM", "month", { seats: 5 }),
        old,
      ).expect(409);

      expect(res.body.error).toBe("quote_outdated");
      expect(update).not.toHaveBeenCalled();
    });

    it("counts from the last change when this server's clock is behind Stripe's", async () => {
      setClock("2027-01-10T00:00:00.000Z");
      await onTeam(2);
      stripeSide.get("sub_1")!.invoicedAt = "2027-01-10T00:00:04.000Z";
      stripeAppliesUpdates();
      const shown = page("TEAM", "month", { seats: 2 });

      const { body: price } = await preview(
        { change: "seats", seats: 3 },
        shown,
      ).expect(200);

      expect(price.prorationDate).toBe(
        Date.parse("2027-01-10T00:00:04.000Z") / 1000,
      );
      await change({ change: "seats", seats: 3 }, shown, {
        prorationDate: price.prorationDate,
        dueNow: price.dueNow,
        credit: price.credit,
      }).expect(200);
    });

    it("can't be skipped", async () => {
      await onTeam(2);
      const update = stripeAppliesUpdates();

      await change(
        { change: "seats", seats: 3 },
        page("TEAM", "month", { seats: 2 }),
        {},
      ).expect(400);

      expect(update).not.toHaveBeenCalled();
    });
  });

  describe("a move from Team to Pro", () => {
    const toPro = (shown: object) => change({ change: "pro" }, shown);

    it("applies now with a credit, and gives co-authors the member notice", async () => {
      await onTeam(3);
      await addAuthors(["ravi"]);
      const update = stripeAppliesUpdates();

      const res = await toPro(page("TEAM", "month", { seats: 3 })).expect(200);

      expect(update).toHaveBeenCalledExactlyOnceWith(
        "sub_1",
        credited([
          { id: "si_sub_1_plan", price: "price_pro_month", quantity: 1 },
        ]),
      );
      expect([
        res.body.plan,
        res.body.teamSeats,
        res.body.membersOverLimit.authors.count,
      ]).toEqual(["PRO", null, 1]);
    });

    it("is refused while images need more than Pro's storage and the blocks", async () => {
      await onTeam(2);
      stripeSide.get("sub_1")!.storageBlocks = 1;
      await subscriptionEvent("customer.subscription.updated").expect(200);
      await imagesOf(21 * GB);
      const update = stripeAppliesUpdates();

      const res = await toPro(
        page("TEAM", "month", { seats: 2, blocks: 1 }),
      ).expect(409);

      expect(res.body.message).toBe(
        "Free up 1 GB of image storage first. Images you remove keep counting while your history can restore them.",
      );
      expect(update).not.toHaveBeenCalled();
    });

    it("succeeds without another change when it is sent again", async () => {
      await onTeam(2);
      const update = stripeAppliesUpdates();
      const shown = page("TEAM", "month", { seats: 2 });

      await toPro(shown).expect(200);
      await toPro(shown).expect(200);

      expect(update).toHaveBeenCalledTimes(1);
    });
  });

  it("gives no credit for seats removed from a plan set to end", async () => {
    await onTeam(3);
    stripeSide.get("sub_1")!.cancelAtPeriodEnd = true;
    const update = stripeAppliesUpdates();

    await change(
      { change: "seats", seats: 2 },
      page("TEAM", "month", { seats: 3 }),
      { ...agreed(), dueNow: 0 },
    ).expect(200);

    expect(update).toHaveBeenCalledExactlyOnceWith("sub_1", {
      items: [{ id: "si_sub_1_plan", quantity: 2 }],
      proration_behavior: "none",
      expand: ["latest_invoice"],
    });
  });

  describe("an account with a complimentary plan", () => {
    function complimentary(plan: "PRO" | "TEAM", seats = 1) {
      return prisma.complimentaryPlan.create({ data: { userId, plan, seats } });
    }

    it("can buy Team over a complimentary Pro, and not Pro again", async () => {
      await complimentary("PRO");

      await post("/checkout", {
        plan: "TEAM",
        seats: 2,
        interval: "month",
      }).expect(201);
      const pro = await post("/checkout", { interval: "month" }).expect(409);

      expect(pro.body.message).toBe(
        "You're on a complimentary Pro plan, so there's nothing to pay for. You can subscribe once it ends.",
      );
    });

    it("still sees the subscription it pays for", async () => {
      await completeCheckout();
      await complimentary("TEAM", 3);

      const summary = await billingSummary();

      expect(summary.planSource).toBe("complimentary");
      expect(summary.canManageBilling).toBe(true);
      expect(summary.subscription).toMatchObject({
        plan: "PRO",
        seats: 1,
        currentPeriodEnd: "2027-01-15T00:00:00.000Z",
        cancelAtPeriodEnd: false,
      });
    });

    it("has the larger number of seats of two Team plans", async () => {
      await onTeam(5);
      await complimentary("TEAM", 2);

      const summary = await billingSummary();

      expect([summary.planSource, summary.teamSeats.total]).toEqual([
        "complimentary",
        5,
      ]);
    });
  });

  describe("a renewal that stays unpaid", () => {
    async function pastDueSince(iso: string) {
      setClock(iso);
      await onTeam(2);
      stripeSide.get("sub_1")!.status = "past_due";
      await subscriptionEvent("customer.subscription.updated").expect(200);
    }

    it("keeps the plan for 65 days, whatever later events say, and no longer", async () => {
      await pastDueSince("2027-02-01T00:00:00.000Z");

      setClock("2027-04-06T23:00:00.000Z");
      await subscriptionEvent("invoice.payment_failed").expect(200);
      await subscriptionEvent("customer.subscription.updated").expect(200);
      expect((await billingSummary()).plan).toBe("TEAM");

      setClock("2027-04-07T00:00:00.000Z");
      const summary = await billingSummary();
      expect(summary.plan).toBe("FREE");
      // Stripe can still charge it, so the owner can still pay or cancel.
      expect(summary.subscription.status).toBe("PAST_DUE");
      await post("/checkout", { interval: "month" }).expect(409);
    });

    it("gives the plan back once it is paid", async () => {
      await pastDueSince("2027-02-01T00:00:00.000Z");
      setClock("2027-05-01T00:00:00.000Z");
      stripeSide.get("sub_1")!.status = "active";

      await subscriptionEvent("customer.subscription.updated").expect(200);

      expect((await billingSummary()).plan).toBe("TEAM");
    });

    it("is reported to the operators when Stripe should have ended it", async () => {
      await pastDueSince("2027-02-01T00:00:00.000Z");
      const alerts = operatorAlerts();
      const job = { name: "stripe-subscriptions", id: "job_1" } as Job;

      setClock("2027-04-06T00:00:00.000Z");
      await module.get(MaintenanceProcessor).process(job);
      expect(alerts()).toEqual([]);
      setClock("2027-04-07T00:00:00.000Z");
      await module.get(MaintenanceProcessor).process(job);

      expect(alerts().map(([key]) => key)).toEqual([
        "plan unpaid for 65 days sub_1",
      ]);
    });
  });

  describe("a subscription Stripe doesn't have", () => {
    const missing = () =>
      new Stripe.errors.StripeInvalidRequestError({
        type: "invalid_request_error",
        code: "resource_missing",
      } as never);

    function runJob() {
      return module
        .get(MaintenanceProcessor)
        .process({ name: "stripe-subscriptions", id: "job_1" } as Job);
    }

    /** sub_1 is gone from Stripe, and the account's customer may be too. */
    async function gone({ customer }: { customer: "kept" | "missing" }) {
      setClock("2027-01-10T00:00:00.000Z");
      await completeCheckout();
      stripeSide.delete("sub_1");
      vi.mocked(stripe.subscriptions.retrieve).mockRejectedValue(missing());
      if (customer === "missing") {
        vi.mocked(stripe.customers.retrieve).mockRejectedValue(missing());
      }
      setClock("2027-01-12T00:00:00.000Z");
    }

    it("ends the plan at the next check and reports it", async () => {
      await gone({ customer: "kept" });
      const alerts = operatorAlerts();

      await runJob();

      const summary = await billingSummary();
      expect([summary.plan, summary.subscription]).toEqual(["FREE", null]);
      expect(alerts().map(([key]) => key)).toEqual([
        "missing subscription sub_1",
      ]);
    });

    it("doesn't keep the owner from a new checkout", async () => {
      await gone({ customer: "kept" });
      operatorAlerts();

      await post("/checkout", { interval: "month" }).expect(201);

      expect((await billingSummary()).plan).toBe("FREE");
    });

    it("ends the plan when the owner tries to change it", async () => {
      await gone({ customer: "kept" });
      operatorAlerts();

      const res = await putBlocks(1, 0).expect(409);

      expect(res.body).toMatchObject({
        error: "plan_changed",
        message: "Your plan has ended.",
      });
      expect((await billingSummary()).plan).toBe("FREE");
    });

    it("leaves the plan when the customer is missing too, as with a key for another account", async () => {
      await gone({ customer: "missing" });
      const alerts = operatorAlerts();

      await runJob();

      expect((await billingSummary()).plan).toBe("PRO");
      expect(alerts().map(([key]) => key)).toEqual(["missing customer sub_1"]);
    });

    it("ends no plan when many are missing at once", async () => {
      await gone({ customer: "kept" });
      for (const name of ["ravi", "priya", "mira"]) {
        const { user } = await createAuthenticatedUser(prisma, module, {
          email: `${name}@example.test`,
        });
        await prisma.subscription.create({
          data: {
            userId: user.id,
            plan: "PRO",
            externalCustomerId: `cus_${name}`,
            externalSubscriptionId: `sub_${name}`,
          },
        });
      }

      await expect(runJob()).rejects.toThrow("so no plan was ended");

      expect(
        await prisma.subscription.count({ where: { status: "CANCELED" } }),
      ).toBe(0);
    });
  });

  describe("the hourly comparison with Stripe", () => {
    function runJob() {
      return module
        .get(MaintenanceProcessor)
        .process({ name: "stripe-subscriptions", id: "job_1" } as Job);
    }

    it("grants a plan whose checkout event was lost", async () => {
      stripeSide.set("sub_1", {
        id: "sub_1",
        customer: "cus_writer",
        status: "active",
        price: "price_pro_month",
        userId,
      });

      await runJob();

      expect((await billingSummary()).plan).toBe("PRO");
    });

    it("gives back a plan saved as ended that Stripe says is live", async () => {
      await completeCheckout();
      await prisma.subscription.update({
        where: { userId },
        data: { status: "CANCELED" },
      });

      await runJob();

      expect((await billingSummary()).plan).toBe("PRO");
    });

    it("tells the operators once a day when it keeps failing", async () => {
      const alerts = operatorAlerts();
      const processor = module.get(MaintenanceProcessor);
      const job = {
        name: "stripe-subscriptions",
        id: "job_1",
        opts: { attempts: 6 },
      };

      processor.onFailed({ ...job, attemptsMade: 5 } as Job, new Error("down"));
      processor.onFailed({ ...job, attemptsMade: 6 } as Job, new Error("down"));

      await vi.waitFor(() => expect(alerts()).toHaveLength(1));
      expect(alerts()[0]![0]).toMatch(/^the hourly check with Stripe fails /);
    });

    it("ends a plan that Stripe ended without an event, once its period is over", async () => {
      setClock("2027-01-10T00:00:00.000Z");
      await completeCheckout();
      stripeSide.get("sub_1")!.status = "canceled";

      setClock("2027-01-15T01:00:00.000Z");
      await runJob();

      expect((await billingSummary()).plan).toBe("FREE");
    });

    it("reads a subscription in good standing once a day", async () => {
      setClock("2027-01-10T00:00:00.000Z");
      await completeCheckout();
      const reads = vi.mocked(stripe.subscriptions.retrieve);
      reads.mockClear();

      setClock("2027-01-10T02:00:00.000Z");
      await runJob();
      expect(reads).not.toHaveBeenCalled();

      setClock("2027-01-11T01:00:00.000Z");
      await runJob();
      await runJob();
      expect(reads).toHaveBeenCalledExactlyOnceWith("sub_1", {
        expand: ["latest_invoice"],
      });
    });

    it("reads the other subscriptions when one fails, and then reports the failure", async () => {
      setClock("2027-01-10T00:00:00.000Z");
      await completeCheckout();
      const { user } = await createAuthenticatedUser(prisma, module, {
        email: "other@example.test",
      });
      await prisma.subscription.create({
        data: {
          userId: user.id,
          plan: "PRO",
          externalCustomerId: "cus_gone",
          externalSubscriptionId: "sub_gone",
        },
      });
      stripeSide.get("sub_1")!.status = "canceled";
      setClock("2027-01-12T00:00:00.000Z");

      await expect(runJob()).rejects.toThrow(
        "1 of 2 subscriptions couldn't be compared with Stripe",
      );

      expect((await billingSummary()).plan).toBe("FREE");
    });

    it("does nothing while billing is off", async () => {
      process.env.BILLING_ENABLED = "false";

      await runJob();

      expect(stripe.subscriptions.list).not.toHaveBeenCalled();
    });
  });
});
