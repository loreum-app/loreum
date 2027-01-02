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
import type { INestApplication } from "@nestjs/common";
import { JwtService } from "@nestjs/jwt";
import type { TestingModule } from "@nestjs/testing";
import request from "supertest";
import { WebSocket } from "ws";
import * as Y from "yjs";
import { VIEW_AS_HEADER, type CollabTicketRequest } from "@loreum/types";
import { PlanLimitsService } from "../billing/plan-limits.service";
import { PrismaService } from "../prisma/prisma.service";
import { ProjectsService } from "../projects/projects.service";
import { SharedRedis } from "../redis/shared-redis";
import {
  collabTabs,
  createCollabApp,
  eventually,
  openSocket,
  socketUrl,
  upgradeStatus,
  WEB_ORIGIN,
  sharedText,
  type InMemoryRoomDocuments,
} from "../test/collab";
import { cleanDatabase } from "../test/helpers";
import {
  worldMembersFixture,
  type Member,
  type Session,
} from "../test/world-members";
import { VIEW_AS_WRITE_REFUSED } from "../world-access/world-viewer";
import { AccessChanges, type AccessChange } from "./access-changes";
import { CollabAccess } from "./collab-access";
import { CollabBus } from "./collab-bus";
import { CollabRooms } from "./collab-rooms";

describe("Writing together", () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let module: TestingModule;
  let documents: InMemoryRoomDocuments;
  let fixture: ReturnType<typeof worldMembersFixture>;
  let tabs: ReturnType<typeof collabTabs>;

  let owner: Session;
  let author: Member;
  let player: Member;
  let slug: string;
  let projectId: string;
  let articleId: string;
  let article: CollabTicketRequest;
  let articleRecord: CollabTicketRequest;

  beforeAll(async () => {
    process.env.COLLABORATION_ENABLED = "true";
    process.env.BILLING_ENABLED = "false";
    ({ app, prisma, module, documents } = await createCollabApp({
      // Long, so that only announced changes can close a socket in a test.
      accessCheckMs: 600_000,
      saveAfterMs: 50,
      saveAtLeastMs: 200,
    }));
    fixture = worldMembersFixture(app, prisma, module);
    tabs = collabTabs(app, fixture.as);
  });

  afterAll(async () => {
    delete process.env.COLLABORATION_ENABLED;
    delete process.env.CO_EDITING_ENABLED;
    await app.close();
  });

  beforeEach(async () => {
    await cleanDatabase(prisma);
    owner = await fixture.signIn("Dana");
    const project = await module
      .get(ProjectsService)
      .create(owner.userId, { name: "Saltmere", kind: "TABLETOP" });
    slug = project.slug;
    projectId = project.id;
    author = await fixture.join(owner, slug, "AUTHOR", "Ravi");
    player = await fixture.join(owner, slug, "PLAYER", "Mira");
    const row = await prisma.loreArticle.create({
      data: { projectId, title: "Tides", slug: "tides", content: "" },
    });
    articleId = row.id;
    article = sharedText("LoreArticle", articleId, "content");
    articleRecord = { model: "LoreArticle", id: articleId };
  });

  afterEach(() => tabs.closeAll());

  const askTicket = (session: Session, body: object, world = slug) =>
    fixture
      .as(session, "post", `/v1/projects/${world}/collab/tickets`)
      .send(body);

  describe("a shared text", () => {
    it("shows each author what the other types, and stores it", async () => {
      const dana = await tabs.join(owner, slug, article);
      const ravi = await tabs.join(author, slug, article);

      dana.type("The tide ");
      await eventually(() => expect(ravi.text).toBe("The tide "));
      ravi.type("turns.");

      await eventually(() => {
        expect(dana.text).toBe("The tide turns.");
        expect(documents.textOf(dana.room)).toBe("The tide turns.");
      });
      expect(new Set(documents.contributors.flat())).toEqual(
        new Set([owner.userId, author.userId]),
      );
    });

    it("tells everyone in the room who is there as people come and go", async () => {
      const dana = await tabs.join(owner, slug, article);
      const ravi = await tabs.join(author, slug, article);
      const names = () => dana.people.map(({ name, mode }) => ({ name, mode }));

      await eventually(() =>
        expect(names()).toEqual([
          { name: "Dana", mode: "edit" },
          { name: "Ravi", mode: "edit" },
        ]),
      );
      ravi.tab.leave();
      await eventually(() =>
        expect(names()).toEqual([{ name: "Dana", mode: "edit" }]),
      );
    });

    it("joins several rooms on one socket", async () => {
      const tab = tabs.open();
      const text = await tab.join(await tabs.ticket(owner, slug, article));
      const record = await tab.join(
        await tabs.ticket(owner, slug, articleRecord),
      );

      expect([text.refusal, record.refusal]).toEqual([null, null]);
      await eventually(() =>
        expect([text.people.length, record.people.length]).toEqual([1, 1]),
      );
    });

    it("lets a read-only Author/GM read and not type", async () => {
      await prisma.worldMember.update({
        where: { id: author.memberId },
        data: { status: "READ_ONLY", statusReason: null },
      });
      const dana = await tabs.join(owner, slug, article);
      const ravi = await tabs.join(author, slug, article);
      dana.type("Hers");
      await eventually(() => expect(ravi.text).toBe("Hers"));

      ravi.type(" and mine");
      dana.type(" alone");

      await eventually(() =>
        expect(documents.textOf(dana.room)).toBe("Hers alone"),
      );
      expect(dana.text).toBe("Hers alone");
    });

    it("ignores changes sent to a record's room, which has no text", async () => {
      const dana = await tabs.join(owner, slug, articleRecord);
      const ravi = await tabs.join(author, slug, articleRecord);

      dana.type("Hidden here");
      dana.provider.setAwarenessField("cursor", null);

      await eventually(() => expect(ravi.others).toHaveLength(1));
      expect(ravi.text).toBe("");
    });
  });

  it("tells authors, and nobody else, that texts are written together", async () => {
    const flagFor = async (session: Session) =>
      (await fixture.as(session, "get", `/v1/projects/${slug}`).expect(200))
        .body.coEditingEnabled;
    const seen = {
      owner: await flagFor(owner),
      author: await flagFor(author),
      player: await flagFor(player),
    };
    process.env.CO_EDITING_ENABLED = "false";
    const turnedOff = await flagFor(owner);
    process.env.CO_EDITING_ENABLED = "true";

    expect({ ...seen, turnedOff }).toEqual({
      owner: true,
      author: true,
      player: undefined,
      turnedOff: false,
    });
  });

  describe("who gets a ticket", () => {
    it("refuses a player the same way for records that exist and that don't", async () => {
      const secret = await prisma.loreArticle.create({
        data: {
          projectId,
          title: "The traitor",
          slug: "the-traitor",
          content: "",
          secret: true,
        },
      });
      const answers = [];
      for (const id of [articleId, secret.id, "no-such-record"]) {
        const res = await askTicket(player, { ...article, id });
        answers.push({ status: res.status, body: res.body });
      }

      expect(answers[0]!.status).toBe(403);
      expect(answers).toEqual([answers[0], answers[0], answers[0]]);
      expect(JSON.stringify(answers)).not.toMatch(/secret|traitor|article/i);
    });

    it("says who joins with the ticket, and with what rights", async () => {
      const res = await askTicket(author, article).expect(201);

      expect(res.body).toEqual({
        room: expect.any(String),
        ticket: expect.any(String),
        userId: author.userId,
        mode: "edit",
        epoch: "in-memory",
      });
    });

    it("lets authors see each other on a quest, a conversation, and a map", async () => {
      const data = { projectId, name: "Relay", slug: "relay" };
      const records = [
        ["Quest", await prisma.quest.create({ data })],
        ["Conversation", await prisma.conversation.create({ data })],
        [
          "Map",
          await prisma.map.create({ data: { ...data, width: 8, height: 8 } }),
        ],
      ] as const;
      for (const [model, { id }] of records) {
        await askTicket(author, { model, id }).expect(201);
        await askTicket(author, { model, id: "no-such-record" }).expect(404);
      }
    });

    it("answers a stranger as if the world did not exist", async () => {
      const stranger = await fixture.signIn("Stranger");

      const hidden = await askTicket(stranger, article);
      const missing = await askTicket(stranger, article, "no-such-world");

      expect(hidden.status).toBe(404);
      expect(hidden.body).toEqual(missing.body);
    });

    it("refuses someone who is not signed in, and a request without the CSRF token", async () => {
      const path = `/v1/projects/${slug}/collab/tickets`;
      const server = app.getHttpServer();

      await request(server).post(path).send(article).expect(401);
      await request(server)
        .post(path)
        .set("Cookie", owner.cookie)
        .send(article)
        .expect(403);
    });

    it("refuses an owner who is viewing the world as a player", async () => {
      const res = await askTicket(owner, article).set(
        VIEW_AS_HEADER,
        player.memberId,
      );

      expect({ status: res.status, message: res.body.message }).toEqual({
        status: 403,
        message: VIEW_AS_WRITE_REFUSED,
      });
    });

    it("refuses a record of another world", async () => {
      const other = await module
        .get(ProjectsService)
        .create(owner.userId, { name: "Elsewhere" });

      await askTicket(owner, article, other.slug).expect(404);
    });

    it.each([
      ["an unknown record type", { model: "User", id: "a" }],
      ["a field that isn't a shared text", { model: "Scene", field: "slug" }],
      ["an id that isn't one", { model: "Scene", id: "a/b" }],
    ])("refuses %s", async (_what, body) => {
      await askTicket(owner, { id: articleId, ...body }).expect(400);
    });
  });

  describe("what a ticket is good for", () => {
    it("admits only once", async () => {
      const ticket = await tabs.ticket(owner, slug, article);
      const first = await tabs.open().join(ticket);
      const second = await tabs.open().join(ticket);

      expect([first.refusal, second.refusal]).toEqual([null, "ticket"]);
    });

    it("admits only to its own record", async () => {
      const { ticket } = await tabs.ticket(owner, slug, articleRecord);
      const { room } = await tabs.ticket(owner, slug, article);

      expect((await tabs.open().join({ room, ticket })).refusal).toBe("ticket");
    });

    it("lasts 60 seconds", async () => {
      const { ticket } = await tabs.ticket(owner, slug, article);
      const { iat, exp } = module
        .get(JwtService, { strict: false })
        .decode<{ iat: number; exp: number }>(ticket);

      expect(exp - iat).toBe(60);
    });

    it("is not accepted as a session, nor a session as a ticket", async () => {
      const { room, ticket } = await tabs.ticket(owner, slug, article);
      const session = /auth_token=([^;]+)/.exec(owner.cookie)![1]!;

      await request(app.getHttpServer())
        .get(`/v1/projects/${slug}`)
        .set("Cookie", `auth_token=${ticket}`)
        .expect(401);
      const joined = await tabs.open().join({ room, ticket: session });
      expect(joined.refusal).toBe("ticket");
    });

    it("refuses someone removed since it was issued", async () => {
      const ticket = await tabs.ticket(author, slug, article);
      await fixture
        .as(owner, "delete", `/v1/projects/${slug}/members/${author.memberId}`)
        .expect(204);

      expect((await tabs.open().join(ticket)).refusal).toBe("access");
    });

    it("refuses another person's ticket on a socket that is in use", async () => {
      const dana = await tabs.join(owner, slug, article);
      const joined = await dana.tab.join(
        await tabs.ticket(author, slug, articleRecord),
      );

      expect(joined.refusal).toBe("ticket");
    });

    it("refuses a text whose record is gone", async () => {
      const ticket = await tabs.ticket(owner, slug, article);
      documents.gone.add(ticket.room);

      expect((await tabs.open().join(ticket)).refusal).toBe("gone");
    });
  });

  describe("opening a socket", () => {
    it.each([
      ["another site", "https://evil.example"],
      ["the web origin with a suffix", "http://localhost:3020.evil.example"],
      ["the web origin with a slash", "http://localhost:3020/"],
      ["the web origin in capitals", "HTTP://LOCALHOST:3020"],
    ])("refuses %s", async (_what, origin) => {
      expect(await upgradeStatus(openSocket(app, origin))).toBe(403);
    });

    it("refuses a client that names no origin", async () => {
      const socket = openSocket(app, "");
      expect(await upgradeStatus(socket)).toBe(403);
    });

    it("answers a plain request to the path with 404", async () => {
      await request(app.getHttpServer()).get("/v1/collab").expect(404);
    });

    it("answers a request to upgrade another path with 404", async () => {
      const socket = new WebSocket(`${socketUrl(app)}-other`, {
        origin: WEB_ORIGIN,
      });
      expect(await upgradeStatus(socket)).toBe(404);
    });
  });

  describe("losing access", () => {
    const lostAccess = { code: 4403, reason: "access changed" };

    it("closes the sockets of a removed Author/GM and nobody else's", async () => {
      const dana = await tabs.join(owner, slug, article);
      const ravi = await tabs.join(author, slug, article);

      await fixture
        .as(owner, "delete", `/v1/projects/${slug}/members/${author.memberId}`)
        .expect(204);

      expect(await ravi.tab.closed).toEqual(lostAccess);
      await eventually(() =>
        expect(dana.people.map((person) => person.name)).toEqual(["Dana"]),
      );
      await askTicket(author, article).expect(404);
    });

    it("closes the sockets of an Author/GM who became a player", async () => {
      const ravi = await tabs.join(author, slug, article);

      await fixture
        .as(owner, "patch", `/v1/projects/${slug}/members/${author.memberId}`)
        .send({ role: "PLAYER" })
        .expect(200);

      expect(await ravi.tab.closed).toEqual(lostAccess);
      await askTicket(author, article).expect(403);
    });

    it("closes the sockets of a session that signs out, and not the person's others", async () => {
      const here = await tabs.join(owner, slug, article);
      const other = await tabs.join(author, slug, article);

      await fixture.as(owner, "post", "/v1/auth/logout").expect((res) => {
        expect(res.status).toBeLessThan(300);
      });

      expect(await here.tab.closed).toEqual(lostAccess);
      await eventually(() =>
        expect(other.people.map((person) => person.name)).toEqual(["Ravi"]),
      );
    });

    it("closes the sockets of a deleted world", async () => {
      const ravi = await tabs.join(author, slug, article);

      await fixture
        .as(owner, "delete", `/v1/projects/${slug}`)
        .expect((res) => expect(res.status).toBeLessThan(300));

      expect(await ravi.tab.closed).toEqual(lostAccess);
    });

    it("closes the sockets of a world that becomes read-only, which then opens for reading", async () => {
      const kept = await module
        .get(ProjectsService)
        .create(owner.userId, { name: "Kept" });
      await prisma.project.updateMany({ data: { grandfathered: false } });
      await prisma.subscription.create({
        data: {
          userId: owner.userId,
          plan: "FREE",
          status: "ACTIVE",
          overLimitSince: new Date("2026-01-01T00:00:00Z"),
          readOnlyAfter: new Date("2026-01-15T00:00:00Z"),
        },
      });
      const dana = await tabs.join(owner, slug, article);
      process.env.BILLING_ENABLED = "true";
      try {
        await module.get(PlanLimitsService).keepWorld(owner.userId, kept.id);

        expect(await dana.tab.closed).toEqual(lostAccess);
        const again = await askTicket(owner, article).expect(201);
        expect(again.body.mode).toBe("read");
      } finally {
        process.env.BILLING_ENABLED = "false";
      }
    });
  });

  describe("access that changes during a join", () => {
    /**
     * Makes the next access check read the database and then wait with its
     * answer until `release` is called.
     */
    function holdNextCheck() {
      const access = module.get(CollabAccess, { strict: false });
      const check = access.check.bind(access);
      let release!: () => void;
      const released = new Promise<void>((resolve) => (release = resolve));
      let reached!: () => void;
      const waiting = new Promise<void>((resolve) => (reached = resolve));
      const spy = vi
        .spyOn(access, "check")
        .mockImplementationOnce(async (who) => {
          const grant = await check(who);
          reached();
          await released;
          return grant;
        });
      return { spy, waiting, release };
    }

    /** Announces a change; resolves once this process has received it. */
    async function announce(change: AccessChange): Promise<void> {
      const received = new Promise<void>((resolve) =>
        module
          .get(CollabBus, { strict: false })
          .subscribe("access-changed", (other) => {
            if (JSON.stringify(other) === JSON.stringify(change)) resolve();
          }),
      );
      await module.get(AccessChanges, { strict: false }).publish(change);
      await received;
    }

    it("checks a join once while the access of others changes", async () => {
      const ticket = await tabs.ticket(author, slug, article);
      const { spy, waiting, release } = holdNextCheck();
      try {
        const joining = tabs.open().join(ticket);
        await waiting;
        await announce({ projectId: "another-world" });
        await announce({ ownerId: "another-owner" });
        await announce({ userId: owner.userId });
        release();

        expect((await joining).refusal).toBeNull();
        expect(spy).toHaveBeenCalledTimes(1);
      } finally {
        spy.mockRestore();
      }
    });

    it.each([
      ["the world", () => ({ projectId })],
      ["the world's owner", () => ({ ownerId: owner.userId })],
      ["the person", () => ({ userId: author.userId })],
    ])(
      "refuses someone who lost access during the join, announced for %s",
      async (_what, change) => {
        const ticket = await tabs.ticket(author, slug, article);
        const { spy, waiting, release } = holdNextCheck();
        try {
          const joining = tabs.open().join(ticket);
          await waiting;
          await prisma.worldMember.delete({ where: { id: author.memberId } });
          await announce(change());
          release();

          expect((await joining).refusal).toBe("access");
        } finally {
          spy.mockRestore();
        }
      },
    );
  });

  it("drops what someone sent before losing access and the server had not applied", async () => {
    const dana = await tabs.join(owner, slug, article);
    const ravi = await tabs.join(author, slug, article);
    ravi.type("Kept. ");
    await eventually(() => expect(dana.text).toBe("Kept. "));

    // Holds the next message that the server has received.
    const { extensions } = module.get(CollabRooms, { strict: false })["server"]
      .configuration;
    let release!: () => void;
    const released = new Promise<void>((resolve) => (release = resolve));
    let reached!: () => void;
    const waiting = new Promise<void>((resolve) => (reached = resolve));
    const hold = {
      beforeHandleMessage: () => {
        reached();
        return released;
      },
    };
    extensions.unshift(hold);
    try {
      ravi.type("Too late. ");
      await waiting;
      await fixture
        .as(owner, "delete", `/v1/projects/${slug}/members/${author.memberId}`)
        .expect(204);
      await ravi.tab.closed;
    } finally {
      extensions.splice(extensions.indexOf(hold), 1);
      release();
    }
    dana.type("Hers.");

    await eventually(() =>
      expect(documents.textOf(dana.room)).toBe("Kept. Hers."),
    );
    expect(dana.text).toBe("Kept. Hers.");
  });

  describe("identity", () => {
    it("stamps presence with the signed-in person, whatever the client claims", async () => {
      const dana = await tabs.join(owner, slug, article);
      const ravi = await tabs.join(author, slug, article);

      ravi.provider.awareness!.setLocalState({
        user: { name: "Dana", userId: owner.userId, color: "red" },
        cursor: { anchor: "<script>", head: null },
        extra: "x",
      });

      await eventually(() => expect(dana.others).toHaveLength(1));
      const roster = dana.people.find((person) => person.name === "Ravi");
      expect(dana.others).toEqual([{ user: roster, cursor: null }]);
    });

    it("passes on where someone's cursor is", async () => {
      const dana = await tabs.join(owner, slug, article);
      const ravi = await tabs.join(author, slug, article);
      ravi.type("Sea");
      const position = Y.relativePositionToJSON(
        Y.createRelativePositionFromTypeIndex(
          ravi.provider.document.getText("text"),
          1,
        ),
      );

      ravi.provider.setAwarenessField("cursor", {
        anchor: position,
        head: position,
      });

      await eventually(() =>
        expect(dana.others.map((other) => other.cursor)).toEqual([
          {
            anchor: expect.objectContaining(position),
            head: expect.objectContaining(position),
          },
        ]),
      );
    });

    it("keeps one client from changing or removing another's presence", async () => {
      const dana = await tabs.join(owner, slug, article);
      const ravi = await tabs.join(author, slug, article);
      dana.provider.setAwarenessField("cursor", null);
      await eventually(() => expect(ravi.others).toHaveLength(1));

      // Ravi's browser speaks for Dana's client: first a state, then a removal.
      const clientId = dana.provider.document.clientID;
      const awareness = ravi.provider.awareness!;
      for (const state of [{ user: { name: "Fake" } }, null]) {
        const { clock } = awareness.meta.get(clientId)!;
        awareness.meta.set(clientId, { clock: clock + 5, lastUpdated: 0 });
        if (state) awareness.states.set(clientId, state);
        else awareness.states.delete(clientId);
        awareness.emit("update", [
          { added: [], updated: [clientId], removed: [] },
          "local",
        ]);
      }
      ravi.provider.setAwarenessField("cursor", null);

      await eventually(() => expect(dana.others).toHaveLength(1));
      const late = await tabs.join(author, slug, article);
      await eventually(() =>
        expect(late.others.map((other) => other.user.name).sort()).toEqual([
          "Dana",
          "Ravi",
        ]),
      );
    });
  });

  it("reports open rooms and sockets in the health check", async () => {
    await eventually(async () => {
      const idle = await request(app.getHttpServer()).get("/v1/health");
      expect(idle.body.coEditing).toEqual({
        state: "open",
        rooms: 0,
        sockets: 0,
      });
    });
    await tabs.join(owner, slug, article);

    const res = await request(app.getHttpServer()).get("/v1/health");

    expect(res.body).toEqual({
      status: "healthy",
      checks: { database: "ok" },
      queueWorkers: "running",
      coEditing: { state: "open", rooms: 1, sockets: 1 },
    });
  });

  it("refuses tickets while Redis can't mark them as used", async () => {
    const ticket = await tabs.ticket(owner, slug, article);
    const redis = module.get(SharedRedis, { strict: false });
    const set = redis.set.bind(redis);
    redis.set = (() =>
      Promise.reject(new Error("down"))) as unknown as typeof redis.set;
    try {
      expect((await tabs.open().join(ticket)).refusal).toBe("unavailable");
    } finally {
      redis.set = set;
    }
  });
});
