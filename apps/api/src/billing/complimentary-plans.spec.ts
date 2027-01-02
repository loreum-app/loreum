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
import { PrismaService } from "../prisma/prisma.service";
import { Clock } from "../common/clock";
import type { OutgoingMessage } from "../mail/outbound-mail";
import { MaintenanceProcessor } from "../queue/processors/maintenance.processor";
import {
  cleanDatabase,
  createAuthenticatedUser,
  createTestApp,
} from "../test/helpers";
import { STRIPE_CLIENT } from "./stripe-subscription";

const WEBHOOK_SECRET = "whsec_test_secret";
const STRIPE_ENV = {
  STRIPE_SECRET_KEY: "sk_test_loreum",
  STRIPE_WEBHOOK_SECRET: WEBHOOK_SECRET,
  STRIPE_PRICE_PRO_MONTHLY: "price_pro_month",
  STRIPE_PRICE_PRO_YEARLY: "price_pro_year",
  STRIPE_PRICE_STORAGE_ADDON: "price_storage",
  STRIPE_PRICE_STORAGE_ADDON_YEARLY: "price_storage_year",
};
const MB = 1024 ** 2;
const GB = 1024 ** 3;
const DAY_MS = 24 * 60 * 60 * 1000;
const LAUNCH = new Date("2027-01-01T12:00:00.000Z");
const IN_30_DAYS = "2027-01-31T12:00:00.000Z";

type Session = { cookie: string; csrfToken: string };

describe("Complimentary plans (integration)", () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let module: TestingModule;
  let stripe: Stripe;
  let admin: Session & { id: string; username: string };
  let owner: Session & { id: string; username: string };
  let now: Date;
  let stripeStatus: Stripe.Subscription["status"];
  let emails: OutgoingMessage[];
  let eventCounter = 0;

  beforeAll(async () => {
    Object.assign(process.env, STRIPE_ENV);
    ({ app, prisma, module } = await createTestApp());
    stripe = module.get(STRIPE_CLIENT);
    module.get(EventEmitter2).on("email.send", (message: OutgoingMessage) => {
      emails.push(message);
    });
  });

  afterAll(async () => {
    for (const name of Object.keys(STRIPE_ENV)) delete process.env[name];
    process.env.BILLING_ENABLED = "false";
    await cleanDatabase(prisma);
    await app.close();
  });

  beforeEach(async () => {
    process.env.BILLING_ENABLED = "true";
    await cleanDatabase(prisma);
    const adminAuth = await createAuthenticatedUser(prisma, module, {
      email: "admin@example.test",
    });
    await prisma.user.update({
      where: { id: adminAuth.user.id },
      data: { username: "site-admin", roles: ["USER", "ADMIN"] },
    });
    admin = { ...adminAuth, id: adminAuth.user.id, username: "site-admin" };
    const ownerAuth = await createAuthenticatedUser(prisma, module, {
      email: "ryan@example.test",
    });
    await prisma.user.update({
      where: { id: ownerAuth.user.id },
      data: { username: "ryan-dm" },
    });
    owner = { ...ownerAuth, id: ownerAuth.user.id, username: "ryan-dm" };
    emails = [];
    now = LAUNCH;
    vi.spyOn(module.get(Clock), "now").mockImplementation(() => now);
    stripeStatus = "active";
    vi.spyOn(stripe.subscriptions, "retrieve").mockImplementation((async (
      id: string,
    ) => ({
      id,
      object: "subscription",
      customer: "cus_ryan",
      status: stripeStatus,
      cancel_at_period_end: false,
      cancel_at: null,
      metadata: { userId: owner.id },
      pending_update: null,
      items: {
        object: "list",
        data: [
          {
            id: "si_plan",
            price: { id: "price_pro_month" },
            quantity: 1,
            current_period_end: 1_800_000_000,
          },
        ],
      },
    })) as unknown as typeof stripe.subscriptions.retrieve);
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  function as(
    session: Session | null,
    method: "get" | "post" | "put" | "delete",
    path: string,
  ) {
    const req = request(app.getHttpServer())[method](`/v1${path}`);
    return session
      ? req.set("Cookie", session.cookie).set("x-csrf-token", session.csrfToken)
      : req;
  }

  const grant = (body: object, session: Session = admin) =>
    as(session, "put", `/admin/accounts/${owner.id}/complimentary-plan`).send(
      body,
    );
  const endComp = (session: Session = admin) =>
    as(session, "delete", `/admin/accounts/${owner.id}/complimentary-plan`);
  const ownerBilling = async () =>
    (await as(owner, "get", "/billing/me").expect(200)).body;
  const createWorld = (name: string) =>
    as(owner, "post", "/projects").send({ name });

  /** Stripe reports the owner's subscription as it is now. */
  async function stripeSays(status: Stripe.Subscription["status"]) {
    stripeStatus = status;
    const payload = JSON.stringify({
      id: `evt_comp_${++eventCounter}`,
      object: "event",
      type: "customer.subscription.updated",
      livemode: false,
      created: 1_790_000_000,
      data: { object: { id: "sub_ryan", object: "subscription" } },
    });
    await request(app.getHttpServer())
      .post("/v1/billing/webhook")
      .set("Content-Type", "application/json")
      .set(
        "Stripe-Signature",
        stripe.webhooks.generateTestHeaderString({
          payload,
          secret: WEBHOOK_SECRET,
        }),
      )
      .send(payload)
      .expect(200);
  }

  /** Runs the hourly plan-limits maintenance job. */
  function runPlanLimitsJob() {
    return module
      .get(MaintenanceProcessor)
      .process({ name: "plan-limits", id: "test", data: {} } as Job);
  }

  describe("access", () => {
    it("refuses signed-out requests with 401 and accounts without the admin role with 403", async () => {
      const routes: ["get" | "put" | "delete", string][] = [
        ["get", "/admin/accounts?q=ryan"],
        ["get", `/admin/accounts/${owner.id}/plan`],
        ["put", `/admin/accounts/${owner.id}/complimentary-plan`],
        ["delete", `/admin/accounts/${owner.id}/complimentary-plan`],
        ["get", "/admin/complimentary-plans"],
      ];
      for (const [method, path] of routes) {
        await as(null, method, path).send({ plan: "PRO" }).expect(401);
        await as(owner, method, path).send({ plan: "PRO" }).expect(403);
      }
      expect(await prisma.complimentaryPlan.count()).toBe(0);
    });
  });

  it("finds accounts by part of their username or email, with their plan", async () => {
    const byUsername = await as(admin, "get", "/admin/accounts?q=RYAN-").expect(
      200,
    );
    const byEmail = await as(
      admin,
      "get",
      "/admin/accounts?q=ryan@example",
    ).expect(200);

    const ryan = {
      id: owner.id,
      username: "ryan-dm",
      email: "ryan@example.test",
      name: "Test User",
      plan: "FREE",
      planSource: "free",
    };
    expect(byUsername.body).toEqual([ryan]);
    expect(byEmail.body).toEqual([ryan]);
    await as(admin, "get", "/admin/accounts?q=r").expect(400);
  });

  it("refuses an end date in the past, seats on Pro, a Free plan, and an overlong note", async () => {
    await grant({ plan: "PRO", endsAt: "2026-12-31T00:00:00.000Z" }).expect(
      400,
    );
    await grant({ plan: "PRO", seats: 3 }).expect(400);
    await grant({ plan: "FREE" }).expect(400);
    await grant({ plan: "PRO", endsAt: "next week" }).expect(400);
    await grant({ plan: "PRO", note: "x".repeat(501) }).expect(400);
    expect(await prisma.complimentaryPlan.count()).toBe(0);
    expect(await prisma.adminAction.count()).toBe(0);
  });

  it("gives a comped account Pro's world limit and storage while billing is on", async () => {
    await createWorld("First").expect(201);
    await createWorld("Second").expect(403);

    await grant({
      plan: "PRO",
      endsAt: "2027-03-01T00:00:00.000Z",
      note: "D&D tester",
    }).expect(200);

    await createWorld("Second").expect(201);
    const billing = await ownerBilling();
    expect(billing).toMatchObject({
      billingEnabled: true,
      plan: "PRO",
      planSource: "complimentary",
      complimentary: {
        plan: "PRO",
        seats: 1,
        endsAt: "2027-03-01T00:00:00.000Z",
      },
      effectivePlan: "PRO",
      subscription: null,
      imageStorage: { usedBytes: 0, limitBytes: 10 * GB, source: "plan" },
    });
    expect(billing.limits.maxProjects).toBeNull();
  });

  it("gives a comped account its plan's storage while billing is off, per seat on Team", async () => {
    process.env.BILLING_ENABLED = "false";
    expect((await ownerBilling()).imageStorage.limitBytes).toBe(250 * MB);

    await grant({ plan: "TEAM", seats: 3 }).expect(200);

    expect(await ownerBilling()).toMatchObject({
      billingEnabled: false,
      plan: "TEAM",
      planSource: "complimentary",
      complimentary: { plan: "TEAM", seats: 3, endsAt: null },
      imageStorage: { limitBytes: 75 * GB, source: "plan" },
    });
  });

  it("keeps an admin's larger storage limit over a complimentary plan", async () => {
    await prisma.user.update({
      where: { id: owner.id },
      data: { imageStorageOverrideBytes: BigInt(20 * GB) },
    });

    await grant({ plan: "PRO" }).expect(200);

    expect((await ownerBilling()).imageStorage).toEqual({
      usedBytes: 0,
      limitBytes: 20 * GB,
      source: "override",
    });
  });

  it("records every grant, change, and end with the admin who made it", async () => {
    await grant({ plan: "PRO", note: "  D&D tester  " }).expect(200);
    // The same terms again change nothing and are not recorded.
    await grant({ plan: "PRO", note: "D&D tester" }).expect(200);
    now = new Date(LAUNCH.getTime() + DAY_MS);
    await grant({
      plan: "PRO",
      endsAt: "2027-06-01T00:00:00.000Z",
      note: "D&D tester",
    }).expect(200);
    now = new Date(LAUNCH.getTime() + 2 * DAY_MS);
    const ended = await endComp().expect(200);

    const pro = { plan: "PRO", seats: 1, note: "D&D tester" };
    expect(ended.body.complimentary).toBeNull();
    expect(ended.body.account.planSource).toBe("free");
    expect(
      ended.body.history.map(
        ({ action, actor, details }: Record<string, unknown>) => ({
          action,
          actor,
          details,
        }),
      ),
    ).toEqual([
      {
        action: "complimentary_plan.ended",
        actor: "site-admin",
        details: { ...pro, endsAt: "2027-06-01T00:00:00.000Z" },
      },
      {
        action: "complimentary_plan.changed",
        actor: "site-admin",
        details: {
          before: { ...pro, endsAt: null },
          after: { ...pro, endsAt: "2027-06-01T00:00:00.000Z" },
        },
      },
      {
        action: "complimentary_plan.granted",
        actor: "site-admin",
        details: { ...pro, endsAt: null },
      },
    ]);
    await endComp().expect(404);
  });

  it("refuses a checkout while the account is comped, before reaching Stripe", async () => {
    const createCustomer = vi.spyOn(stripe.customers, "create");
    await grant({ plan: "PRO", endsAt: "2027-03-01T00:00:00.000Z" }).expect(
      200,
    );

    const refused = await as(owner, "post", "/billing/checkout")
      .send({ interval: "month" })
      .expect(409);

    expect(refused.body.message).toBe(
      "You're on a complimentary Pro plan until March 1, 2027, so there's nothing to pay for. You can subscribe once it ends.",
    );
    expect(createCustomer).not.toHaveBeenCalled();
  });

  it("keeps the comp through Stripe events for the account, and shows admins that it also pays", async () => {
    await stripeSays("active");
    await grant({ plan: "PRO" }).expect(200);

    const listed = await as(admin, "get", "/admin/complimentary-plans").expect(
      200,
    );
    expect(listed.body).toEqual([
      {
        id: expect.any(String),
        plan: "PRO",
        seats: 1,
        endsAt: null,
        note: null,
        grantedBy: "site-admin",
        createdAt: LAUNCH.toISOString(),
        account: {
          id: owner.id,
          username: "ryan-dm",
          email: "ryan@example.test",
        },
        alsoPaying: true,
      },
    ]);
    const detail = await as(
      admin,
      "get",
      `/admin/accounts/${owner.id}/plan`,
    ).expect(200);
    expect(detail.body.paidSubscription).toEqual({
      plan: "PRO",
      status: "ACTIVE",
      currentPeriodEnd: new Date(1_800_000_000 * 1000).toISOString(),
      cancelAtPeriodEnd: false,
    });

    await stripeSays("past_due");
    await stripeSays("canceled");

    expect(await ownerBilling()).toMatchObject({
      plan: "PRO",
      planSource: "complimentary",
      subscription: null,
      overLimit: null,
    });
    expect(
      await prisma.complimentaryPlan.count({ where: { endedAt: null } }),
    ).toBe(1);
  });

  it("ends a comp at its end date in the plan-limits job, falls back to Free, and starts the over-limit notice", async () => {
    await grant({ plan: "PRO", endsAt: "2027-01-11T12:00:00.000Z" }).expect(
      200,
    );
    await createWorld("A").expect(201);
    await createWorld("B").expect(201);

    now = new Date("2027-01-11T11:59:59.999Z");
    await runPlanLimitsJob();
    expect((await ownerBilling()).planSource).toBe("complimentary");

    now = new Date("2027-01-11T12:00:00.000Z");
    await runPlanLimitsJob();

    const billing = await ownerBilling();
    expect(billing).toMatchObject({
      plan: "FREE",
      planSource: "free",
      complimentary: null,
      imageStorage: { limitBytes: 250 * MB },
      overLimit: {
        since: "2027-01-11T12:00:00.000Z",
        readOnlyAfter: "2027-02-10T12:00:00.000Z",
        maxProjects: 1,
      },
    });
    expect(emails.map((email) => email.kind)).toEqual(["PLAN_LIMIT_NOTICE"]);
    const ended = await prisma.complimentaryPlan.findFirstOrThrow();
    expect(ended.endedAt).toEqual(new Date("2027-01-11T12:00:00.000Z"));
    const history = await prisma.adminAction.findMany({
      orderBy: { createdAt: "asc" },
      select: { action: true, actorId: true },
    });
    expect(history).toEqual([
      { action: "complimentary_plan.granted", actorId: admin.id },
      { action: "complimentary_plan.expired", actorId: null },
    ]);
  });

  it("starts the over-limit notice when an admin ends a comp early", async () => {
    await grant({ plan: "PRO" }).expect(200);
    await createWorld("A").expect(201);
    await createWorld("B").expect(201);
    expect((await ownerBilling()).overLimit).toBeNull();

    await endComp().expect(200);

    expect((await ownerBilling()).overLimit).toMatchObject({
      since: LAUNCH.toISOString(),
      readOnlyAfter: IN_30_DAYS,
    });
  });
});
