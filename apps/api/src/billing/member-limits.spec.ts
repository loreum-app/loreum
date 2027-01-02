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
import { randomUUID } from "node:crypto";
import request from "supertest";
import { INestApplication } from "@nestjs/common";
import { TestingModule } from "@nestjs/testing";
import { EventEmitter2 } from "@nestjs/event-emitter";
import type { MemberRole } from "../../generated/prisma/client";
import { Clock } from "../common/clock";
import type { OutgoingMessage } from "../mail/outbound-mail";
import { PrismaService } from "../prisma/prisma.service";
import { ProjectsService } from "../projects/projects.service";
import {
  cleanDatabase,
  createAuthenticatedUser,
  createTestApp,
} from "../test/helpers";
import { PlanLimitsService } from "./plan-limits.service";

type Session = {
  cookie: string;
  csrfToken: string;
  userId: string;
  email: string;
};

const DAY_MS = 24 * 60 * 60 * 1000;
const LAUNCH = new Date("2027-03-01T12:00:00.000Z");

describe("Plan member limits (integration)", () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let module: TestingModule;
  let planLimits: PlanLimitsService;
  let owner: Session;
  let saltmere: { id: string; slug: string };
  let now: Date;
  let emails: OutgoingMessage[];
  let people = 0;
  const run = randomUUID().slice(0, 8);

  beforeAll(async () => {
    process.env.COLLABORATION_ENABLED = "true";
    ({ app, prisma, module } = await createTestApp());
    // Team is on sale. Set after startup, which refuses Team prices without
    // the other Stripe settings; these tests never call Stripe.
    process.env.STRIPE_PRICE_TEAM_MONTHLY = "price_team_month";
    process.env.STRIPE_PRICE_TEAM_YEARLY = "price_team_year";
    planLimits = module.get(PlanLimitsService);
    module.get(EventEmitter2).on("email.send", (message: OutgoingMessage) => {
      emails.push(message);
    });
  });

  afterAll(async () => {
    delete process.env.COLLABORATION_ENABLED;
    delete process.env.STRIPE_PRICE_TEAM_MONTHLY;
    delete process.env.STRIPE_PRICE_TEAM_YEARLY;
    process.env.BILLING_ENABLED = "false";
    await cleanDatabase(prisma);
    await app.close();
  });

  beforeEach(async () => {
    process.env.COLLABORATION_ENABLED = "true";
    process.env.BILLING_ENABLED = "true";
    await cleanDatabase(prisma);
    now = LAUNCH;
    vi.spyOn(module.get(Clock), "now").mockImplementation(() => now);
    emails = [];
    owner = await signIn("Dana", "dana@example.test");
    saltmere = await createWorld("Saltmere");
  });

  afterEach(() => {
    vi.restoreAllMocks();
    process.env.BILLING_ENABLED = "false";
  });

  async function signIn(name: string, email?: string): Promise<Session> {
    people += 1;
    // New on every run: an invite emails its address, which the daily
    // limits count in Redis, and tests don't clear Redis.
    const address =
      email ?? `${name.toLowerCase()}-${people}-${run}@example.test`;
    const auth = await createAuthenticatedUser(prisma, module, {
      email: address,
      name,
    });
    return {
      cookie: auth.cookie,
      csrfToken: auth.csrfToken,
      userId: auth.user.id,
      email: address,
    };
  }

  async function createWorld(name: string) {
    // Made while billing is off, so the world limit never applies to it.
    process.env.BILLING_ENABLED = "false";
    const project = await module
      .get(ProjectsService)
      .create(owner.userId, { name, kind: "TABLETOP" });
    process.env.BILLING_ENABLED = "true";
    return { id: project.id, slug: project.slug };
  }

  function as(
    session: Session,
    method: "get" | "put" | "post" | "patch" | "delete",
    path: string,
  ) {
    return request(app.getHttpServer())
      [method](`/v1${path}`)
      .set("Cookie", session.cookie)
      .set("x-csrf-token", session.csrfToken);
  }

  /** A member who joined `day` days before launch. */
  async function addMember(
    name: string,
    role: MemberRole,
    day: number,
    world = saltmere,
    person?: Session,
  ): Promise<Session & { memberId: string; name: string }> {
    const session = person ?? (await signIn(name));
    const row = await prisma.worldMember.create({
      data: {
        projectId: world.id,
        userId: session.userId,
        role,
        createdAt: new Date(LAUNCH.getTime() - (30 - day) * DAY_MS),
      },
    });
    return { ...session, memberId: row.id, name };
  }

  async function setPlan(plan: "TEAM" | "PRO", seats = 1) {
    await prisma.subscription.upsert({
      where: { userId: owner.userId },
      create: { userId: owner.userId, plan, status: "ACTIVE", seats },
      update: { plan, status: "ACTIVE", seats },
    });
    await planLimits.reconcile(owner.userId);
  }

  async function endPlan() {
    await prisma.subscription.update({
      where: { userId: owner.userId },
      data: { status: "CANCELED" },
    });
    await planLimits.reconcile(owner.userId);
  }

  async function daysLater(days: number) {
    now = new Date(now.getTime() + days * DAY_MS);
    await planLimits.reconcile(owner.userId);
  }

  /** Each member's status in Saltmere, by name. */
  async function statuses(world = saltmere) {
    const rows = await prisma.worldMember.findMany({
      where: { projectId: world.id },
      select: {
        status: true,
        statusReason: true,
        user: { select: { name: true } },
      },
      orderBy: { createdAt: "asc" },
    });
    return Object.fromEntries(
      rows.map((row) => [
        row.user.name,
        row.statusReason ? `${row.status} (${row.statusReason})` : row.status,
      ]),
    );
  }

  async function membersNotice() {
    const res = await as(owner, "get", "/billing/me").expect(200);
    return res.body.membersOverLimit;
  }

  async function membersPage() {
    const res = await as(
      owner,
      "get",
      `/projects/${saltmere.slug}/members`,
    ).expect(200);
    return res.body as {
      limitNotice: unknown;
      members: { name: string; overLimit: unknown }[];
    };
  }

  /** Four players: one more than Free allows in a world. */
  async function fourPlayers() {
    return {
      mira: await addMember("Mira", "PLAYER", 1),
      tom: await addMember("Tom", "PLAYER", 2),
      ana: await addMember("Ana", "PLAYER", 3),
      leo: await addMember("Leo", "PLAYER", 4),
    };
  }

  it("gives 30 days' notice when a Team plan ends, then makes the GMs and the most recently joined player read-only", async () => {
    await setPlan("TEAM", 3);
    const ravi = await addMember("Ravi", "AUTHOR", 1);
    await addMember("Priya", "AUTHOR", 2);
    await fourPlayers();
    await planLimits.reconcile(owner.userId);
    expect(await membersNotice()).toBeNull();

    await endPlan();

    expect(await membersNotice()).toEqual({
      since: LAUNCH.toISOString(),
      readOnlyAfter: new Date(LAUNCH.getTime() + 30 * DAY_MS).toISOString(),
      authors: {
        limit: 0,
        count: 2,
        kinds: ["TABLETOP"],
        worlds: [
          {
            id: saltmere.id,
            slug: saltmere.slug,
            name: "Saltmere",
            kind: "TABLETOP",
          },
        ],
      },
      worlds: [
        {
          id: saltmere.id,
          slug: saltmere.slug,
          name: "Saltmere",
          kind: "TABLETOP",
          limit: 3,
          count: 4,
          kinds: ["TABLETOP"],
        },
      ],
    });
    expect(emails.map((e) => [e.kind, e.to, e.subject])).toEqual([
      [
        "MEMBER_LIMIT_NOTICE",
        ["dana@example.test"],
        "Choose who stays active in your Loreum worlds",
      ],
    ]);
    expect(emails[0]!.text).toContain(
      "Your Loreum plan doesn't include GMs, and your worlds have 2.",
    );
    expect(emails[0]!.text).toContain(
      `Saltmere has 4 players, and your plan allows 3: http://localhost:3020/projects/${saltmere.slug}/members`,
    );

    await daysLater(29);
    expect(await statuses()).toEqual({
      Ravi: "ACTIVE",
      Priya: "ACTIVE",
      Mira: "ACTIVE",
      Tom: "ACTIVE",
      Ana: "ACTIVE",
      Leo: "ACTIVE",
    });

    await daysLater(1);
    expect(await statuses()).toEqual({
      Ravi: "READ_ONLY (plan_limit)",
      Priya: "READ_ONLY (plan_limit)",
      Mira: "ACTIVE",
      Tom: "ACTIVE",
      Ana: "ACTIVE",
      Leo: "READ_ONLY (plan_limit)",
    });
    await as(ravi, "post", `/projects/${saltmere.slug}/entities`)
      .send({ type: "CHARACTER", name: "Orrin" })
      .expect(403);
    await as(ravi, "get", `/projects/${saltmere.slug}/entities`).expect(200);
    // Reconciling again changes nothing and sends nothing more.
    await planLimits.reconcile(owner.userId);
    expect(emails).toHaveLength(1);
  });

  it("keeps the players the owner chose and makes the most recently joined of the others read-only", async () => {
    const { leo } = await fourPlayers();
    const zed = await addMember("Zed", "PLAYER", 5);
    await planLimits.reconcile(owner.userId);

    await as(
      owner,
      "put",
      `/projects/${saltmere.slug}/members/${leo.memberId}/kept`,
    )
      .send({ kept: true })
      .expect(200);

    const page = await membersPage();
    expect(page.limitNotice).toEqual({
      readOnlyAfter: new Date(LAUNCH.getTime() + 30 * DAY_MS).toISOString(),
      passed: false,
      authors: null,
      players: { limit: 3, count: 5 },
    });
    expect(page.members.map((m) => [m.name, m.overLimit])).toEqual([
      ["Dana", null],
      ["Mira", { kept: false, staysActive: true }],
      ["Tom", { kept: false, staysActive: true }],
      ["Ana", { kept: false, staysActive: false }],
      ["Leo", { kept: true, staysActive: true }],
      ["Zed", { kept: false, staysActive: false }],
    ]);

    await daysLater(30);
    expect(await statuses()).toEqual({
      Mira: "ACTIVE",
      Tom: "ACTIVE",
      Ana: "READ_ONLY (plan_limit)",
      Leo: "ACTIVE",
      Zed: "READ_ONLY (plan_limit)",
    });

    // After the deadline a new choice applies at once.
    await as(
      owner,
      "put",
      `/projects/${saltmere.slug}/members/${leo.memberId}/kept`,
    )
      .send({ kept: false })
      .expect(200);
    await as(
      owner,
      "put",
      `/projects/${saltmere.slug}/members/${zed.memberId}/kept`,
    )
      .send({ kept: true })
      .expect(200);
    expect(await statuses()).toEqual({
      Mira: "ACTIVE",
      Tom: "ACTIVE",
      Ana: "READ_ONLY (plan_limit)",
      Leo: "READ_ONLY (plan_limit)",
      Zed: "ACTIVE",
    });
  });

  it("refuses to keep more players active than the plan allows", async () => {
    const { mira, tom, ana, leo } = await fourPlayers();
    await planLimits.reconcile(owner.userId);
    for (const player of [mira, tom, ana]) {
      await as(
        owner,
        "put",
        `/projects/${saltmere.slug}/members/${player.memberId}/kept`,
      )
        .send({ kept: true })
        .expect(200);
    }

    const res = await as(
      owner,
      "put",
      `/projects/${saltmere.slug}/members/${leo.memberId}/kept`,
    )
      .send({ kept: true })
      .expect(409);

    expect(res.body.message).toBe(
      "You can keep 3 Players in Saltmere active. Stop keeping someone else first.",
    );
  });

  it("refuses the choice when the plan covers everyone", async () => {
    const mira = await addMember("Mira", "PLAYER", 1);
    await planLimits.reconcile(owner.userId);

    const res = await as(
      owner,
      "put",
      `/projects/${saltmere.slug}/members/${mira.memberId}/kept`,
    )
      .send({ kept: true })
      .expect(409);

    expect(res.body.message).toBe(
      "Your plan covers everyone in your worlds, so there is no one to choose.",
    );
  });

  it("shows a GM with admin rights the notice and each member's fate", async () => {
    await setPlan("TEAM", 3);
    const ravi = await addMember("Ravi", "AUTHOR", 1);
    await addMember("Priya", "AUTHOR", 2);
    await addMember("Sol", "AUTHOR", 3);
    await setPlan("TEAM", 2);

    const res = await as(
      ravi,
      "get",
      `/projects/${saltmere.slug}/members`,
    ).expect(200);

    expect(res.body.limitNotice).toEqual({
      readOnlyAfter: new Date(LAUNCH.getTime() + 30 * DAY_MS).toISOString(),
      passed: false,
      authors: { limit: 1, count: 3 },
      players: null,
    });
    expect(
      res.body.members.map((m: { name: string; overLimit: unknown }) => [
        m.name,
        m.overLimit,
      ]),
    ).toEqual([
      ["Dana", null],
      ["Ravi", { kept: false, staysActive: true }],
      ["Priya", { kept: false, staysActive: false }],
      ["Sol", { kept: false, staysActive: false }],
    ]);
  });

  it("lets only the owner choose who stays", async () => {
    await setPlan("TEAM", 2);
    const ravi = await addMember("Ravi", "AUTHOR", 1);
    const { leo } = await fourPlayers();
    await setPlan("PRO");

    await as(
      ravi,
      "put",
      `/projects/${saltmere.slug}/members/${leo.memberId}/kept`,
    )
      .send({ kept: true })
      .expect(403);
  });

  it("makes everyone active again and ends the notice when the owner adds seats", async () => {
    await setPlan("TEAM", 2);
    await addMember("Ravi", "AUTHOR", 1);
    const { leo } = await fourPlayers();
    await endPlan();
    await as(
      owner,
      "put",
      `/projects/${saltmere.slug}/members/${leo.memberId}/kept`,
    )
      .send({ kept: true })
      .expect(200);
    await daysLater(30);
    expect(await statuses()).toMatchObject({ Ravi: "READ_ONLY (plan_limit)" });

    await setPlan("TEAM", 2);

    expect(await statuses()).toEqual({
      Ravi: "ACTIVE",
      Mira: "ACTIVE",
      Tom: "ACTIVE",
      Ana: "ACTIVE",
      Leo: "ACTIVE",
    });
    expect(await membersNotice()).toBeNull();
    expect((await membersPage()).limitNotice).toBeNull();
    expect(
      await prisma.worldMember.count({ where: { keptOverLimit: true } }),
    ).toBe(0);
  });

  describe("a plan that ends again soon after it came back", () => {
    it("makes the members read-only at once when the 30 days are used up", async () => {
      await setPlan("TEAM", 2);
      await addMember("Ravi", "AUTHOR", 1);
      await endPlan();
      await daysLater(30);
      await setPlan("TEAM", 2);
      expect(await statuses()).toEqual({ Ravi: "ACTIVE" });
      emails = [];

      await daysLater(30);
      await endPlan();

      expect(await statuses()).toEqual({ Ravi: "READ_ONLY (plan_limit)" });
      expect(emails).toHaveLength(1);
      expect(emails[0]!.text).toContain(
        "The people past your plan's limits are read-only now:",
      );
    });

    it("gives 30 days when it cuts members the earlier notice didn't", async () => {
      await setPlan("TEAM", 2);
      const ravi = await addMember("Ravi", "AUTHOR", 1);
      await setPlan("PRO");
      await as(
        owner,
        "delete",
        `/projects/${saltmere.slug}/members/${ravi.memberId}`,
      ).expect(204);
      await fourPlayers();
      await daysLater(30);

      await endPlan();

      expect((await membersNotice()).readOnlyAfter).toBe(
        new Date(now.getTime() + 30 * DAY_MS).toISOString(),
      );
      expect(Object.values(await statuses())).not.toContain(
        "READ_ONLY (plan_limit)",
      );
    });

    it("gives 30 days again once a plan covered everyone for 90 days", async () => {
      await setPlan("TEAM", 2);
      await addMember("Ravi", "AUTHOR", 1);
      await endPlan();
      await daysLater(30);
      await setPlan("TEAM", 2);

      await daysLater(90);
      await endPlan();

      expect(await statuses()).toEqual({ Ravi: "ACTIVE" });
      expect((await membersNotice()).readOnlyAfter).toBe(
        new Date(now.getTime() + 30 * DAY_MS).toISOString(),
      );
    });
  });

  it("gives a removed player's place to the player the plan made read-only", async () => {
    const { mira } = await fourPlayers();
    await planLimits.reconcile(owner.userId);
    await daysLater(30);
    expect(await statuses()).toMatchObject({ Leo: "READ_ONLY (plan_limit)" });

    await as(
      owner,
      "delete",
      `/projects/${saltmere.slug}/members/${mira.memberId}`,
    ).expect(204);

    expect(await statuses()).toEqual({
      Mira: "REMOVED",
      Tom: "ACTIVE",
      Ana: "ACTIVE",
      Leo: "ACTIVE",
    });
    expect(await membersNotice()).toBeNull();
  });

  it("gives a seat freed by a role change to the GM the plan made read-only", async () => {
    await setPlan("TEAM", 3);
    const ravi = await addMember("Ravi", "AUTHOR", 1);
    await addMember("Priya", "AUTHOR", 2);
    await setPlan("TEAM", 2);
    await daysLater(30);
    expect(await statuses()).toEqual({
      Ravi: "ACTIVE",
      Priya: "READ_ONLY (plan_limit)",
    });

    await as(
      owner,
      "patch",
      `/projects/${saltmere.slug}/members/${ravi.memberId}`,
    )
      .send({ role: "PLAYER" })
      .expect(200);

    expect(await statuses()).toEqual({ Ravi: "ACTIVE", Priya: "ACTIVE" });
  });

  it("lets a GM the plan made read-only connect an AI app to read their world", async () => {
    await setPlan("TEAM", 2);
    await addMember("Ravi", "AUTHOR", 1);
    const priya = await addMember("Priya", "AUTHOR", 2);
    await endPlan();
    await daysLater(30);
    const client = await request(app.getHttpServer())
      .post("/v1/oauth/register")
      .send({
        client_name: "Claude",
        redirect_uris: ["https://claude.ai/api/mcp/auth_callback"],
      })
      .expect(201);
    const authorize = {
      response_type: "code",
      client_id: client.body.client_id,
      redirect_uri: "https://claude.ai/api/mcp/auth_callback",
      code_challenge: "E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM",
      code_challenge_method: "S256",
    };

    const context = await as(priya, "get", "/oauth/consent")
      .query(authorize)
      .expect(200);
    const allowed = await as(priya, "post", "/oauth/consent")
      .send({ ...authorize, decision: "allow", projectSlug: saltmere.slug })
      .expect(200);

    // Read-only members can still read what their role allows, so their
    // world is offered; the connection's tools are limited to reading.
    expect(context.body.projects.map((p: { slug: string }) => p.slug)).toEqual([
      saltmere.slug,
    ]);
    expect(new URL(allowed.body.redirect).searchParams.get("code")).toEqual(
      expect.any(String),
    );
  });

  it("keeps the GM who joined first in every world when the owner lowers the seats", async () => {
    const harrow = await createWorld("Harrow");
    await setPlan("TEAM", 3);
    const ravi = await addMember("Ravi", "AUTHOR", 1);
    await addMember("Ravi", "AUTHOR", 5, harrow, ravi);
    await addMember("Priya", "AUTHOR", 2, harrow);

    await setPlan("TEAM", 2);
    expect((await membersNotice()).authors).toEqual({
      limit: 1,
      count: 2,
      kinds: ["TABLETOP"],
      worlds: [
        { id: harrow.id, slug: harrow.slug, name: "Harrow", kind: "TABLETOP" },
        {
          id: saltmere.id,
          slug: saltmere.slug,
          name: "Saltmere",
          kind: "TABLETOP",
        },
      ],
    });
    await daysLater(30);

    expect(await statuses()).toEqual({ Ravi: "ACTIVE" });
    expect(await statuses(harrow)).toEqual({
      Ravi: "ACTIVE",
      Priya: "READ_ONLY (plan_limit)",
    });
  });

  it("treats members the plan made read-only as active while billing is off", async () => {
    await setPlan("TEAM", 2);
    const ravi = await addMember("Ravi", "AUTHOR", 1);
    await endPlan();
    await daysLater(30);
    await as(ravi, "post", `/projects/${saltmere.slug}/entities`)
      .send({ type: "CHARACTER", name: "Orrin" })
      .expect(403);

    process.env.BILLING_ENABLED = "false";

    await as(ravi, "post", `/projects/${saltmere.slug}/entities`)
      .send({ type: "CHARACTER", name: "Orrin" })
      .expect(201);
  });

  it("applies no member limit while billing is off", async () => {
    process.env.BILLING_ENABLED = "false";
    await fourPlayers();
    await addMember("Ravi", "AUTHOR", 1);

    await planLimits.reconcile(owner.userId);
    expect(await planLimits.reconcileAll()).toBe(0);

    process.env.BILLING_ENABLED = "true";
    expect(await membersNotice()).toBeNull();
  });

  it("gives a new notice when a later plan change cuts members a passed deadline didn't cover", async () => {
    await setPlan("TEAM", 3);
    await addMember("Ravi", "AUTHOR", 0);
    for (let i = 1; i <= 21; i++) {
      await addMember(`Player ${String(i).padStart(2, "0")}`, "PLAYER", i / 2);
    }
    // Two seats: one GM seat and 20 players a world.
    await setPlan("TEAM", 2);
    await daysLater(30);
    expect(await statuses()).toMatchObject({
      Ravi: "ACTIVE",
      "Player 20": "ACTIVE",
      "Player 21": "READ_ONLY (plan_limit)",
    });
    emails = [];

    await endPlan();

    // The cut is new, so it gets its own 30 days and its own email.
    expect(await statuses()).toMatchObject({
      Ravi: "ACTIVE",
      "Player 04": "ACTIVE",
      "Player 20": "ACTIVE",
      "Player 21": "READ_ONLY (plan_limit)",
    });
    expect(emails.map((e) => e.kind)).toEqual(["MEMBER_LIMIT_NOTICE"]);
    expect(emails[0]!.text).toContain(
      "Your Loreum plan doesn't include GMs, and your worlds have 1.",
    );
    expect((await membersNotice()).readOnlyAfter).toBe(
      new Date(now.getTime() + 30 * DAY_MS).toISOString(),
    );

    await daysLater(29);
    expect(await statuses()).toMatchObject({
      Ravi: "ACTIVE",
      "Player 04": "ACTIVE",
    });
    await daysLater(1);
    const after = await statuses();
    expect(after.Ravi).toBe("READ_ONLY (plan_limit)");
    expect(
      Object.entries(after)
        .filter(([, status]) => status === "ACTIVE")
        .map(([name]) => name),
    ).toEqual(["Player 01", "Player 02", "Player 03"]);
  });

  it("keeps the deadline when the owner upgrades part way and then returns to the announced limits", async () => {
    await setPlan("TEAM", 4);
    await addMember("Ravi", "AUTHOR", 1);
    await addMember("Priya", "AUTHOR", 2);
    await addMember("Sol", "AUTHOR", 3);
    await setPlan("TEAM", 2);
    const deadline = (await membersNotice()).readOnlyAfter;
    expect(emails).toHaveLength(1);

    now = new Date(now.getTime() + 10 * DAY_MS);
    await setPlan("TEAM", 3);
    now = new Date(now.getTime() + 5 * DAY_MS);
    await setPlan("TEAM", 2);

    expect((await membersNotice()).readOnlyAfter).toBe(deadline);
    expect(emails).toHaveLength(1);
    now = new Date(deadline);
    await planLimits.reconcile(owner.userId);
    expect(await statuses()).toEqual({
      Ravi: "ACTIVE",
      Priya: "READ_ONLY (plan_limit)",
      Sol: "READ_ONLY (plan_limit)",
    });
  });

  it("keeps a GM active without touching a world they were removed from", async () => {
    const harrow = await createWorld("Harrow");
    await setPlan("TEAM", 3);
    const ravi = await addMember("Ravi", "AUTHOR", 1);
    const gone = await addMember("Ravi", "AUTHOR", 2, harrow, ravi);
    await prisma.worldMember.update({
      where: { id: gone.memberId },
      data: { status: "REMOVED", removedAt: now },
    });
    await addMember("Priya", "AUTHOR", 3);
    await addMember("Sol", "AUTHOR", 4);
    await setPlan("TEAM", 2);

    await as(
      owner,
      "put",
      `/projects/${saltmere.slug}/members/${ravi.memberId}/kept`,
    )
      .send({ kept: true })
      .expect(200);

    const rows = await prisma.worldMember.findMany({
      where: { userId: ravi.userId },
      select: { projectId: true, keptOverLimit: true },
    });
    expect(
      Object.fromEntries(rows.map((r) => [r.projectId, r.keptOverLimit])),
    ).toEqual({ [saltmere.id]: true, [harrow.id]: false });
  });

  describe("joining through an invite", () => {
    async function inviteLink(
      role: "AUTHOR" | "PLAYER",
      person: Session,
      world = saltmere,
    ) {
      const res = await as(
        owner,
        "post",
        `/projects/${world.slug}/members/invites`,
      )
        .send({ role, email: person.email, expiresInDays: 7 })
        .expect(201);
      return new URL(res.body.url).pathname.split("/").pop()!;
    }

    it("starts a returning member without an earlier keep choice", async () => {
      const mira = await addMember("Mira", "PLAYER", 1);
      await prisma.worldMember.update({
        where: { id: mira.memberId },
        data: { status: "REMOVED", removedAt: now, keptOverLimit: true },
      });
      const token = await inviteLink("PLAYER", mira);

      await as(mira, "post", `/invites/${token}/accept`).expect(201);

      const row = await prisma.worldMember.findUniqueOrThrow({
        where: { id: mira.memberId },
        select: { status: true, keptOverLimit: true },
      });
      expect(row).toEqual({ status: "ACTIVE", keptOverLimit: false });
    });

    it("gives the notice when a GM with a seat joins another world after a plan change nothing reconciled", async () => {
      const harrow = await createWorld("Harrow");
      await setPlan("TEAM", 3);
      const ravi = await addMember("Ravi", "AUTHOR", 1);
      const token = await inviteLink("AUTHOR", ravi, harrow);
      // The plan changes without the webhook reaching the API.
      await prisma.subscription.update({
        where: { userId: owner.userId },
        data: { plan: "PRO", seats: 1 },
      });

      await as(ravi, "post", `/invites/${token}/accept`).expect(201);

      expect((await membersNotice()).authors).toMatchObject({
        limit: 0,
        count: 1,
      });
      expect(emails.map((e) => e.kind)).toEqual([
        "WORLD_INVITE",
        "MEMBER_LIMIT_NOTICE",
      ]);
    });
  });

  describe("members who joined before billing started", () => {
    it("counts GMs who joined on a complimentary plan when billing first starts, and leaves earlier grandfathered GMs out", async () => {
      await prisma.complimentaryPlan.create({
        data: { userId: owner.userId, plan: "TEAM", seats: 2 },
      });
      const ravi = await addMember("Ravi", "AUTHOR", 1);
      await prisma.worldMember.update({
        where: { id: ravi.memberId },
        data: { grandfathered: true },
      });
      await addMember("Priya", "AUTHOR", 2);

      await planLimits.recordBillingStart();
      await planLimits.reconcile(owner.userId);

      expect(await membersNotice()).toBeNull();
      const res = await as(owner, "get", `/projects/${saltmere.slug}/members`);
      expect(res.body.allowance.authorSeats).toEqual({ used: 1, total: 1 });

      await prisma.complimentaryPlan.updateMany({ data: { endedAt: now } });
      await planLimits.reconcile(owner.userId);
      await daysLater(30);

      expect(await statuses()).toEqual({
        Ravi: "ACTIVE",
        Priya: "READ_ONLY (plan_limit)",
      });
    });

    it("are grandfathered as players when billing first starts and never count or become read-only", async () => {
      await fourPlayers();

      await planLimits.recordBillingStart();
      await planLimits.reconcile(owner.userId);
      await daysLater(30);

      expect(await membersNotice()).toBeNull();
      expect(await statuses()).toEqual({
        Mira: "ACTIVE",
        Tom: "ACTIVE",
        Ana: "ACTIVE",
        Leo: "ACTIVE",
      });
      const res = await as(owner, "get", `/projects/${saltmere.slug}/members`);
      expect(res.body.allowance).toMatchObject({
        authorSeats: { used: 0, total: 0 },
        players: { used: 0, held: 0, limit: 3 },
      });
    });

    it("are grandfathered when they join through an invite while billing is off", async () => {
      process.env.BILLING_ENABLED = "false";
      const mira = await signIn("Mira");
      const link = await as(
        owner,
        "post",
        `/projects/${saltmere.slug}/members/invites`,
      )
        .send({ role: "PLAYER", email: mira.email, expiresInDays: 7 })
        .expect(201);
      await as(
        mira,
        "post",
        `/invites/${new URL(link.body.url).pathname.split("/").pop()}/accept`,
      ).expect(201);

      const row = await prisma.worldMember.findUniqueOrThrow({
        where: {
          projectId_userId: { projectId: saltmere.id, userId: mira.userId },
        },
        select: { grandfathered: true },
      });
      expect(row.grandfathered).toBe(true);
    });

    it("count again once the owner changes their role", async () => {
      await setPlan("TEAM", 2);
      const tom = await addMember("Tom", "PLAYER", 1);
      await addMember("Ravi", "AUTHOR", 2);
      await prisma.worldMember.updateMany({ data: { grandfathered: true } });

      // Tom takes the plan's one GM seat, so the grandfathered Ravi can't
      // be the reason a seat is free.
      await as(
        owner,
        "patch",
        `/projects/${saltmere.slug}/members/${tom.memberId}`,
      )
        .send({ role: "AUTHOR" })
        .expect(200);

      const rows = await prisma.worldMember.findMany({
        select: { grandfathered: true, user: { select: { name: true } } },
        orderBy: { createdAt: "asc" },
      });
      expect(rows.map((r) => [r.user.name, r.grandfathered])).toEqual([
        ["Tom", false],
        ["Ravi", true],
      ]);
      const res = await as(owner, "get", `/projects/${saltmere.slug}/members`);
      expect(res.body.allowance.authorSeats).toEqual({ used: 1, total: 1 });
    });
  });

  it("finds an owner with too many members in the hourly check", async () => {
    await fourPlayers();

    expect(await planLimits.reconcileAll()).toBe(1);

    expect((await membersNotice()).worlds).toHaveLength(1);
  });
});
