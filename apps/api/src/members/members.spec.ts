import {
  afterAll,
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
} from "vitest";
import { INestApplication } from "@nestjs/common";
import { TestingModule } from "@nestjs/testing";
import request from "supertest";
import { ApiKeysService } from "../api-keys/api-keys.service";
import { PrismaService } from "../prisma/prisma.service";
import { ProjectsService } from "../projects/projects.service";
import {
  cleanDatabase,
  createAuthenticatedUser,
  createTestApp,
} from "../test/helpers";

type Session = { cookie: string; csrfToken: string; userId: string };
type Method = "get" | "post" | "patch" | "put" | "delete";

describe("World members", () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let module: TestingModule;

  let owner: Session;
  let slug: string;
  let projectId: string;
  let kaelId: string;
  let emails = 0;

  beforeAll(async () => {
    process.env.COLLABORATION_ENABLED = "true";
    ({ app, prisma, module } = await createTestApp());
  });

  afterAll(async () => {
    delete process.env.COLLABORATION_ENABLED;
    await app.close();
  });

  beforeEach(async () => {
    process.env.COLLABORATION_ENABLED = "true";
    process.env.BILLING_ENABLED = "false";
    await cleanDatabase(prisma);
    owner = await signIn("Dana");
    const project = await module
      .get(ProjectsService)
      .create(owner.userId, { name: "Saltmere", kind: "GAME" });
    slug = project.slug;
    projectId = project.id;
    const kael = await as(owner, "post", `/v1/projects/${slug}/entities`)
      .send({ type: "CHARACTER", name: "Kael" })
      .expect(201);
    kaelId = kael.body.id;
  });

  afterEach(() => {
    process.env.BILLING_ENABLED = "false";
  });

  async function signIn(name: string): Promise<Session> {
    emails += 1;
    const auth = await createAuthenticatedUser(prisma, module, {
      email: `${name.toLowerCase()}-${emails}@example.com`,
      name,
    });
    return {
      cookie: auth.cookie,
      csrfToken: auth.csrfToken,
      userId: auth.user.id,
    };
  }

  function as(session: Session, method: Method, path: string) {
    return request(app.getHttpServer())
      [method](path)
      .set("Cookie", session.cookie)
      .set("x-csrf-token", session.csrfToken);
  }

  const members = (path = "") => `/v1/projects/${slug}/members${path}`;

  /** Makes an invite link as `by` and returns its token. */
  async function invite(
    by: Session,
    body: Record<string, unknown> = { role: "PLAYER" },
  ): Promise<string> {
    const res = await as(by, "post", members("/invites"))
      .send({ expiresInDays: 7, ...body })
      .expect(201);
    return new URL(res.body.url).pathname.split("/").pop()!;
  }

  async function join(
    role: "AUTHOR" | "PLAYER",
    name: string,
    extra: Record<string, unknown> = {},
  ): Promise<Session & { memberId: string }> {
    const person = await signIn(name);
    const token = await invite(owner, { role, ...extra });
    await as(person, "post", `/v1/invites/${token}/accept`).expect(201);
    const row = await prisma.worldMember.findUniqueOrThrow({
      where: { projectId_userId: { projectId, userId: person.userId } },
    });
    return { ...person, memberId: row.id };
  }

  async function membership(userId: string) {
    return prisma.worldMember.findUnique({
      where: { projectId_userId: { projectId, userId } },
      select: { role: true, status: true, isAdmin: true },
    });
  }

  async function giveTeamSeats(seats: number) {
    await prisma.subscription.create({
      data: { userId: owner.userId, plan: "TEAM", status: "ACTIVE", seats },
    });
  }

  describe("accepting an invite", () => {
    it("joins the world with the invite's role and character, and uses the link once", async () => {
      const mira = await signIn("Mira");
      const token = await invite(owner, {
        role: "PLAYER",
        characterId: kaelId,
        label: "For Mira",
      });

      const res = await as(mira, "post", `/v1/invites/${token}/accept`).expect(
        201,
      );

      expect(res.body).toEqual({ projectSlug: slug, role: "PLAYER" });
      const list = await as(owner, "get", members()).expect(200);
      expect(
        list.body.members.map((m: { name: string; role: string }) => [
          m.name,
          m.role,
        ]),
      ).toEqual([
        ["Dana", "OWNER"],
        ["Mira", "PLAYER"],
      ]);
      expect(list.body.members[1].characters).toEqual([
        { id: kaelId, slug: "kael", name: "Kael" },
      ]);
      // A one-use link is gone from the live list once used.
      expect(list.body.invites).toEqual([]);
    });

    it("describes the invite to someone who isn't signed in", async () => {
      const token = await invite(owner, {
        role: "PLAYER",
        characterId: kaelId,
      });

      const res = await request(app.getHttpServer())
        .get(`/v1/invites/${token}`)
        .expect(200);

      expect(res.body).toEqual({
        world: { name: "Saltmere", kind: "GAME" },
        role: "PLAYER",
        isAdmin: false,
        invitedBy: "Dana",
        character: { name: "Kael" },
        state: "open",
      });
    });

    it.each([
      [
        "expired",
        { expiresAt: new Date(Date.now() - 1000) },
        "This invite link has expired. Ask for a new one.",
      ],
      [
        "revoked",
        { revokedAt: new Date() },
        "This invite link was revoked. Ask for a new one.",
      ],
      [
        "used up",
        { uses: 1 },
        "This invite link has been used. Ask for a new one.",
      ],
    ])(
      "refuses a link that is %s and adds no member",
      async (_state, change, message) => {
        const mira = await signIn("Mira");
        const token = await invite(owner);
        await prisma.worldInvite.updateMany({
          where: { projectId },
          data: change,
        });

        const res = await as(
          mira,
          "post",
          `/v1/invites/${token}/accept`,
        ).expect(410);

        expect(res.body.message).toBe(message);
        expect(await membership(mira.userId)).toBeNull();
      },
    );

    it("refuses someone who is already a member without using up a shared link", async () => {
      const mira = await join("PLAYER", "Mira");
      const token = await invite(owner, { role: "PLAYER", maxUses: 3 });

      const res = await as(mira, "post", `/v1/invites/${token}/accept`).expect(
        409,
      );

      expect(res.body.message).toBe("You're already a member of Saltmere.");
      const link = await prisma.worldInvite.findFirstOrThrow({
        where: { maxUses: 3 },
      });
      expect(link.uses).toBe(0);
    });

    it("refuses the owner's own link", async () => {
      const token = await invite(owner);

      const res = await as(owner, "post", `/v1/invites/${token}/accept`).expect(
        409,
      );

      expect(res.body.message).toBe("You own Saltmere.");
    });

    it("refuses a fourth player on the Free plan", async () => {
      // Three links made while billing was off, before the plan applied.
      const tokens = [await invite(owner), await invite(owner)];
      const third = await invite(owner);
      const fourth = await invite(owner);
      process.env.BILLING_ENABLED = "true";
      for (const [i, token] of [...tokens, third].entries()) {
        const player = await signIn(`Player${i}`);
        await as(player, "post", `/v1/invites/${token}/accept`).expect(201);
      }
      const late = await signIn("Late");

      const res = await as(late, "post", `/v1/invites/${fourth}/accept`).expect(
        403,
      );

      expect(res.body.message).toBe(
        "Saltmere has all the players its plan allows (3).",
      );
      expect(await membership(late.userId)).toBeNull();
    });

    it("refuses a GM invite once every seat is taken", async () => {
      const ravi = await join("AUTHOR", "Ravi");
      const token = await invite(owner, { role: "AUTHOR" });
      process.env.BILLING_ENABLED = "true";
      await giveTeamSeats(2);
      const priya = await signIn("Priya");

      const res = await as(priya, "post", `/v1/invites/${token}/accept`).expect(
        403,
      );

      expect(res.body.message).toBe(
        "The plan's one GM seat is in use. The world's owner can add a seat on their account page.",
      );
      expect(await membership(priya.userId)).toBeNull();
      expect(await membership(ravi.userId)).toEqual({
        role: "AUTHOR",
        status: "ACTIVE",
        isAdmin: true,
      });
    });

    it("brings back a removed member with the new invite's role", async () => {
      const mira = await join("PLAYER", "Mira");
      await as(owner, "delete", members(`/${mira.memberId}`)).expect(204);
      const token = await invite(owner, { role: "AUTHOR", isAdmin: false });

      await as(mira, "post", `/v1/invites/${token}/accept`).expect(201);

      expect(await membership(mira.userId)).toEqual({
        role: "AUTHOR",
        status: "ACTIVE",
        isAdmin: false,
      });
    });
  });

  describe("making invites", () => {
    it("shows the link once and stores only its hash", async () => {
      const res = await as(owner, "post", members("/invites"))
        .send({ role: "PLAYER", expiresInDays: 7, maxUses: 3 })
        .expect(201);

      const token = new URL(res.body.url).pathname.split("/").pop()!;
      const stored = await prisma.worldInvite.findFirstOrThrow({
        where: { projectId },
      });
      expect(stored.tokenHash).not.toContain(token);
      expect(JSON.stringify(stored)).not.toContain(token);
      expect(res.body.invite).toMatchObject({
        role: "PLAYER",
        maxUses: 3,
        uses: 0,
        createdBy: "Dana",
      });
    });

    it("refuses a player link that would promise more places than the plan has", async () => {
      process.env.BILLING_ENABLED = "true";
      await invite(owner, { role: "PLAYER", maxUses: 2 });

      const res = await as(owner, "post", members("/invites"))
        .send({ role: "PLAYER", expiresInDays: 7, maxUses: 2 })
        .expect(403);

      expect(res.body.message).toBe(
        "Saltmere has 1 of 3 player places free, counting places held by unused invite links. Revoke a link or remove someone to free a place.",
      );
    });

    it("refuses a GM invite on the Pro plan", async () => {
      process.env.BILLING_ENABLED = "true";
      await prisma.subscription.create({
        data: { userId: owner.userId, plan: "PRO", status: "ACTIVE" },
      });

      const res = await as(owner, "post", members("/invites"))
        .send({ role: "AUTHOR", expiresInDays: 7 })
        .expect(403);

      expect(res.body.message).toBe(
        "GMs need the Team plan. The world's owner can change the plan on their account page.",
      );
    });

    it("lets an admin GM invite players but not GMs", async () => {
      const ravi = await join("AUTHOR", "Ravi");

      await invite(ravi, { role: "PLAYER" });
      const res = await as(ravi, "post", members("/invites"))
        .send({ role: "AUTHOR", expiresInDays: 7 })
        .expect(403);

      expect(res.body.message).toBe(
        "Only the world's owner can invite GMs, because each one takes a paid seat.",
      );
    });

    it("stops a revoked link from working", async () => {
      const token = await invite(owner);
      const { id } = await prisma.worldInvite.findFirstOrThrow({
        where: { projectId },
      });

      await as(owner, "delete", members(`/invites/${id}`)).expect(204);

      const preview = await request(app.getHttpServer())
        .get(`/v1/invites/${token}`)
        .expect(200);
      expect(preview.body.state).toBe("revoked");
    });
  });

  describe("roles and admin rights", () => {
    it("lets the owner make a player a GM, keeping their characters", async () => {
      const mira = await join("PLAYER", "Mira", { characterId: kaelId });

      const res = await as(owner, "patch", members(`/${mira.memberId}`))
        .send({ role: "AUTHOR" })
        .expect(200);

      expect(res.body).toMatchObject({
        role: "AUTHOR",
        isAdmin: true,
        characters: [{ id: kaelId, slug: "kael", name: "Kael" }],
      });
    });

    it("refuses to make a player a GM with no free seat", async () => {
      const mira = await join("PLAYER", "Mira");
      process.env.BILLING_ENABLED = "true";
      await giveTeamSeats(1);

      const res = await as(owner, "patch", members(`/${mira.memberId}`))
        .send({ role: "AUTHOR" })
        .expect(403);

      expect(res.body.message).toBe(
        "The plan has no GM seats beyond the owner's. The world's owner can add a seat on their account page.",
      );
      expect((await membership(mira.userId))?.role).toBe("PLAYER");
    });

    it("lets the owner turn a GM's admin rights off", async () => {
      const ravi = await join("AUTHOR", "Ravi");

      await as(owner, "patch", members(`/${ravi.memberId}`))
        .send({ isAdmin: false })
        .expect(200);

      expect((await membership(ravi.userId))?.isAdmin).toBe(false);
    });

    it("refuses an admin GM who tries to change another member's role or rights", async () => {
      const ravi = await join("AUTHOR", "Ravi");
      const priya = await join("AUTHOR", "Priya");
      const mira = await join("PLAYER", "Mira");

      await as(ravi, "patch", members(`/${priya.memberId}`))
        .send({ isAdmin: false })
        .expect(403);
      await as(ravi, "patch", members(`/${mira.memberId}`))
        .send({ role: "AUTHOR" })
        .expect(403);

      expect(await membership(priya.userId)).toEqual({
        role: "AUTHOR",
        status: "ACTIVE",
        isAdmin: true,
      });
      expect((await membership(mira.userId))?.role).toBe("PLAYER");
    });

    it("refuses an admin GM who tries to remove another admin GM", async () => {
      const ravi = await join("AUTHOR", "Ravi");
      const priya = await join("AUTHOR", "Priya");

      const res = await as(
        ravi,
        "delete",
        members(`/${priya.memberId}`),
      ).expect(403);

      expect(res.body.message).toBe("Only the world's owner can remove a GM.");
      expect((await membership(priya.userId))?.status).toBe("ACTIVE");
    });

    it("lets an admin GM remove a player, whose characters stay unassigned", async () => {
      const ravi = await join("AUTHOR", "Ravi");
      const mira = await join("PLAYER", "Mira", { characterId: kaelId });

      await as(ravi, "delete", members(`/${mira.memberId}`)).expect(204);

      expect((await membership(mira.userId))?.status).toBe("REMOVED");
      expect(
        await prisma.entity.findUniqueOrThrow({
          where: { id: kaelId },
          select: { name: true },
        }),
      ).toEqual({ name: "Kael" });
      expect(await prisma.characterAssignment.count()).toBe(0);
    });

    it("refuses a GM without admin rights who tries to invite or remove", async () => {
      const priya = await join("AUTHOR", "Priya", { isAdmin: false });
      const mira = await join("PLAYER", "Mira");

      await as(priya, "post", members("/invites"))
        .send({ role: "PLAYER", expiresInDays: 7 })
        .expect(403);
      await as(priya, "delete", members(`/${mira.memberId}`)).expect(403);

      expect((await membership(mira.userId))?.status).toBe("ACTIVE");
    });
  });

  describe("character assignment", () => {
    it("gives one character to two players who share it", async () => {
      const mira = await join("PLAYER", "Mira");
      const tom = await join("PLAYER", "Tom");

      for (const player of [mira, tom]) {
        await as(owner, "put", members(`/${player.memberId}/characters`))
          .send({ entityIds: [kaelId] })
          .expect(200);
      }

      const list = await as(owner, "get", members()).expect(200);
      const players = list.body.members
        .filter((m: { role: string }) => m.role === "PLAYER")
        .map((m: { name: string; characters: { name: string }[] }) => [
          m.name,
          m.characters.map((c) => c.name),
        ]);
      expect(players).toEqual([
        ["Mira", ["Kael"]],
        ["Tom", ["Kael"]],
      ]);
    });

    it("replaces a player's characters, so a character can move to someone else", async () => {
      const mira = await join("PLAYER", "Mira", { characterId: kaelId });
      const tom = await join("PLAYER", "Tom");

      await as(owner, "put", members(`/${mira.memberId}/characters`))
        .send({ entityIds: [] })
        .expect(200);
      const res = await as(owner, "put", members(`/${tom.memberId}/characters`))
        .send({ entityIds: [kaelId] })
        .expect(200);

      expect(res.body.characters).toEqual([
        { id: kaelId, slug: "kael", name: "Kael" },
      ]);
      expect(
        await prisma.characterAssignment.findMany({
          select: { memberId: true, entityId: true },
        }),
      ).toEqual([{ memberId: tom.memberId, entityId: kaelId }]);
    });

    it("refuses something that is not a character of this world", async () => {
      const mira = await join("PLAYER", "Mira");
      const place = await as(owner, "post", `/v1/projects/${slug}/entities`)
        .send({ type: "LOCATION", name: "Saltmere Docks" })
        .expect(201);

      const res = await as(
        owner,
        "put",
        members(`/${mira.memberId}/characters`),
      )
        .send({ entityIds: [place.body.id] })
        .expect(400);

      expect(res.body.message).toBe(
        `Not a character in this world: ${place.body.id}`,
      );
    });
  });

  describe("access for each role", () => {
    const world = (path = "") => `/v1/projects/${slug}${path}`;

    it("lets a GM without admin rights edit the world but not its settings", async () => {
      const priya = await join("AUTHOR", "Priya", { isAdmin: false });

      await as(priya, "get", world("/entities")).expect(200);
      await as(priya, "post", world("/lore"))
        .send({ title: "The Feast", content: "Wine." })
        .expect(201);
      await as(priya, "put", world("/timeline-config"))
        .send({ timelineMode: "standard" })
        .expect(200);
      await as(priya, "patch", world()).send({ name: "Taken" }).expect(403);
      await as(priya, "get", world("/export")).expect(403);
      await as(priya, "delete", world()).expect(403);
    });

    it("lets a GM with admin rights change settings and export, but not delete the world", async () => {
      const ravi = await join("AUTHOR", "Ravi");

      await as(ravi, "patch", world())
        .send({ visibility: "UNLISTED" })
        .expect(200);
      await as(ravi, "get", world("/export")).expect(200);
      await as(ravi, "delete", world()).expect(403);
    });

    it("keeps a player out of the workspace until the player filter exists", async () => {
      const mira = await join("PLAYER", "Mira", { characterId: kaelId });

      await as(mira, "get", world()).expect(403);
      await as(mira, "get", world("/entities")).expect(403);
      await as(mira, "patch", world("/entities/kael"))
        .send({ summary: "Changed" })
        .expect(403);
      await as(mira, "get", members()).expect(403);
      const me = await as(mira, "get", members("/me")).expect(200);

      expect(me.body).toEqual({
        world: {
          slug,
          name: "Saltmere",
          description: null,
          kind: "GAME",
          theme: "loreum",
          ownerName: "Dana",
        },
        role: "PLAYER",
        isAdmin: false,
        status: "ACTIVE",
        characters: [{ id: kaelId, slug: "kael", name: "Kael" }],
      });
    });

    it("gives a removed member the 404 a stranger gets", async () => {
      const ravi = await join("AUTHOR", "Ravi");
      await as(owner, "delete", members(`/${ravi.memberId}`)).expect(204);

      await as(ravi, "get", world("/entities")).expect(404);
      await as(ravi, "get", members("/me")).expect(404);
    });

    it("lists shared worlds for the member", async () => {
      const ravi = await join("AUTHOR", "Ravi");

      const res = await as(ravi, "get", "/v1/memberships").expect(200);

      expect(res.body).toEqual([
        {
          slug,
          name: "Saltmere",
          description: null,
          kind: "GAME",
          theme: "loreum",
          role: "AUTHOR",
          isAdmin: true,
          status: "ACTIVE",
        },
      ]);
    });

    it("shows a GM only their own API keys, and the owner every key", async () => {
      const ravi = await join("AUTHOR", "Ravi");
      const keys = module.get(ApiKeysService);
      await keys.create(projectId, owner.userId, { name: "Dana's key" });
      await keys.create(projectId, ravi.userId, { name: "Ravi's key" });

      const mine = await as(ravi, "get", world("/api-keys")).expect(200);
      const all = await as(owner, "get", world("/api-keys")).expect(200);

      expect(mine.body.map((k: { name: string }) => k.name)).toEqual([
        "Ravi's key",
      ]);
      expect(all.body.map((k: { name: string }) => k.name).sort()).toEqual([
        "Dana's key",
        "Ravi's key",
      ]);
    });

    it("treats members as strangers and hides the members routes while collaboration is off", async () => {
      const ravi = await join("AUTHOR", "Ravi");
      process.env.COLLABORATION_ENABLED = "false";

      await as(ravi, "get", world("/entities")).expect(404);
      await as(owner, "get", members()).expect(404);
      await as(owner, "get", world("/entities")).expect(200);
    });
  });
});
