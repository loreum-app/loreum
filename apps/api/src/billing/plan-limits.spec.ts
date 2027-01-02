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
import Stripe from "stripe";
import { PrismaService } from "../prisma/prisma.service";
import { ApiKeysService } from "../api-keys/api-keys.service";
import { Clock } from "../common/clock";
import type { OutgoingMessage } from "../mail/outbound-mail";
import {
  cleanDatabase,
  createAuthenticatedUser,
  createTestApp,
  withoutStripePrices,
} from "../test/helpers";
import { TestMcpClient } from "../test/mcp-client";
import { WORLD_READ_ONLY_MESSAGE } from "./entitlements.service";
import { PlanLimitsService } from "./plan-limits.service";
import { STRIPE_CLIENT } from "./stripe-subscription";

const WEBHOOK_SECRET = "whsec_test_secret";
const STRIPE_ENV = {
  BILLING_ENABLED: "true",
  STRIPE_SECRET_KEY: "sk_test_loreum",
  STRIPE_WEBHOOK_SECRET: WEBHOOK_SECRET,
  STRIPE_PRICE_PRO_MONTHLY: "price_pro_month",
  STRIPE_PRICE_PRO_YEARLY: "price_pro_year",
  STRIPE_PRICE_STORAGE_ADDON: "price_storage",
  STRIPE_PRICE_STORAGE_ADDON_YEARLY: "price_storage_year",
};
const DAY_MS = 24 * 60 * 60 * 1000;
const LAUNCH = new Date("2027-01-01T12:00:00.000Z");
// A 3 x 2 PNG.
const PNG = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAMAAAACCAIAAAASFvFNAAAAFElEQVR4nGM8ISfHAAZMEIqBgQEAEy4BCM4gtFgAAAAASUVORK5CYII=",
  "base64",
);

describe("Plan world limits (integration)", () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let module: TestingModule;
  let stripe: Stripe;
  let planLimits: PlanLimitsService;
  let cookie: string;
  let csrfToken: string;
  let userId: string;
  let now: Date;
  let stripeStatus: Stripe.Subscription["status"];
  let emails: OutgoingMessage[];
  let eventCounter = 0;

  beforeAll(async () => {
    Object.assign(process.env, STRIPE_ENV);
    ({ app, prisma, module } = await createTestApp({
      override: withoutStripePrices,
    }));
    stripe = module.get(STRIPE_CLIENT);
    planLimits = module.get(PlanLimitsService);
    module.get(EventEmitter2).on("email.send", (message: OutgoingMessage) => {
      emails.push(message);
    });
  });

  afterAll(async () => {
    for (const name of Object.keys(STRIPE_ENV)) delete process.env[name];
    await cleanDatabase(prisma);
    await app.close();
  });

  beforeEach(async () => {
    process.env.BILLING_ENABLED = "true";
    await cleanDatabase(prisma);
    const auth = await createAuthenticatedUser(prisma, module, {
      email: "owner@example.test",
    });
    cookie = auth.cookie;
    csrfToken = auth.csrfToken;
    userId = auth.user.id;
    emails = [];
    now = LAUNCH;
    vi.spyOn(module.get(Clock), "now").mockImplementation(() => now);
    stripeStatus = "active";
    vi.spyOn(stripe.subscriptions, "retrieve").mockImplementation((async (
      id: string,
    ) => ({
      id,
      object: "subscription",
      customer: "cus_owner",
      status: stripeStatus,
      cancel_at_period_end: false,
      cancel_at: null,
      metadata: { userId },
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

  function api(method: "get" | "post" | "put" | "patch", path: string) {
    return request(app.getHttpServer())
      [method](`/v1${path}`)
      .set("Cookie", cookie)
      .set("x-csrf-token", csrfToken);
  }

  /** Stripe reports the subscription's status as it is now. */
  async function stripeSays(status: Stripe.Subscription["status"]) {
    stripeStatus = status;
    const payload = JSON.stringify({
      id: `evt_limits_${++eventCounter}`,
      object: "event",
      type: "customer.subscription.updated",
      livemode: false,
      created: 1_790_000_000,
      data: { object: { id: "sub_owner", object: "subscription" } },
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

  async function createWorld(name: string) {
    const res = await api("post", "/projects").send({ name }).expect(201);
    return res.body as { id: string; slug: string };
  }

  /** A world made while billing was off, before launch. */
  async function grandfatheredWorld(name: string) {
    delete process.env.BILLING_ENABLED;
    const world = await createWorld(name);
    process.env.BILLING_ENABLED = "true";
    return world;
  }

  function addCharacter(slug: string, name: string) {
    return api("post", `/projects/${slug}/entities`).send({
      type: "CHARACTER",
      name,
    });
  }

  function keep(world: { id: string }) {
    return api("put", "/billing/kept-world").send({ projectId: world.id });
  }

  function deleteWorld(world: { slug: string }) {
    return request(app.getHttpServer())
      .delete(`/v1/projects/${world.slug}`)
      .set("Cookie", cookie)
      .set("x-csrf-token", csrfToken);
  }

  function daysAfterLaunch(days: number) {
    return new Date(LAUNCH.getTime() + days * DAY_MS);
  }

  async function readOnlyWorlds() {
    const worlds = await prisma.project.findMany({
      where: { readOnlySince: { not: null } },
      select: { name: true },
      orderBy: { name: "asc" },
    });
    return worlds.map((world) => world.name);
  }

  async function overLimit() {
    const res = await api("get", "/billing/me").expect(200);
    return res.body.overLimit;
  }

  /** Pro with three worlds made after launch and one made before. */
  async function proOwnerWithFourWorlds() {
    const old = await grandfatheredWorld("Old");
    await stripeSays("active");
    const a = await createWorld("A");
    const b = await createWorld("B");
    const c = await createWorld("C");
    return { old, a, b, c };
  }

  it("takes an account from checkout to read-only worlds 30 days after its plan ends, leaving grandfathered and chosen worlds editable", async () => {
    const { old, a, b, c } = await proOwnerWithFourWorlds();
    await stripeSays("past_due");
    await addCharacter(a.slug, "Still Pro").expect(201);
    expect(await overLimit()).toBeNull();

    await stripeSays("canceled");

    expect(await overLimit()).toEqual({
      since: "2027-01-01T12:00:00.000Z",
      readOnlyAfter: "2027-01-31T12:00:00.000Z",
      maxProjects: 1,
      keptProjectId: null,
      nextChoiceAt: null,
      worlds: expect.arrayContaining([
        { id: a.id, name: "A", slug: a.slug, readOnly: false },
        { id: b.id, name: "B", slug: b.slug, readOnly: false },
        { id: c.id, name: "C", slug: c.slug, readOnly: false },
      ]),
    });
    expect(emails).toEqual([
      {
        kind: "PLAN_LIMIT_NOTICE",
        periodKey: `${userId}:2027-01-01T12:00:00.000Z`,
        idempotencyKey: `${userId}:2027-01-01T12:00:00.000Z`,
        to: ["owner@example.test"],
        subject: "Choose the Loreum world you keep editing",
        text:
          "Your Loreum plan now includes 1 world, and you have 3 worlds created since billing started. Worlds you made before then are not affected.\n\n" +
          "Choose the world you want to keep editing by January 31, 2027: http://localhost:3020/account#plan\n\n" +
          "After that date your other worlds become read-only. None of your worlds is deleted: you can still open and export every one, and upgrading to Pro makes them all editable again.",
      },
    ]);

    await api("put", "/billing/kept-world")
      .send({ projectId: b.id })
      .expect(200);
    now = new Date(LAUNCH.getTime() + 30 * DAY_MS - 1);
    await planLimits.reconcileAll();
    expect(await readOnlyWorlds()).toEqual([]);

    now = new Date(LAUNCH.getTime() + 30 * DAY_MS);
    await planLimits.reconcileAll();

    expect(await readOnlyWorlds()).toEqual(["A", "C"]);
    const refused = await addCharacter(a.slug, "Blocked").expect(403);
    expect(refused.body.message).toBe(WORLD_READ_ONLY_MESSAGE);
    await addCharacter(b.slug, "Kept").expect(201);
    await addCharacter(old.slug, "Grandfathered").expect(201);
    expect(emails).toHaveLength(1);
  });

  describe("a notice whose email was never tried", () => {
    beforeEach(async () => {
      await proOwnerWithFourWorlds();
      await stripeSays("canceled");
      emails = [];
    });

    it("is emailed by the hourly check", async () => {
      now = new Date(LAUNCH.getTime() + 60 * 60_000);

      await planLimits.reconcileAll();

      expect(emails).toEqual([
        expect.objectContaining({
          kind: "PLAN_LIMIT_NOTICE",
          periodKey: `${userId}:2027-01-01T12:00:00.000Z`,
          text: expect.stringContaining(
            "you have 3 worlds created since billing started",
          ),
        }),
      ]);
    });

    it("is left alone while the email may still be on its way", async () => {
      now = new Date(LAUNCH.getTime() + 5 * 60_000);
      await planLimits.reconcileAll();
      expect(emails).toEqual([]);
    });

    it("is not emailed again once a try is recorded", async () => {
      await prisma.outboundEmail.create({
        data: {
          kind: "PLAN_LIMIT_NOTICE",
          periodKey: `${userId}:2027-01-01T12:00:00.000Z`,
          recipientCount: 1,
          subject: "Choose the Loreum world you keep editing",
          status: "SENT",
        },
      });
      now = new Date(LAUNCH.getTime() + 60 * 60_000);
      await planLimits.reconcileAll();
      expect(emails).toEqual([]);
    });
  });

  it("keeps the most recently changed world editable when the owner never chooses", async () => {
    const { a, b } = await proOwnerWithFourWorlds();
    await api("patch", `/projects/${a.slug}`)
      .send({ description: "Touched last" })
      .expect(200);
    await stripeSays("canceled");

    now = new Date(LAUNCH.getTime() + 31 * DAY_MS);
    await planLimits.reconcileAll();

    expect(await readOnlyWorlds()).toEqual(["B", "C"]);
    expect((await overLimit()).keptProjectId).toBe(a.id);
    await addCharacter(b.slug, "Blocked").expect(403);
  });

  it("lets the owner move their one editable world after the deadline", async () => {
    const { a, b } = await proOwnerWithFourWorlds();
    await stripeSays("canceled");
    await api("put", "/billing/kept-world").send({ projectId: a.id });
    now = new Date(LAUNCH.getTime() + 31 * DAY_MS);
    await planLimits.reconcileAll();

    await api("put", "/billing/kept-world")
      .send({ projectId: b.id })
      .expect(200);

    expect(await readOnlyWorlds()).toEqual(["A", "C"]);
  });

  it("lets the owner move their one editable world again only after 30 days", async () => {
    const { a, b } = await proOwnerWithFourWorlds();
    await stripeSays("canceled");
    await keep(a).expect(200);
    now = daysAfterLaunch(31);
    await planLimits.reconcileAll();
    expect((await overLimit()).nextChoiceAt).toBeNull();
    await keep(b).expect(200);

    const refused = await keep(a).expect(409);

    expect(refused.body.message).toBe(
      "You can choose another world on March 3, 2027.",
    );
    expect(await readOnlyWorlds()).toEqual(["A", "C"]);
    expect((await overLimit()).nextChoiceAt).toBe("2027-03-03T12:00:00.000Z");
    // Keeping the same world is no move.
    await keep(b).expect(200);

    now = daysAfterLaunch(61);
    expect((await overLimit()).nextChoiceAt).toBeNull();
    await keep(a).expect(200);
    expect(await readOnlyWorlds()).toEqual(["B", "C"]);
  });

  it("lets the owner choose again at once when they deleted the world they moved to", async () => {
    const { a, b } = await proOwnerWithFourWorlds();
    await createWorld("D");
    await stripeSays("canceled");
    await keep(a).expect(200);
    now = daysAfterLaunch(31);
    await planLimits.reconcileAll();
    await keep(b).expect(200);

    await deleteWorld(b).expect(204);

    await keep(a).expect(200);
    expect(await readOnlyWorlds()).toEqual(["C", "D"]);
  });

  describe("a plan that ends again soon after it came back", () => {
    it("makes the worlds read-only at once when the 30 days are used up", async () => {
      const { b } = await proOwnerWithFourWorlds();
      await stripeSays("canceled");
      await keep(b).expect(200);
      now = daysAfterLaunch(31);
      await planLimits.reconcileAll();
      await stripeSays("active");
      expect(await readOnlyWorlds()).toEqual([]);
      emails = [];

      now = daysAfterLaunch(61);
      await stripeSays("canceled");

      expect(await readOnlyWorlds()).toEqual(["A", "C"]);
      expect(emails.map((email) => email.text)).toEqual([
        "Your Loreum plan now includes 1 world, and you have 3 worlds created since billing started. Worlds you made before then are not affected.\n\n" +
          "Your other worlds are read-only now. Your account page shows which one you keep editing: http://localhost:3020/account#plan\n\n" +
          "None of your worlds is deleted: you can still open and export every one, and upgrading to Pro makes them all editable again.",
      ]);
    });

    it("gives the days that were left", async () => {
      await proOwnerWithFourWorlds();
      await stripeSays("canceled");
      now = daysAfterLaunch(10);
      await stripeSays("active");

      now = daysAfterLaunch(40);
      await stripeSays("canceled");

      expect((await overLimit()).readOnlyAfter).toBe(
        daysAfterLaunch(60).toISOString(),
      );
      expect(await readOnlyWorlds()).toEqual([]);
    });

    it("keeps the 30 days between moves of the editable world", async () => {
      const { a, b } = await proOwnerWithFourWorlds();
      await stripeSays("canceled");
      await keep(a).expect(200);
      now = daysAfterLaunch(31);
      await planLimits.reconcileAll();
      await keep(b).expect(200);
      await stripeSays("active");
      now = daysAfterLaunch(33);
      await stripeSays("canceled");

      await keep(a).expect(409);

      expect(await readOnlyWorlds()).toEqual(["A", "C"]);
    });

    it("gives 30 days again once a plan covered the worlds for 90 days", async () => {
      const { b } = await proOwnerWithFourWorlds();
      await stripeSays("canceled");
      await keep(b).expect(200);
      now = daysAfterLaunch(31);
      await planLimits.reconcileAll();
      await stripeSays("active");

      now = daysAfterLaunch(121);
      await stripeSays("canceled");

      expect(await overLimit()).toMatchObject({
        readOnlyAfter: daysAfterLaunch(151).toISOString(),
        keptProjectId: null,
      });
      expect(await readOnlyWorlds()).toEqual([]);
    });
  });

  it("makes every world editable again and ends the notice when the owner upgrades", async () => {
    await proOwnerWithFourWorlds();
    await stripeSays("canceled");
    now = new Date(LAUNCH.getTime() + 31 * DAY_MS);
    await planLimits.reconcileAll();

    await stripeSays("active");

    expect(await readOnlyWorlds()).toEqual([]);
    expect(await overLimit()).toBeNull();
  });

  it("ends the notice once deleting worlds brings the account within its limit", async () => {
    const { a, b } = await proOwnerWithFourWorlds();
    await stripeSays("canceled");
    now = new Date(LAUNCH.getTime() + 31 * DAY_MS);
    await planLimits.reconcileAll();

    await request(app.getHttpServer())
      .delete(`/v1/projects/${a.slug}`)
      .set("Cookie", cookie)
      .set("x-csrf-token", csrfToken)
      .expect(204);
    await request(app.getHttpServer())
      .delete(`/v1/projects/${b.slug}`)
      .set("Cookie", cookie)
      .set("x-csrf-token", csrfToken)
      .expect(204);

    expect(await readOnlyWorlds()).toEqual([]);
    expect(await overLimit()).toBeNull();
  });

  it("gives no notice to an account whose worlds all predate billing", async () => {
    await grandfatheredWorld("One");
    await grandfatheredWorld("Two");
    await grandfatheredWorld("Three");
    await stripeSays("active");

    await stripeSays("canceled");
    now = new Date(LAUNCH.getTime() + 60 * DAY_MS);
    await planLimits.reconcileAll();

    expect(await overLimit()).toBeNull();
    expect(await readOnlyWorlds()).toEqual([]);
    expect(emails).toEqual([]);
  });

  it("lets a Free account with grandfathered worlds create one more world, and no second", async () => {
    await grandfatheredWorld("One");
    await grandfatheredWorld("Two");

    await createWorld("New");
    const res = await api("post", "/projects").send({ name: "Another" });

    expect(res.status).toBe(403);
    expect(res.body.message).toBe(
      "Your plan allows 1 project. Upgrade to create more.",
    );
  });

  it("reports Free's allowance of new worlds without counting worlds made before billing", async () => {
    async function allowance() {
      const res = await api("get", "/billing/me").expect(200);
      return res.body.worldAllowance;
    }
    await grandfatheredWorld("One");
    expect(await allowance()).toEqual({ limit: 1, used: 0 });

    await createWorld("Two");

    expect(await allowance()).toEqual({ limit: 1, used: 1 });
  });

  it("reports no allowance on Pro or while billing is off", async () => {
    await stripeSays("active");
    const pro = await api("get", "/billing/me").expect(200);
    delete process.env.BILLING_ENABLED;
    const off = await api("get", "/billing/me").expect(200);

    expect([pro.body.worldAllowance, off.body.worldAllowance]).toEqual([
      null,
      null,
    ]);
  });

  it("lets a Free account without a subscription row create exactly one world from parallel requests", async () => {
    const statuses = await Promise.all([
      ...["A", "B", "C"].map(async (name) => {
        const res = await api("post", "/projects").send({ name });
        return res.status;
      }),
      ...["D", "E"].map(async (name) => {
        const res = await api("post", "/templates/fantasy-novel/worlds").send({
          name,
        });
        return res.status;
      }),
    ]);

    expect([...statuses].sort((a, b) => a - b)).toEqual([
      201, 403, 403, 403, 403,
    ]);
    expect(await prisma.project.count()).toBe(1);
    expect(await prisma.subscription.count()).toBe(0);
  });

  it("gives the notice to an account without a subscription row that has more counted worlds than Free allows", async () => {
    // Two worlds the limit missed, as a race before the limit was checked
    // under the account's lock could leave them.
    const a = await prisma.project.create({
      data: { name: "A", slug: "a", ownerId: userId },
    });
    const b = await prisma.project.create({
      data: { name: "B", slug: "b", ownerId: userId },
    });

    expect(await planLimits.reconcileAll()).toBe(1);

    expect(await overLimit()).toEqual({
      since: "2027-01-01T12:00:00.000Z",
      readOnlyAfter: "2027-01-31T12:00:00.000Z",
      maxProjects: 1,
      keptProjectId: null,
      nextChoiceAt: null,
      worlds: expect.arrayContaining([
        { id: a.id, name: "A", slug: "a", readOnly: false },
        { id: b.id, name: "B", slug: "b", readOnly: false },
      ]),
    });
    expect(emails.map((email) => [email.kind, email.to])).toEqual([
      ["PLAN_LIMIT_NOTICE", ["owner@example.test"]],
    ]);
  });

  it("leaves an account without a subscription row and within Free alone", async () => {
    await createWorld("Only");
    await grandfatheredWorld("Old");

    expect(await planLimits.reconcileAll()).toBe(0);

    expect(await overLimit()).toBeNull();
    expect(await prisma.subscription.count()).toBe(0);
  });

  describe("when billing first starts", () => {
    /** Another account on a plan nobody pays Stripe for. */
    async function unpaidPlan() {
      const { user } = await createAuthenticatedUser(prisma, module, {
        email: "ravi@example.test",
      });
      await prisma.subscription.create({
        data: { userId: user.id, plan: "PRO", status: "ACTIVE" },
      });
      return user.id;
    }

    it("refuses to start while an account has a paid plan without a Stripe subscription", async () => {
      const id = await unpaidPlan();

      await expect(planLimits.onApplicationBootstrap()).rejects.toThrow(
        `1 account has a paid plan without a Stripe subscription: ${id}.`,
      );

      expect(await prisma.billingStart.count()).toBe(0);
    });

    it("refuses when the account's complimentary plan is a lower one", async () => {
      const id = await unpaidPlan();
      await prisma.subscription.update({
        where: { userId: id },
        data: { plan: "TEAM" },
      });
      await prisma.complimentaryPlan.create({
        data: { userId: id, plan: "PRO" },
      });

      await expect(planLimits.onApplicationBootstrap()).rejects.toThrow(id);
    });

    it("starts when a complimentary plan covers the account, or its plan ended", async () => {
      const id = await unpaidPlan();
      await prisma.complimentaryPlan.create({
        data: { userId: id, plan: "PRO" },
      });
      await prisma.subscription.create({
        data: { userId, plan: "PRO", status: "CANCELED" },
      });

      await planLimits.onApplicationBootstrap();

      expect(await prisma.billingStart.count()).toBe(1);
    });

    it("starts again without the check, which only the first start makes", async () => {
      await planLimits.recordBillingStart();
      await unpaidPlan();

      await expect(
        planLimits.onApplicationBootstrap(),
      ).resolves.toBeUndefined();
    });

    it("grandfathers every world that exists, including ones the previous release made with the column's default", async () => {
      // Inserted the way a release that predates the grandfathered column
      // inserts a world during the deploy: without setting it.
      await prisma.project.create({
        data: { name: "Deploy window", slug: "deploy-window", ownerId: userId },
      });

      await planLimits.recordBillingStart();

      expect(
        await prisma.project.findMany({
          select: { name: true, grandfathered: true },
        }),
      ).toEqual([{ name: "Deploy window", grandfathered: true }]);
      expect(await prisma.billingStart.count()).toBe(1);
    });

    it("leaves worlds created after billing started counted when the API starts again", async () => {
      await planLimits.recordBillingStart();
      await createWorld("After launch");

      await planLimits.recordBillingStart();

      expect(
        await prisma.project.findMany({
          select: { name: true, grandfathered: true },
        }),
      ).toEqual([{ name: "After launch", grandfathered: false }]);
    });
  });

  it("counts a world created from a template against the world limit", async () => {
    await grandfatheredWorld("Old");

    await api("post", "/templates/fantasy-novel/worlds")
      .send({ name: "From a template" })
      .expect(201);
    const res = await api("post", "/projects").send({ name: "Another" });

    expect(res.status).toBe(403);
    expect(res.body.message).toBe(
      "Your plan allows 1 project. Upgrade to create more.",
    );
    expect(
      await prisma.project.findMany({
        select: { name: true, grandfathered: true },
        orderBy: { name: "asc" },
      }),
    ).toEqual([
      { name: "From a template", grandfathered: false },
      { name: "Old", grandfathered: true },
    ]);
  });

  it("refuses a template world past the world limit and creates nothing", async () => {
    await createWorld("New");

    const res = await api("post", "/templates/fantasy-novel/worlds").send({
      name: "One too many",
    });

    expect(res.status).toBe(403);
    expect(res.body.message).toBe(
      "Your plan allows 1 project. Upgrade to create more.",
    );
    expect(await prisma.project.findMany({ select: { name: true } })).toEqual([
      { name: "New" },
    ]);
  });

  it("keeps a template world made while billing is off outside the limit", async () => {
    delete process.env.BILLING_ENABLED;
    await api("post", "/templates/fantasy-novel/worlds")
      .send({ name: "Before launch" })
      .expect(201);
    process.env.BILLING_ENABLED = "true";

    await createWorld("After launch");

    expect(
      await prisma.project.findMany({
        select: { name: true, grandfathered: true },
        orderBy: { name: "asc" },
      }),
    ).toEqual([
      { name: "After launch", grandfathered: false },
      { name: "Before launch", grandfathered: true },
    ]);
  });

  it("refuses the choice of a grandfathered world, which is always editable", async () => {
    const { old } = await proOwnerWithFourWorlds();
    await stripeSays("canceled");

    const res = await api("put", "/billing/kept-world")
      .send({ projectId: old.id })
      .expect(400);

    expect(res.body.message).toBe(
      "This world was created before billing started and stays editable on every plan; choose one of your other worlds.",
    );
  });

  describe("a read-only world", () => {
    let world: { id: string; slug: string };
    let entryId: string;

    beforeEach(async () => {
      const { a, b } = await proOwnerWithFourWorlds();
      world = a;
      const created = await addCharacter(a.slug, "Before").expect(201);
      ({ id: entryId } = await prisma.ledgerEntry.findFirstOrThrow({
        where: { projectId: a.id, targetId: created.body.id },
        select: { id: true },
      }));
      await stripeSays("canceled");
      await api("put", "/billing/kept-world").send({ projectId: b.id });
      now = new Date(LAUNCH.getTime() + 31 * DAY_MS);
      await planLimits.reconcileAll();
    });

    it("refuses undo", async () => {
      const res = await api(
        "post",
        `/projects/${world.slug}/history/${entryId}/undo`,
      ).expect(403);
      expect(res.body.message).toBe(WORLD_READ_ONLY_MESSAGE);
    });

    it("refuses a change to a plain setting such as its theme", async () => {
      await api("patch", `/projects/${world.slug}`)
        .send({ theme: "fantasy" })
        .expect(403);
    });

    it("can be made private, and not opened up again", async () => {
      const change = (body: object) =>
        api("patch", `/projects/${world.slug}`).send(body);
      await prisma.project.update({
        where: { id: world.id },
        data: { visibility: "PUBLIC" },
      });

      const mixed = await change({
        visibility: "PRIVATE",
        name: "Renamed",
      }).expect(403);
      expect(mixed.body.message).toBe(WORLD_READ_ONLY_MESSAGE);
      await change({ visibility: "UNLISTED" }).expect(200);
      await change({ visibility: "PUBLIC" }).expect(403);
      await change({ visibility: "PRIVATE" }).expect(200);
      await change({ visibility: "UNLISTED" }).expect(403);

      expect(
        await prisma.project.findUniqueOrThrow({
          where: { id: world.id },
          select: { visibility: true, name: true },
        }),
      ).toEqual({ visibility: "PRIVATE", name: "A" });
    });

    it("refuses image uploads", async () => {
      const res = await api("post", `/projects/${world.slug}/images`)
        .attach("file", PNG, { filename: "p.png", contentType: "image/png" })
        .expect(403);
      expect(res.body.message).toBe(WORLD_READ_ONLY_MESSAGE);
      expect(await prisma.image.count()).toBe(0);
    });

    it("refuses writes through MCP and still answers reads", async () => {
      const key = await module.get(ApiKeysService).create(world.id, userId, {
        name: "agent",
        permissions: "READ_WRITE",
      });
      const mcp = new TestMcpClient(app, `/v1/mcp/${world.slug}`, key.key);

      const write = await mcp.call("entities", {
        create: [{ type: "CHARACTER", name: "From an agent" }],
      });
      const read = await mcp.call("list_entities", {});

      expect([write.ok, write.data]).toEqual([
        false,
        {
          error: `create[0] failed, so nothing was saved: ${WORLD_READ_ONLY_MESSAGE}`,
          failed: { list: "create", index: 0 },
        },
      ]);
      expect(read.ok).toBe(true);
    });

    it("can still be read in the workspace", async () => {
      const res = await api("get", `/projects/${world.slug}`).expect(200);
      expect(res.body.readOnlySince).toBe("2027-02-01T12:00:00.000Z");
    });
  });
});
