import {
  afterAll,
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
} from "vitest";
import type { INestApplication } from "@nestjs/common";
import type { TestingModule } from "@nestjs/testing";
import type { PrismaService } from "../prisma/prisma.service";
import { ProjectsService } from "../projects/projects.service";
import { cleanDatabase, createTestApp } from "../test/helpers";
import {
  addAuthor,
  type Session,
  worldMembersFixture,
} from "../test/world-members";

const DAY_MS = 24 * 60 * 60 * 1000;

describe("Author seats while billing is off", () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let module: TestingModule;
  let fixture: ReturnType<typeof worldMembersFixture>;
  let owner: Session;
  let lantern: { id: string; slug: string };

  beforeAll(async () => {
    process.env.COLLABORATION_ENABLED = "true";
    ({ app, prisma, module } = await createTestApp());
    fixture = worldMembersFixture(app, prisma, module);
  });

  afterAll(async () => {
    delete process.env.COLLABORATION_ENABLED;
    await cleanDatabase(prisma);
    await app.close();
  });

  beforeEach(async () => {
    process.env.BILLING_ENABLED = "false";
    // The daily limits on invite emails outlive a run, in Redis.
    process.env.USER_EMAIL_ENABLED = "false";
    await cleanDatabase(prisma);
    owner = await fixture.signIn("Dana");
    lantern = await createWorld("Lantern Quay");
  });

  afterEach(() => {
    process.env.USER_EMAIL_ENABLED = "true";
  });

  async function createWorld(name: string) {
    const { id, slug } = await module
      .get(ProjectsService)
      .create(owner.userId, { name, kind: "STORY" });
    return { id, slug };
  }

  async function giveComplimentary(
    plan: "PRO" | "TEAM",
    seats: number,
    ends: { endsAt?: Date; endedAt?: Date } = {},
  ) {
    await prisma.complimentaryPlan.create({
      data: { userId: owner.userId, plan, seats, ...ends },
    });
  }

  async function endComplimentary() {
    await prisma.complimentaryPlan.updateMany({
      data: { endedAt: new Date() },
    });
  }

  function inviteAuthor(email: string, world = lantern) {
    return fixture
      .as(owner, "post", `/v1/projects/${world.slug}/members/invites`)
      .send({ role: "AUTHOR", email, expiresInDays: 7 });
  }

  async function authorLink(person: Session, world = lantern) {
    const res = await inviteAuthor(person.email, world).expect(201);
    return new URL(res.body.url).pathname.split("/").pop()!;
  }

  function accept(person: Session, token: string) {
    return fixture.as(person, "post", `/v1/invites/${token}/accept`);
  }

  async function joinAsAuthor(name: string, world = lantern) {
    const person = await fixture.signIn(name);
    await accept(person, await authorLink(person, world)).expect(201);
    return person;
  }

  function makeAuthor(memberId: string) {
    return fixture
      .as(owner, "patch", `/v1/projects/${lantern.slug}/members/${memberId}`)
      .send({ role: "AUTHOR" });
  }

  async function allowance() {
    const res = await fixture
      .as(owner, "get", `/v1/projects/${lantern.slug}/members`)
      .expect(200);
    return res.body.allowance;
  }

  function authorCount() {
    return prisma.worldMember.count({
      where: { role: "AUTHOR", status: "ACTIVE" },
    });
  }

  function writeEntity(person: Session) {
    return fixture
      .as(person, "post", `/v1/projects/${lantern.slug}/entities`)
      .send({ type: "CHARACTER", name: "Wren" });
  }

  const past = new Date(Date.now() - DAY_MS);
  it.each<[string, () => Promise<unknown>]>([
    ["no plan", async () => undefined],
    [
      "a paid Pro plan",
      () =>
        prisma.subscription.create({
          data: { userId: owner.userId, plan: "PRO", status: "ACTIVE" },
        }),
    ],
    [
      "a paid Team plan",
      () =>
        prisma.subscription.create({
          data: {
            userId: owner.userId,
            plan: "TEAM",
            status: "ACTIVE",
            seats: 5,
          },
        }),
    ],
    ["a complimentary Pro plan", () => giveComplimentary("PRO", 1)],
    [
      "a complimentary Team plan an admin ended",
      () => giveComplimentary("TEAM", 5, { endedAt: past }),
    ],
    [
      "a complimentary Team plan past its end date",
      () => giveComplimentary("TEAM", 5, { endsAt: past }),
    ],
  ])(
    "refuses an Author by invite and by role change with %s",
    async (_plan, give) => {
      await give();
      const mira = await fixture.join(owner, lantern.slug, "PLAYER", "Mira");

      const invited = await inviteAuthor("ravi@example.com").expect(403);
      const promoted = await makeAuthor(mira.memberId).expect(403);

      expect([invited.body.message, promoted.body.message]).toEqual([
        "Other Authors arrive with the Team plan.",
        "Other Authors arrive with the Team plan.",
      ]);
      expect(await authorCount()).toBe(0);
      expect(await allowance()).toMatchObject({
        teamPlanAvailable: false,
        includesAuthors: false,
        authorSeats: { used: 0, total: 0 },
      });
    },
  );

  it("admits Authors to a complimentary Team plan up to its seats, the owner's being the first", async () => {
    await giveComplimentary("TEAM", 3);
    await fixture.join(owner, lantern.slug, "PLAYER", "Mira");
    await joinAsAuthor("Ravi");
    await joinAsAuthor("Priya");

    const res = await inviteAuthor("sol@example.com").expect(403);

    expect(res.body.message).toBe(
      "All 2 Author seats are in use. Remove someone to free a seat.",
    );
    expect(await allowance()).toEqual({
      billingEnabled: false,
      plan: "TEAM",
      planSource: "complimentary",
      paidPlan: null,
      teamPlanAvailable: true,
      includesAuthors: true,
      authorSeats: { used: 2, total: 2 },
      players: { used: 0, held: 0, limit: null },
    });
  });

  it("admits one of two people who accept the last seat at once, with neither invite holding it", async () => {
    await giveComplimentary("TEAM", 2);
    const ravi = await fixture.signIn("Ravi");
    const priya = await fixture.signIn("Priya");
    const links = [await authorLink(ravi), await authorLink(priya)];
    expect((await allowance()).authorSeats).toEqual({ used: 0, total: 1 });

    const results = await Promise.all([
      accept(ravi, links[0]!),
      accept(priya, links[1]!),
    ]);

    expect(results.map((r) => r.status).sort()).toEqual([201, 403]);
    expect(await authorCount()).toBe(1);
  });

  it("gives the last seat once when an invite and a role change take it together", async () => {
    await giveComplimentary("TEAM", 2);
    const mira = await fixture.join(owner, lantern.slug, "PLAYER", "Mira");
    const ravi = await fixture.signIn("Ravi");
    const link = await authorLink(ravi);

    const [joined, promoted] = await Promise.all([
      accept(ravi, link),
      makeAuthor(mira.memberId),
    ]);

    expect([joined.status, promoted.status]).toContain(403);
    expect(await authorCount()).toBe(1);
  });

  it("uses one seat for an Author in two of the owner's worlds", async () => {
    await giveComplimentary("TEAM", 2);
    const harrow = await createWorld("Harrow");
    const ravi = await joinAsAuthor("Ravi");

    await accept(ravi, await authorLink(ravi, harrow)).expect(201);

    expect(await authorCount()).toBe(2);
    expect((await allowance()).authorSeats).toEqual({ used: 1, total: 1 });
  });

  it("leaves a grandfathered Author uncounted, until they are removed and join again", async () => {
    await giveComplimentary("TEAM", 2);
    const ravi = await fixture.signIn("Ravi");
    const row = await addAuthor(prisma, module, {
      projectId: lantern.id,
      userId: ravi.userId,
      invitedById: owner.userId,
    });
    expect((await allowance()).authorSeats).toEqual({ used: 0, total: 1 });

    await fixture
      .as(owner, "delete", `/v1/projects/${lantern.slug}/members/${row.id}`)
      .expect(204);
    await accept(ravi, await authorLink(ravi)).expect(201);

    expect((await allowance()).authorSeats).toEqual({ used: 1, total: 1 });
  });

  it("tells only the owner about the plan, its seats, and who uses one", async () => {
    await giveComplimentary("TEAM", 2);
    const early = await fixture.join(owner, lantern.slug, "AUTHOR", "Early");
    await joinAsAuthor("Ravi");
    const mira = await fixture.join(owner, lantern.slug, "PLAYER", "Mira");
    const page = async (viewer: Session) => {
      const { body } = await fixture
        .as(viewer, "get", `/v1/projects/${lantern.slug}/members`)
        .expect(200);
      return {
        seats: body.members.map(
          (m: { name: string; usesSeat: boolean | null }) => [
            m.name,
            m.usesSeat,
          ],
        ),
        plan: body.allowance?.plan ?? null,
        playerPlaces: body.playerPlaces,
      };
    };
    const nobodysSeat = [
      ["Dana", null],
      ["Early", null],
      ["Ravi", null],
      ["Mira", null],
    ];

    expect(await page(owner)).toEqual({
      seats: [
        ["Dana", true],
        ["Early", false],
        ["Ravi", true],
        ["Mira", false],
      ],
      plan: "TEAM",
      playerPlaces: { used: 0, held: 0, limit: null },
    });
    // Early has admin rights, and needs the places to invite Readers.
    expect(await page(early)).toEqual({
      seats: nobodysSeat,
      plan: null,
      playerPlaces: { used: 0, held: 0, limit: null },
    });
    expect(await page(mira)).toEqual({
      seats: nobodysSeat,
      plan: null,
      playerPlaces: null,
    });
  });

  it("keeps Authors editing after the complimentary plan ends, and admits no one through earlier links", async () => {
    await giveComplimentary("TEAM", 4);
    const harrow = await createWorld("Harrow");
    const ravi = await joinAsAuthor("Ravi");
    const priya = await fixture.signIn("Priya");
    const newPerson = await authorLink(priya);
    const sameAuthor = await authorLink(ravi, harrow);

    await endComplimentary();

    await accept(priya, newPerson).expect(403);
    await accept(ravi, sameAuthor).expect(403);
    await inviteAuthor("sol@example.com").expect(403);
    expect(await authorCount()).toBe(1);
    await writeEntity(ravi).expect(201);
  });

  it("counts an Author whom an earlier billing period made read-only, since they can edit again", async () => {
    await giveComplimentary("TEAM", 2);
    const ravi = await joinAsAuthor("Ravi");
    await prisma.worldMember.updateMany({
      where: { userId: ravi.userId },
      data: { status: "READ_ONLY", statusReason: "plan_limit" },
    });

    await writeEntity(ravi).expect(201);
    expect((await allowance()).authorSeats).toEqual({ used: 1, total: 1 });
    await inviteAuthor("priya@example.com").expect(403);
  });
});
