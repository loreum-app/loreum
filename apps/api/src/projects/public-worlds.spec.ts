import { describe, it, expect, beforeAll, afterAll, beforeEach } from "vitest";
import request from "supertest";
import { INestApplication } from "@nestjs/common";
import { TestingModule } from "@nestjs/testing";
import { PrismaService } from "../prisma/prisma.service";
import {
  createTestApp,
  createAuthenticatedUser,
  cleanDatabase,
} from "../test/helpers";

const DAY_MS = 24 * 60 * 60 * 1000;

describe("Public worlds directory (integration)", () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let module: TestingModule;
  let auth: Awaited<ReturnType<typeof createAuthenticatedUser>>;

  const server = () => app.getHttpServer();

  async function createWorld(
    name: string,
    visibility: "PUBLIC" | "UNLISTED" | "PRIVATE" = "PUBLIC",
    description = `${name} lore`,
  ): Promise<string> {
    const res = await request(server())
      .post("/v1/projects")
      .set("Cookie", auth.cookie)
      .set("x-csrf-token", auth.csrfToken)
      .send({ name, visibility, description })
      .expect(201);
    return res.body.slug as string;
  }

  async function addCharacter(worldSlug: string, name: string) {
    await request(server())
      .post(`/v1/projects/${worldSlug}/entities`)
      .set("Cookie", auth.cookie)
      .set("x-csrf-token", auth.csrfToken)
      .send({ type: "CHARACTER", name })
      .expect(201);
  }

  /** Replaces every world's history with `changes` entries per world slug. */
  async function setHistory(changes: Record<string, Date[]>) {
    await prisma.ledgerEntry.deleteMany({});
    for (const [slug, times] of Object.entries(changes)) {
      const project = await prisma.project.findUniqueOrThrow({
        where: { slug },
      });
      await prisma.ledgerEntry.createMany({
        data: times.map((createdAt, n) => ({
          projectId: project.id,
          createdAt,
          operation: "UPDATE" as const,
          targetModel: "Entity",
          targetId: `entity-${n}`,
          actorType: "user",
          actorId: auth.user.id,
        })),
      });
    }
  }

  const slugsOf = (body: { worlds: { slug: string }[] }) =>
    body.worlds.map((world) => world.slug);

  beforeAll(async () => {
    ({ app, prisma, module } = await createTestApp());
  });

  afterAll(async () => {
    await cleanDatabase(prisma);
    await app.close();
  });

  beforeEach(async () => {
    await cleanDatabase(prisma);
    auth = await createAuthenticatedUser(prisma, module);
  });

  it("lists only public worlds; unlisted and private worlds stay out of the directory", async () => {
    await createWorld("Open Realm");
    await createWorld("Hidden Realm", "UNLISTED");
    await createWorld("Secret Realm", "PRIVATE");

    const res = await request(server()).get("/v1/worlds").expect(200);

    expect(res.body).toEqual({
      worlds: [
        {
          id: expect.any(String),
          name: "Open Realm",
          slug: "open-realm",
          description: "Open Realm lore",
          credit: null,
          recordCount: 0,
          updatedAt: expect.stringMatching(/^\d{4}-\d\d-\d\dT/),
        },
      ],
      nextOffset: null,
    });
  });

  it("keeps unlisted worlds out of directory search results", async () => {
    await createWorld("Open Realm");
    await createWorld("Hidden Realm", "UNLISTED");

    const res = await request(server()).get("/v1/worlds?q=realm").expect(200);

    expect(slugsOf(res.body)).toEqual(["open-realm"]);
  });

  it("searches descriptions and custom credit names, and takes wildcards literally", async () => {
    const credited = await createWorld(
      "Ashen Reach",
      "PUBLIC",
      "Volcanic isles",
    );
    await createWorld("Bright Harbor", "PUBLIC", "A port at 100% tide");
    await request(server())
      .put(`/v1/projects/${credited}/credit`)
      .set("Cookie", auth.cookie)
      .set("x-csrf-token", auth.csrfToken)
      .send({ kind: "CUSTOM", name: "The Ember Guild" })
      .expect(200);

    const byDescription = await request(server())
      .get("/v1/worlds?q=volcanic")
      .expect(200);
    const byCredit = await request(server())
      .get("/v1/worlds?q=ember guild")
      .expect(200);
    const byPercent = await request(server())
      .get(`/v1/worlds?q=${encodeURIComponent("0%")}`)
      .expect(200);
    const byUnderscore = await request(server())
      .get("/v1/worlds?q=_")
      .expect(200);

    expect(slugsOf(byDescription.body)).toEqual(["ashen-reach"]);
    expect(slugsOf(byCredit.body)).toEqual(["ashen-reach"]);
    expect(slugsOf(byPercent.body)).toEqual(["bright-harbor"]);
    expect(slugsOf(byUnderscore.body)).toEqual([]);
  });

  it("lists the most recently changed world first, counting changes to its records", async () => {
    const first = await createWorld("First World");
    await createWorld("Second World");
    await createWorld("Third World");
    await addCharacter(first, "Ada");

    const res = await request(server()).get("/v1/worlds").expect(200);

    expect(slugsOf(res.body)).toEqual([
      "first-world",
      "third-world",
      "second-world",
    ]);
  });

  it("counts the last automatic save of a text as a world's latest change", async () => {
    await createWorld("Long Sitting");
    await createWorld("Single Change");
    const minutesAgo = (minutes: number) =>
      new Date(Date.now() - minutes * 60_000);
    await setHistory({
      "long-sitting": [minutesAgo(180), minutesAgo(200)],
      "single-change": [minutesAgo(90)],
    });
    await prisma.ledgerEntry.updateMany({
      where: { project: { slug: "long-sitting" }, targetId: "entity-1" },
      data: { sittingOpenedAt: minutesAgo(200), lastChangedAt: minutesAgo(5) },
    });
    await prisma.$executeRaw`UPDATE "projects" SET "updatedAt" = ${minutesAgo(300)}`;

    const res = await request(server()).get("/v1/worlds").expect(200);

    expect(slugsOf(res.body)).toEqual(["long-sitting", "single-change"]);
  });

  it("ranks the most active worlds by changes in the last 7 days only", async () => {
    await createWorld("Busy Long Ago");
    await createWorld("Steady");
    await createWorld("Quiet");
    const now = Date.now();
    await setHistory({
      "busy-long-ago": Array.from(
        { length: 5 },
        (_, n) => new Date(now - 8 * DAY_MS - n * 1000),
      ),
      steady: [
        new Date(now - 6 * DAY_MS),
        new Date(now - 5 * DAY_MS),
        new Date(now - 4 * DAY_MS),
      ],
      quiet: [new Date(now - 1 * DAY_MS)],
    });

    const res = await request(server())
      .get("/v1/worlds?sort=active")
      .expect(200);

    expect(slugsOf(res.body)).toEqual(["steady", "quiet", "busy-long-ago"]);
  });

  it("sorts by records, newest, and name", async () => {
    const small = await createWorld("beta Small");
    const large = await createWorld("Alpha Large");
    await createWorld("Gamma Empty");
    await addCharacter(large, "Ada");
    await addCharacter(large, "Bram");
    await addCharacter(small, "Cyd");

    const records = await request(server())
      .get("/v1/worlds?sort=records")
      .expect(200);
    const newest = await request(server())
      .get("/v1/worlds?sort=newest")
      .expect(200);
    const name = await request(server())
      .get("/v1/worlds?sort=name")
      .expect(200);

    expect(
      records.body.worlds.map((w: { slug: string; recordCount: number }) => [
        w.slug,
        w.recordCount,
      ]),
    ).toEqual([
      ["alpha-large", 2],
      ["beta-small", 1],
      ["gamma-empty", 0],
    ]);
    expect(slugsOf(newest.body)).toEqual([
      "gamma-empty",
      "alpha-large",
      "beta-small",
    ]);
    expect(slugsOf(name.body)).toEqual([
      "alpha-large",
      "beta-small",
      "gamma-empty",
    ]);
  });

  it("serves the directory a page at a time", async () => {
    for (const name of ["Anvil", "Brook", "Cairn"]) await createWorld(name);

    const first = await request(server())
      .get("/v1/worlds?sort=name&limit=2")
      .expect(200);
    const second = await request(server())
      .get(`/v1/worlds?sort=name&limit=2&offset=${first.body.nextOffset}`)
      .expect(200);

    expect(slugsOf(first.body)).toEqual(["anvil", "brook"]);
    expect(first.body.nextOffset).toBe(2);
    expect(slugsOf(second.body)).toEqual(["cairn"]);
    expect(second.body.nextOffset).toBeNull();
  });

  it.each([
    ["an unknown sort", "sort=popular"],
    ["a page size above 60", "limit=61"],
    ["a negative offset", "offset=-1"],
  ])("refuses %s", async (_case, params) => {
    await request(server()).get(`/v1/worlds?${params}`).expect(400);
  });
});
