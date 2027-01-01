import { describe, it, expect, beforeAll, afterAll, beforeEach } from "vitest";
import request from "supertest";
import { INestApplication } from "@nestjs/common";
import { TestingModule } from "@nestjs/testing";
import { PrismaService } from "../prisma/prisma.service";
import { AuditLedgerService } from "./audit-ledger.service";
import {
  createTestApp,
  createAuthenticatedUser,
  cleanDatabase,
} from "../test/helpers";

const DAY_MS = 24 * 60 * 60 * 1000;

// Free plan: 7-day window, always keeps the newest 100, never more than 2,000.
describe("Change history retention on the Free plan (integration)", () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let module: TestingModule;
  let ledger: AuditLedgerService;
  let authCookie: string;
  let csrfToken: string;
  let projectSlug: string;
  let projectId: string;
  let userId: string;

  beforeAll(async () => {
    ({ app, prisma, module } = await createTestApp());
    ledger = module.get(AuditLedgerService);
  });

  afterAll(async () => {
    delete process.env.BILLING_ENABLED;
    await cleanDatabase(prisma);
    await app.close();
  });

  beforeEach(async () => {
    delete process.env.BILLING_ENABLED;
    await cleanDatabase(prisma);
    const auth = await createAuthenticatedUser(prisma, module);
    authCookie = auth.cookie;
    csrfToken = auth.csrfToken;
    userId = auth.user.id;
    const res = await request(app.getHttpServer())
      .post("/v1/projects")
      .set("Cookie", authCookie)
      .set("x-csrf-token", csrfToken)
      .send({ name: "Retention World" })
      .expect(201);
    projectSlug = res.body.slug;
    projectId = res.body.id;
    // Creating the project wrote history; start each case from none.
    await prisma.ledgerEntry.deleteMany({ where: { projectId } });
    // With billing on and no subscription, the owner is on Free.
    process.env.BILLING_ENABLED = "true";
  });

  /** Inserts `count` entries, one second apart, the newest `ageDays` old. */
  async function seed(count: number, ageDays: number, label: string) {
    const newest = Date.now() - ageDays * DAY_MS;
    await prisma.ledgerEntry.createMany({
      data: Array.from({ length: count }, (_, i) => ({
        projectId,
        createdAt: new Date(newest - i * 1000),
        operation: "UPDATE" as const,
        targetModel: "Entity",
        targetId: `${label}-${i}`,
        actorType: "user",
        actorId: userId,
      })),
    });
  }

  it("keeps all of a quiet project's history, however old", async () => {
    await seed(50, 90, "old");

    const { total } = await ledger.findByProject(projectId);
    const pruned = await ledger.pruneForProject(projectId);

    expect(total).toBe(50);
    expect(pruned).toBe(0);
    expect(await prisma.ledgerEntry.count({ where: { projectId } })).toBe(50);
  });

  it("trims entries outside the window down to the newest 100", async () => {
    await seed(10, 0, "recent");
    await seed(150, 30, "old");

    const { entries, total } = await ledger.findByProject(projectId, {
      limit: 200,
    });
    const pruned = await ledger.pruneForProject(projectId);

    expect(total).toBe(100);
    expect(entries.filter((e) => e.targetId.startsWith("recent"))).toHaveLength(
      10,
    );
    // The newest 90 of the old entries are kept: old-0 through old-89.
    const keptOld = entries
      .filter((e) => e.targetId.startsWith("old"))
      .map((e) => Number(e.targetId.split("-")[1]))
      .sort((a, b) => a - b);
    expect(keptOld).toEqual(Array.from({ length: 90 }, (_, i) => i));
    expect(pruned).toBe(60);
    expect(await prisma.ledgerEntry.count({ where: { projectId } })).toBe(100);
  });

  it("keeps an entry that automatic saves extended after the oldest kept change", async () => {
    await seed(110, 0, "recent");
    const minutesAgo = (minutes: number) =>
      new Date(Date.now() - minutes * 60_000);
    const sitting = (targetId: string, lastChangedAt: Date) => ({
      projectId,
      operation: "UPDATE" as const,
      targetModel: "LoreArticle",
      targetId,
      actorType: "user",
      actorId: userId,
      createdAt: minutesAgo(8 * 24 * 60),
      sittingOpenedAt: minutesAgo(8 * 24 * 60),
      lastChangedAt,
    });
    await prisma.ledgerEntry.createMany({
      data: [
        sitting("went-on", minutesAgo(1)),
        sitting("ended", minutesAgo(8 * 24 * 60 - 200)),
      ],
    });

    const { entries } = await ledger.findByProject(projectId, { limit: 200 });
    const pruned = await ledger.pruneForProject(projectId);

    const kept = (targetIds: string[]) =>
      targetIds.filter((targetId) => !targetId.startsWith("recent"));
    expect(entries).toHaveLength(111);
    expect(kept(entries.map((entry) => entry.targetId))).toEqual(["went-on"]);
    expect(pruned).toBe(1);
    const left = await prisma.ledgerEntry.findMany({ where: { projectId } });
    expect(kept(left.map((entry) => entry.targetId))).toEqual(["went-on"]);
  });

  it("keeps everything inside the window when that is more than 100", async () => {
    await seed(300, 1, "week");
    await seed(40, 20, "old");

    const { total } = await ledger.findByProject(projectId);

    expect(total).toBe(300);
    expect(await ledger.pruneForProject(projectId)).toBe(40);
  });

  it("caps history at 2,000 entries even inside the window", async () => {
    await seed(2_050, 0, "bulk");

    const { total } = await ledger.findByProject(projectId);
    const pruned = await ledger.pruneForProject(projectId);

    expect(total).toBe(2_000);
    expect(pruned).toBe(50);
  });

  it("refuses to undo or show an entry the plan no longer keeps", async () => {
    await seed(150, 30, "old");
    const expired = await prisma.ledgerEntry.findFirstOrThrow({
      where: { projectId, targetId: "old-149" },
    });

    await request(app.getHttpServer())
      .get(`/v1/projects/${projectSlug}/history/${expired.id}`)
      .set("Cookie", authCookie)
      .set("x-csrf-token", csrfToken)
      .expect(404);
    await request(app.getHttpServer())
      .post(`/v1/projects/${projectSlug}/history/${expired.id}/undo`)
      .set("Cookie", authCookie)
      .set("x-csrf-token", csrfToken)
      .expect(404);
  });

  it("trims an idle project in the nightly run and leaves a quiet one alone", async () => {
    await seed(150, 30, "old");
    // Free allows one project through the API, so the second is made directly.
    const { id: quietId } = await prisma.project.create({
      data: { name: "Quiet World", slug: "quiet-world", ownerId: userId },
    });
    await prisma.ledgerEntry.createMany({
      data: Array.from({ length: 20 }, (_, i) => ({
        projectId: quietId,
        createdAt: new Date(Date.now() - 200 * DAY_MS - i * 1000),
        operation: "UPDATE" as const,
        targetModel: "Entity",
        targetId: `quiet-${i}`,
        actorType: "user",
        actorId: userId,
      })),
    });

    const result = await ledger.pruneAllProjects();

    expect(result).toEqual({ projects: 2, pruned: 50 });
    expect(await prisma.ledgerEntry.count({ where: { projectId } })).toBe(100);
    expect(
      await prisma.ledgerEntry.count({ where: { projectId: quietId } }),
    ).toBe(20);
  });

  it("counts a restore of the world as one entry, and drops all of it together", async () => {
    await seed(98, 0, "after");
    const restored = (i: number) => ({
      projectId,
      createdAt: new Date(Date.now() - DAY_MS - i),
      operation: "UPDATE" as const,
      targetModel: "Entity",
      targetId: `restored-${i}`,
      actorType: "user",
      actorId: userId,
      restoreId: "restore-1",
      operationId: "opener",
    });
    // Inserted oldest first: the opener is the oldest.
    await prisma.ledgerEntry.createMany({
      data: Array.from({ length: 3_000 }, (_, i) => {
        const entry = restored(2_999 - i);
        return i === 0 ? { ...entry, id: "opener", batch: true } : entry;
      }),
    });
    await seed(5, 2, "before");

    const all = await ledger.findByProject(projectId);
    const pruned = await ledger.pruneForProject(projectId);
    // Free keeps 2,000 at most: the restore is first the oldest of them, and
    // then past them.
    await seed(1_901, 0, "later");
    const atLimit = await ledger.pruneForProject(projectId);
    await seed(1, 0, "last");
    const past = await ledger.pruneForProject(projectId);

    // The list has the restore as one item, too.
    expect([all.total, pruned]).toEqual([98 + 1 + 5, 0]);
    expect(atLimit).toBe(5);
    expect(past).toBe(3_000);
  });

  it("keeps the entries that the open preview of a restore needs", async () => {
    await seed(150, 30, "old");
    const { id } = await prisma.worldRestore.create({
      data: {
        projectId,
        status: "READY",
        at: new Date(),
        afterSequence: 0n,
        expiresAt: new Date(Date.now() + DAY_MS),
      },
    });

    const whileOpen = await ledger.pruneForProject(projectId);
    await prisma.worldRestore.update({
      where: { id },
      data: { status: "CANCELED" },
    });
    const afterwards = await ledger.pruneForProject(projectId);

    expect([whileOpen, afterwards]).toEqual([0, 50]);
  });

  it("applies no limit while billing is off", async () => {
    delete process.env.BILLING_ENABLED;
    await seed(150, 70, "old");

    const { total } = await ledger.findByProject(projectId);

    // Ungated accounts get Team: the newest 5,000 are always kept.
    expect(total).toBe(150);
  });

  it("prunes a whole batch when the cutoff falls inside it, so it is never undone in part", async () => {
    await seed(150, 30, "old");
    // A batch of three changes written just older than old-97, so the newest
    // 100 entries (old-0 to old-97 and the batch's last two changes) end
    // inside it: its first entry, which opens it, ranks 101st.
    const after = (
      await prisma.ledgerEntry.findFirstOrThrow({
        where: { projectId, targetId: "old-97" },
        select: { createdAt: true },
      })
    ).createdAt.getTime();
    const batchEntry = (targetId: string, msBeforeOld97: number) => ({
      projectId,
      createdAt: new Date(after - msBeforeOld97),
      operation: "CREATE" as const,
      targetModel: "Tag",
      targetId,
      actorType: "api_key",
      actorId: "key-1",
    });
    const opener = await prisma.ledgerEntry.create({
      data: { ...batchEntry("tag-a", 500), batch: true },
      select: { id: true },
    });
    await prisma.ledgerEntry.update({
      where: { id: opener.id },
      data: { operationId: opener.id },
    });
    await prisma.ledgerEntry.createMany({
      data: [
        { ...batchEntry("tag-b", 400), operationId: opener.id },
        { ...batchEntry("tag-c", 300), operationId: opener.id },
      ],
    });

    const { entries, total } = await ledger.findByProject(projectId, {
      limit: 200,
    });
    const pruned = await ledger.pruneForProject(projectId);

    expect(entries.filter((e) => e.targetModel === "Tag")).toEqual([]);
    expect(total).toBe(98);
    expect(pruned).toBe(55);
    expect(
      await prisma.ledgerEntry.count({
        where: { projectId, targetModel: "Tag" },
      }),
    ).toBe(0);
    expect(
      await prisma.ledgerEntry.count({
        where: { projectId, targetId: { startsWith: "old" } },
      }),
    ).toBe(98);
  });
});
