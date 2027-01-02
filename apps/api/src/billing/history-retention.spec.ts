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
import type { Plan } from "../../generated/prisma/client";
import { AuditLedgerService } from "../audit/audit-ledger.service";
import { Clock } from "../common/clock";
import type { OutgoingMessage } from "../mail/outbound-mail";
import { PrismaService } from "../prisma/prisma.service";
import { MaintenanceProcessor } from "../queue/processors/maintenance.processor";
import {
  cleanDatabase,
  createAuthenticatedUser,
  createTestApp,
} from "../test/helpers";
import { PlanLimitsService } from "./plan-limits.service";

const DAY_MS = 24 * 60 * 60 * 1000;

// Free keeps 7 days of history and at least 100 changes, Pro 30 days and
// 1,000. With billing off everyone has Team's 60 days and 5,000.
describe("Change history when a plan keeps less of it (integration)", () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let module: TestingModule;
  let ledger: AuditLedgerService;
  let planLimits: PlanLimitsService;
  let cookie: string;
  let csrfToken: string;
  let userId: string;
  let projectId: string;
  let projectSlug: string;
  let start: Date;
  let now: Date;
  let emails: OutgoingMessage[];

  beforeAll(async () => {
    ({ app, prisma, module } = await createTestApp());
    ledger = module.get(AuditLedgerService);
    planLimits = module.get(PlanLimitsService);
    module.get(EventEmitter2).on("email.send", (message: OutgoingMessage) => {
      emails.push(message);
    });
  });

  afterAll(async () => {
    delete process.env.BILLING_ENABLED;
    await cleanDatabase(prisma);
    await app.close();
  });

  beforeEach(async () => {
    delete process.env.BILLING_ENABLED;
    await cleanDatabase(prisma);
    const auth = await createAuthenticatedUser(prisma, module, {
      email: "owner@example.test",
    });
    cookie = auth.cookie;
    csrfToken = auth.csrfToken;
    userId = auth.user.id;
    const world = await prisma.project.create({
      data: {
        name: "Saltmere",
        slug: "saltmere",
        ownerId: userId,
        grandfathered: true,
      },
    });
    projectId = world.id;
    projectSlug = world.slug;
    emails = [];
    start = new Date();
    now = start;
    vi.spyOn(module.get(Clock), "now").mockImplementation(() => now);
    process.env.BILLING_ENABLED = "true";
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  /** `count` changes to the world, the newest of them `ageDays` old. */
  async function changes(count: number, ageDays: number) {
    const newest = Date.now() - ageDays * DAY_MS;
    await prisma.ledgerEntry.createMany({
      data: Array.from({ length: count }, (_, i) => ({
        projectId,
        createdAt: new Date(newest - i * 1000),
        operation: "UPDATE" as const,
        targetModel: "Entity",
        targetId: `${ageDays}-days-${i}`,
        actorType: "user",
        actorId: userId,
      })),
    });
  }

  function daysLater(days: number) {
    now = new Date(start.getTime() + days * DAY_MS);
  }

  function inDays(days: number) {
    return new Date(start.getTime() + days * DAY_MS).toISOString();
  }

  function longDate(iso: string) {
    return new Date(iso).toLocaleDateString("en-US", {
      year: "numeric",
      month: "long",
      day: "numeric",
      timeZone: "UTC",
    });
  }

  /** The plan the account pays for becomes `plan`, as after Stripe's event. */
  async function plan(plan: Plan) {
    const data = {
      plan,
      status: plan === "FREE" ? ("CANCELED" as const) : ("ACTIVE" as const),
    };
    await prisma.subscription.upsert({
      where: { userId },
      create: { userId, ...data },
      update: data,
    });
    await planLimits.reconcile(userId);
  }

  async function startBilling() {
    await prisma.billingStart.create({ data: { startedAt: start } });
    await planLimits.reconcileAll();
  }

  /** How many changes are left after the nightly job. */
  async function leftAfterNightlyPrune() {
    await module
      .get(MaintenanceProcessor)
      .process({ name: "history-prune", id: "job_1" } as Job);
    return prisma.ledgerEntry.count({ where: { projectId } });
  }

  async function historyCut() {
    const res = await request(app.getHttpServer())
      .get("/v1/billing/me")
      .set("Cookie", cookie)
      .expect(200);
    return res.body.historyCut;
  }

  const historyEmails = () =>
    emails.filter(({ kind }) => kind === "HISTORY_LIMIT_NOTICE");

  describe("when billing starts", () => {
    it("keeps a Free account's history for 30 days and tells its owner when it goes", async () => {
      await changes(150, 20);

      await startBilling();

      expect((await ledger.findByProject(projectId)).total).toBe(150);
      expect(await leftAfterNightlyPrune()).toBe(150);
      expect(await historyCut()).toEqual({
        deleteAfter: inDays(30),
        keepsDays: 7,
        keepsChanges: 100,
      });
      expect(historyEmails()).toEqual([
        {
          kind: "HISTORY_LIMIT_NOTICE",
          periodKey: `${userId}:history:${inDays(30)}`,
          idempotencyKey: `${userId}:history:${inDays(30)}`,
          to: ["owner@example.test"],
          subject: `Your worlds are safe, but their older change history will be deleted on ${longDate(inDays(30))}`,
          text: [
            "You're getting this email because Loreum now has paid plans. Until now, every account kept a longer change history for free. Your account is on the Free plan, which keeps 7 days of change history.",
            "Change history is the list of past edits in a world. You use it to see what changed and to undo it. Everything in your worlds stays exactly as it is now.",
            "Worlds with older history:\nSaltmere",
            `On ${longDate(inDays(30))}, history older than 7 days is deleted. Each world always keeps at least its newest 100 changes.`,
            "You don't need to do anything. If you want to keep more history, you can choose a bigger plan before then: http://localhost:3020/account#plan",
          ].join("\n\n"),
        },
      ]);

      daysLater(30);
      expect(await leftAfterNightlyPrune()).toBe(100);
      await planLimits.reconcileAll();
      expect(await historyCut()).toBeNull();
      expect(historyEmails()).toHaveLength(1);
    });

    it("keeps the history when the owner changes the world meanwhile", async () => {
      await changes(150, 20);
      await startBilling();
      const prune = vi.spyOn(ledger, "pruneForProject");

      await request(app.getHttpServer())
        .post(`/v1/projects/${projectSlug}/tags`)
        .set("Cookie", cookie)
        .set("x-csrf-token", csrfToken)
        .send({ name: "harbour" })
        .expect(201);

      expect(prune).toHaveBeenCalledWith(projectId);
      expect(await prune.mock.results[0]!.value).toBe(0);
      expect(await prisma.ledgerEntry.count({ where: { projectId } })).toBe(
        151,
      );
    });

    it("keeps the history before the first hourly check has run", async () => {
      await changes(150, 20);
      await prisma.billingStart.create({ data: { startedAt: start } });

      expect(await leftAfterNightlyPrune()).toBe(150);
    });

    it("says nothing to an owner who loses no history", async () => {
      await changes(90, 20);

      await startBilling();

      expect(historyEmails()).toEqual([]);
      expect(await historyCut()).toBeNull();
    });

    it("tells an owner whose history grows past what the plan keeps later", async () => {
      await changes(90, 20);
      await startBilling();
      await changes(30, 1);

      daysLater(3);
      await planLimits.reconcileAll();

      expect(historyEmails().map(({ periodKey }) => periodKey)).toEqual([
        `${userId}:history:${inDays(30)}`,
      ]);
    });
  });

  describe("when a plan ends", () => {
    it("keeps the plan's history for 30 days, then the lower plan's", async () => {
      await plan("PRO");
      await changes(150, 20);

      daysLater(5);
      await plan("FREE");

      expect(await historyCut()).toEqual({
        deleteAfter: inDays(35),
        keepsDays: 7,
        keepsChanges: 100,
      });
      expect(historyEmails()).toHaveLength(1);
      daysLater(34);
      expect(await leftAfterNightlyPrune()).toBe(150);
      daysLater(35);
      expect(await leftAfterNightlyPrune()).toBe(100);
    });

    it("tells the owner that their plan changed, and names only the worlds that lose history", async () => {
      await prisma.project.create({
        data: { name: "Quiet Isle", slug: "quiet-isle", ownerId: userId },
      });
      await plan("PRO");
      await changes(150, 20);

      await plan("FREE");

      expect(historyEmails().map(({ text }) => text)).toEqual([
        [
          "You're getting this email because your Loreum plan changed. Your account is now on the Free plan, which keeps 7 days of change history.",
          "Change history is the list of past edits in a world. You use it to see what changed and to undo it. Everything in your worlds stays exactly as it is now.",
          "Worlds with older history:\nSaltmere",
          `On ${longDate(inDays(30))}, history older than 7 days is deleted. Each world always keeps at least its newest 100 changes.`,
          "You don't need to do anything. If you want to keep more history, you can choose a bigger plan before then: http://localhost:3020/account#plan",
        ].join("\n\n"),
      ]);
    });

    it("keeps it before the end of the plan has been processed", async () => {
      await plan("PRO");
      await changes(150, 20);

      await prisma.subscription.update({
        where: { userId },
        data: { status: "CANCELED" },
      });

      expect(await leftAfterNightlyPrune()).toBe(150);
    });

    it("keeps it when a complimentary plan reaches its end date", async () => {
      await prisma.complimentaryPlan.create({
        data: { userId, plan: "PRO", endsAt: new Date(inDays(10)) },
      });
      await planLimits.reconcileAll();
      await changes(150, 20);

      daysLater(11);
      expect(await leftAfterNightlyPrune()).toBe(150);
      await module
        .get(MaintenanceProcessor)
        .process({ name: "plan-limits", id: "job_1" } as Job);

      expect((await historyCut()).deleteAfter).toBe(inDays(41));
      expect(await leftAfterNightlyPrune()).toBe(150);
    });

    it("keeps everything when the plan comes back in time", async () => {
      await plan("PRO");
      await changes(150, 20);
      await plan("FREE");

      daysLater(20);
      await plan("PRO");

      expect(await historyCut()).toBeNull();
      daysLater(40);
      expect(await leftAfterNightlyPrune()).toBe(150);
    });

    it("gives a plan that ends again soon only the days that were left", async () => {
      await plan("PRO");
      await changes(150, 20);
      await plan("FREE");
      daysLater(20);
      await plan("PRO");

      daysLater(50);
      await plan("FREE");
      expect((await historyCut()).deleteAfter).toBe(inDays(60));
      daysLater(55);
      await plan("PRO");
      daysLater(150);
      await plan("FREE");

      expect((await historyCut()).deleteAfter).toBe(inDays(180));
    });

    it("gives the whole 30 days to an owner who was never told of a date", async () => {
      await plan("PRO");
      await plan("FREE");
      daysLater(29);
      await plan("PRO");
      await changes(150, 20);

      daysLater(31);
      await plan("FREE");

      expect((await historyCut()).deleteAfter).toBe(inDays(61));
    });

    it("starts 30 days again when the plan drops further than announced", async () => {
      await plan("TEAM");
      await changes(1_100, 40);
      await plan("PRO");
      expect((await historyCut()).deleteAfter).toBe(inDays(30));

      daysLater(20);
      await plan("FREE");

      expect(await historyCut()).toEqual({
        deleteAfter: inDays(50),
        keepsDays: 7,
        keepsChanges: 100,
      });
      daysLater(49);
      expect(await leftAfterNightlyPrune()).toBe(1_100);
      daysLater(50);
      expect(await leftAfterNightlyPrune()).toBe(100);
    });
  });

  it("emails the owner from the hourly check when the first email was never queued", async () => {
    await changes(150, 20);
    await startBilling();
    emails = [];

    await planLimits.reconcileAll();
    expect(historyEmails()).toHaveLength(1);

    await prisma.outboundEmail.create({
      data: {
        kind: "HISTORY_LIMIT_NOTICE",
        periodKey: `${userId}:history:${inDays(30)}`,
        recipientCount: 1,
        subject: "Older change history will be deleted",
        status: "SENT",
      },
    });
    emails = [];
    await planLimits.reconcileAll();
    expect(historyEmails()).toEqual([]);
  });
});
