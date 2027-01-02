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
import type { TestingModule } from "@nestjs/testing";
import * as Y from "yjs";
import type { CollabNotice, CollabTicketRequest } from "@loreum/types";
import { PrismaService } from "../prisma/prisma.service";
import { ProjectsService } from "../projects/projects.service";
import { SharedRedis } from "../redis/shared-redis";
import {
  collabTabs,
  createCollabApp,
  eventually,
  openSocket,
  upgradeStatus,
  waitingParts,
  sharedText,
  type InMemoryRoomDocuments,
} from "../test/collab";
import { cleanDatabase } from "../test/helpers";
import { worldMembersFixture, type Session } from "../test/world-members";
import { CollabAccess } from "./collab-access";
import { CollabLimits } from "./collab-limits";
import { CollabRooms } from "./collab-rooms";

/** The limits every test starts with; some lower others for themselves. */
const lowered: CollabLimits = {
  ...new CollabLimits(),
  messageBytes: 20_000,
  roomBytes: 10_000,
  saveAfterMs: 20,
  saveRetryMs: 100,
  joinMs: 1_500,
  closeMs: 500,
  heartbeatMs: 500,
  accessCheckMs: 100,
  accessStaleMs: 1_000,
};

describe("Limits on the co-editing socket", () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let module: TestingModule;
  let documents: InMemoryRoomDocuments;
  let limits: CollabLimits;
  let fixture: ReturnType<typeof worldMembersFixture>;
  let tabs: ReturnType<typeof collabTabs>;

  let owner: Session;
  let slug: string;
  let projectId: string;
  let article: CollabTicketRequest;

  beforeAll(async () => {
    process.env.COLLABORATION_ENABLED = "true";
    ({ app, prisma, module, documents } = await createCollabApp(lowered));
    limits = module.get(CollabLimits, { strict: false });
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
      .create(owner.userId, { name: "Saltmere" });
    slug = project.slug;
    projectId = project.id;
    article = await newArticle("tides");
  });

  afterEach(async () => {
    tabs.closeAll();
    documents.failure = null;
    Object.assign(limits, lowered);
    await eventually(async () => {
      const res = await fixture.as(owner, "get", "/v1/health");
      expect(res.body.coEditing).toMatchObject({ rooms: 0, sockets: 0 });
    });
  });

  async function newArticle(title: string): Promise<CollabTicketRequest> {
    const row = await prisma.loreArticle.create({
      data: { projectId, title, slug: title, content: "" },
    });
    return sharedText("LoreArticle", row.id, "content");
  }

  it("closes a socket that sends too many messages", async () => {
    Object.assign(limits, { messageBurst: 20, messagesPerSecond: 1 });
    const dana = await tabs.join(owner, slug, article);

    for (let i = 0; i < 30; i += 1) dana.type("x");

    expect(await dana.tab.closed).toEqual({ code: 4429, reason: "limit" });
  });

  it("closes a socket that makes the server do too much work", async () => {
    Object.assign(limits, { byteBurst: 10_000, bytesPerSecond: 1 });
    const dana = await tabs.join(owner, slug, article);
    dana.type("a".repeat(4_000));

    // Each asks the server to encode the whole text.
    dana.provider.forceSync();
    dana.provider.forceSync();
    dana.provider.forceSync();

    expect(await dana.tab.closed).toEqual({ code: 4429, reason: "limit" });
  });

  it("closes a socket that sends a message over the size limit", async () => {
    const dana = await tabs.join(owner, slug, article);
    dana.tab.sendRaw(new Uint8Array(20_001));
    expect((await dana.tab.closed).code).toBe(1009);
  });

  it("closes a socket that sends text frames", async () => {
    const dana = await tabs.join(owner, slug, article);
    dana.tab.sendRaw("hello");
    expect((await dana.tab.closed).code).toBe(1003);
  });

  it("survives messages that make no sense", async () => {
    const dana = await tabs.join(owner, slug, article);
    const other = tabs.open();
    await eventually(() => expect(other.connection.status).toBe("connected"));
    other.sendRaw(Uint8Array.of(255, 255, 255, 255, 255, 255, 255, 255, 1));
    await other.closed;

    dana.type("Still here");

    await eventually(() =>
      expect(documents.textOf(dana.room)).toBe("Still here"),
    );
  });

  it("closes a socket that joins no room", async () => {
    const socket = openSocket(app);
    const closed = new Promise<void>((resolve) =>
      socket.on("close", () => resolve()),
    );
    expect(await upgradeStatus(socket)).toBe(101);
    await closed;
  });

  it("closes a socket after repeated refused tickets", async () => {
    const tab = tabs.open();
    for (let i = 0; i < 4; i += 1) {
      const joined = await tab.join({ room: `room-${i}`, ticket: "nonsense" });
      expect(joined.refusal).toBe("ticket");
    }
    void tab.join({ room: "room-4", ticket: "nonsense" });

    expect((await tab.closed).code).toBe(4429);
  });

  describe("a text whose record is gone, before the server drops it", () => {
    let room: string;
    let ticket: string;
    let drop: () => Promise<void>;

    beforeEach(async () => {
      ({ room, ticket } = await tabs.ticket(owner, slug, article));
      const server = module.get(CollabRooms, { strict: false })["server"];
      const unload = vi.spyOn(server, "unloadDocument").mockResolvedValue(null);
      const dana = await tabs.join(owner, slug, article);
      const document = server.documents.get(room)!;
      documents.gone.add(room);
      dana.type("Too late");
      await dana.tab.closed;
      drop = async () => {
        unload.mockRestore();
        await server.unloadDocument(document);
      };
    });

    afterEach(() => drop());

    it("refuses a bad ticket as one, and counts it", async () => {
      const tab = tabs.open();
      const refusals = [];
      for (let i = 0; i < 4; i += 1) {
        refusals.push((await tab.join({ room, ticket: "nonsense" })).refusal);
      }
      void tab.join({ room, ticket: "nonsense" });

      expect(refusals).toEqual(["ticket", "ticket", "ticket", "ticket"]);
      expect((await tab.closed).code).toBe(4429);
    });

    it("tells the holder of a ticket that it is gone, and lets them join elsewhere", async () => {
      Object.assign(limits, { roomsPerSocket: 1 });
      const tab = tabs.open();

      const gone = await tab.join({ room, ticket });
      const other = await tab.join(
        await tabs.ticket(owner, slug, await newArticle("waves")),
      );

      expect([gone.refusal, other.refusal]).toEqual(["gone", null]);
    });
  });

  describe("changes that build on ones the server doesn't have", () => {
    const nothing = { inserts: null, deletions: null };

    /** Each change made while typing `words` one after another. */
    function draft(...words: string[]) {
      const document = new Y.Doc();
      const updates: Uint8Array[] = [];
      document.on("update", (update: Uint8Array) => updates.push(update));
      const text = document.getText("text");
      words.forEach((word) => text.insert(text.length, word));
      return { document, text, updates };
    }

    /** Deletions of text that nobody else has. */
    function unknownDeletions(count = 200): Uint8Array {
      const { text, updates } = draft("a".repeat(2 * count));
      for (let i = 0; i < count; i += 1) text.delete(i, 1);
      return Y.mergeUpdates(updates.slice(1));
    }

    it("accepts what someone types and deletes between joining and the first sync", async () => {
      const offline = draft("Written offline. ");
      const tab = tabs.open();
      const joined = await tab.join(
        await tabs.ticket(owner, slug, article),
        offline.document,
        () => {
          offline.text.delete(7, 8);
          offline.text.insert(offline.text.length, "Then online.");
        },
      );

      await eventually(() =>
        expect(documents.textOf(joined.room)).toBe("Written. Then online."),
      );
      joined.type(" Still here.");
      await eventually(() =>
        expect(documents.textOf(joined.room)).toBe(
          "Written. Then online. Still here.",
        ),
      );
    });

    it.each([
      ["insertions", () => draft("First. ", "Second.").updates[1]!],
      ["deletions", unknownDeletions],
    ])(
      "closes the socket that sends such %s, and keeps nothing of them",
      async (_what, change) => {
        const dana = await tabs.join(owner, slug, article);
        const other = await tabs.join(owner, slug, article);

        dana.sendUpdate(change());

        expect(await dana.tab.closed).toEqual({
          code: 1012,
          reason: "out of sync",
        });
        other.type("Hers");
        await eventually(() =>
          expect(documents.textOf(other.room)).toBe("Hers"),
        );
        const late = await tabs.join(owner, slug, article);
        const stored = new Y.Doc();
        Y.applyUpdate(stored, documents.stored.get(other.room)!);
        expect(waitingParts(late.provider.document)).toEqual(nothing);
        expect(waitingParts(stored)).toEqual(nothing);
      },
    );

    it("has everything once the client that was out of order connects again", async () => {
      const { document, updates } = draft("First. ", "Second.");
      const dana = await tabs.join(owner, slug, article);
      dana.sendUpdate(updates[1]!);
      await dana.tab.closed;

      const again = await tabs.join(owner, slug, article, document);

      await eventually(() =>
        expect(documents.textOf(again.room)).toBe("First. Second."),
      );
    });

    it("keeps nothing of them from a first sync, and lets the person type", async () => {
      const incomplete = new Y.Doc();
      Y.applyUpdate(incomplete, unknownDeletions());
      const dana = await tabs.join(owner, slug, article, incomplete);

      dana.type("Fine");

      await eventually(() => expect(documents.textOf(dana.room)).toBe("Fine"));
      const late = await tabs.join(owner, slug, article);
      expect(waitingParts(late.provider.document)).toEqual(nothing);
    });

    it("drops them from a stored text", async () => {
      const { room } = await tabs.ticket(owner, slug, article);
      documents.stored.set(
        room,
        Y.mergeUpdates([draft("Kept").updates[0]!, unknownDeletions()]),
      );

      const dana = await tabs.join(owner, slug, article);

      expect(dana.text).toBe("Kept");
      expect(waitingParts(dana.provider.document)).toEqual(nothing);
    });

    it("counts them as work of the socket that sent them", async () => {
      const incomplete = new Y.Doc();
      // Large next to the ticket and the other messages of a join.
      const change = unknownDeletions(2_000);
      Y.applyUpdate(incomplete, change);
      Object.assign(limits, {
        byteBurst: change.byteLength * 1.5,
        bytesPerSecond: 1,
      });
      const tab = tabs.open();
      void tab.join(await tabs.ticket(owner, slug, article), incomplete);

      expect(await tab.closed).toEqual({ code: 4429, reason: "limit" });
    });
  });

  it("does not let a text grow past its limit, and keeps what was there", async () => {
    const dana = await tabs.join(owner, slug, article);
    dana.type("a".repeat(6_000));
    await eventually(() =>
      expect(documents.textOf(dana.room)).toHaveLength(6_000),
    );

    dana.type("b".repeat(6_000));

    expect(await dana.tab.closed).toEqual({
      code: 4413,
      reason: "text too large",
    });
    expect(documents.textOf(dana.room)).toBe("a".repeat(6_000));
  });

  it("accepts any amount of typing in a text that stays small", async () => {
    const dana = await tabs.join(owner, slug, article);
    const text = dana.provider.document.getText("text");
    for (let i = 0; i < 6; i += 1) {
      text.insert(0, "a".repeat(4_000));
      text.delete(0, 4_000);
    }
    dana.type("Short");

    await eventually(() => expect(documents.textOf(dana.room)).toBe("Short"));
  });

  it.each([
    ["people in a room", { connectionsPerRoom: 1 }],
    ["places of one person in a room", { connectionsPerRoomPerUser: 1 }],
    ["rooms of one person", { roomsPerUser: 1 }],
    ["sockets of one person", { socketsPerUser: 1 }],
  ])("refuses a join past the limit on %s", async (_what, limit) => {
    Object.assign(limits, limit);
    await tabs.join(owner, slug, article);

    const second = await tabs
      .open()
      .join(await tabs.ticket(owner, slug, article));

    expect(second.refusal).toBe("full");
  });

  it("leaves room for others in a text that one person opened as often as they can", async () => {
    Object.assign(limits, { connectionsPerRoomPerUser: 1 });
    await tabs.join(owner, slug, article);

    await tabs.join(owner, slug, await newArticle("waves"));
    const ravi = await fixture.join(owner, slug, "AUTHOR", "Ravi");
    await tabs.join(ravi, slug, article);
  });

  it("refuses a join past the limit on rooms of one socket", async () => {
    Object.assign(limits, { roomsPerSocket: 1 });
    const dana = await tabs.join(owner, slug, article);

    const second = await dana.tab.join(
      await tabs.ticket(owner, slug, await newArticle("waves")),
    );

    expect(second.refusal).toBe("full");
  });

  it("refuses sockets past the limit for one address", async () => {
    Object.assign(limits, { socketsPerAddress: 1 });
    await tabs.join(owner, slug, article);

    expect(await upgradeStatus(openSocket(app))).toBe(503);
  });

  it("closes the oldest socket that hasn't signed in to let a new one connect", async () => {
    Object.assign(limits, { unauthenticatedSockets: 2 });
    const dana = await tabs.join(owner, slug, article);
    let danaClosed = false;
    void dana.tab.closed.then(() => (danaClosed = true));
    const idle = [openSocket(app), openSocket(app)];
    const closed: number[] = [];
    idle.forEach((socket, at) => socket.on("close", () => closed.push(at)));
    for (const socket of idle) await upgradeStatus(socket);

    const late = await tabs.join(owner, slug, article);

    expect(late.refusal).toBeNull();
    await eventually(async () => expect(closed).toEqual([0]));
    expect(danaClosed).toBe(false);
    idle.forEach((socket) => socket.terminate());
  });

  it("closes a socket that hasn't signed in and sends more than a sign-in takes", async () => {
    Object.assign(limits, { messageBytes: 200_000, joinMs: 10_000 });
    const socket = openSocket(app);
    const closed = new Promise<number>((resolve) =>
      socket.on("close", (code) => resolve(code)),
    );
    await upgradeStatus(socket);

    for (let i = 0; i < 5; i += 1) socket.send(new Uint8Array(20_000).fill(1));

    expect(await closed).toBe(4429);
  });

  it("counts the addresses of one IPv6 network together", async () => {
    Object.assign(limits, { socketsPerAddress: 1 });
    const from = (address: string) =>
      openSocket(app, undefined, { "X-Forwarded-For": address });
    const first = from("2001:db8:5:5::1");
    const sameNetwork = from("2001:db8:5:5:9::2");
    const other = from("2001:db8:5:6::1");
    try {
      expect(await upgradeStatus(first)).toBe(101);
      expect(await upgradeStatus(sameNetwork)).toBe(503);
      expect(await upgradeStatus(other)).toBe(101);
    } finally {
      [first, other].forEach((socket) => socket.terminate());
    }
  });

  it("refuses connections from one address past the limit for a minute", async () => {
    Object.assign(limits, { connectsPerAddressPerMinute: 2 });
    const redis = module.get(SharedRedis, { strict: false });
    const count = "throttle:collab:127.0.0.1";
    const throttleSetting = process.env.THROTTLE_DISABLED;
    process.env.THROTTLE_DISABLED = "false";
    await redis.del(count);
    const sockets = [];
    try {
      const statuses = [];
      for (let i = 0; i < 3; i += 1) {
        const socket = openSocket(app);
        sockets.push(socket);
        statuses.push(await upgradeStatus(socket));
      }

      expect(statuses).toEqual([101, 101, 429]);
    } finally {
      process.env.THROTTLE_DISABLED = throttleSetting;
      await redis.del(count);
      sockets.forEach((socket) => socket.terminate());
    }
  });

  it("keeps an idle tab connected, and cuts one that stopped answering", async () => {
    const idle = await tabs.join(owner, slug, article);
    const dead = openSocket(app);
    await upgradeStatus(dead);
    let idleClosed = false;
    void idle.tab.closed.then(() => (idleClosed = true));
    // A computer that went to sleep: its socket is open and answers nothing.
    dead.pause();

    await eventually(async () => {
      const res = await fixture.as(owner, "get", "/v1/health");
      expect(res.body.coEditing.sockets).toBe(1);
    });
    await new Promise((resolve) => setTimeout(resolve, 1_500));

    expect(idleClosed).toBe(false);
    dead.terminate();
  });

  it("closes the sockets of a session that ended without an announcement", async () => {
    const dana = await tabs.join(owner, slug, article);
    await prisma.session.updateMany({ data: { expiresAt: new Date(0) } });

    expect(await dana.tab.closed).toEqual({
      code: 4403,
      reason: "access changed",
    });
  });

  it("closes a socket whose access can't be confirmed for too long", async () => {
    const dana = await tabs.join(owner, slug, article);
    const check = vi
      .spyOn(module.get(CollabAccess, { strict: false }), "check")
      .mockRejectedValue(new Error("database down"));
    try {
      expect((await dana.tab.closed).code).toBe(1012);
    } finally {
      check.mockRestore();
    }
  });

  describe("when a page asks to save now", () => {
    const saves = ({ notices }: { notices: CollabNotice[] }) =>
      notices.filter((notice) => notice.type !== "roster");

    it("answers that the text is saved when a save ended while the page was away", async () => {
      const dana = await tabs.join(owner, slug, article);
      dana.type("Kept");
      await eventually(() => expect(saves(dana).at(-1)?.type).toBe("saved"));
      const later = await tabs.join(owner, slug, article);

      later.saveNow();

      await eventually(() =>
        expect(saves(later)).toEqual([
          { type: "saving", save: expect.any(Number) },
          { type: "saved", save: expect.any(Number) },
        ]),
      );
    });

    it("saves what was typed just before", async () => {
      const dana = await tabs.join(owner, slug, article);
      dana.type("Now");

      dana.saveNow();

      await eventually(() => expect(saves(dana).at(-1)?.type).toBe("saved"));
      expect(documents.textOf(dana.room)).toBe("Now");
    });

    it("does not say the text is saved while saves fail", async () => {
      documents.failure = new Error("database down");
      const dana = await tabs.join(owner, slug, article);
      const before = documents.failedSaves;
      dana.type("Not yet");

      dana.saveNow();
      await eventually(() =>
        expect(documents.failedSaves).toBeGreaterThan(before),
      );
      dana.saveNow();
      await eventually(() =>
        expect(documents.failedSaves).toBeGreaterThan(before + 1),
      );

      expect(saves(dana).map(({ type }) => type)).not.toContain("saved");
      documents.failure = null;
    });
  });

  describe("when a save fails", () => {
    it("tells people when the text is stored, and only then", async () => {
      documents.failure = new Error("database down");
      const before = documents.failedSaves;
      const dana = await tabs.join(owner, slug, article);
      const saves = () =>
        dana.notices.filter((notice) => notice.type !== "roster");
      dana.type("Kept");
      await eventually(() =>
        expect(documents.failedSaves).toBeGreaterThan(before),
      );
      expect(saves().map((notice) => notice.type)).not.toContain("saved");

      documents.failure = null;

      await eventually(() => {
        const last = saves().slice(-2);
        expect(last).toEqual([
          { type: "saving", save: expect.any(Number) },
          { type: "saved", save: (last[0] as { save: number }).save },
        ]);
      });
      expect(documents.textOf(dana.room)).toBe("Kept");
    });

    it("keeps the text after everyone left, and stores it later", async () => {
      documents.failure = new Error("database down");
      const before = documents.failedSaves;
      const dana = await tabs.join(owner, slug, article);
      dana.type("Nobody is left");
      await eventually(() =>
        expect(documents.failedSaves).toBeGreaterThan(before),
      );
      dana.tab.leave();
      await eventually(() =>
        expect(documents.failedSaves).toBeGreaterThan(before + 1),
      );
      expect(documents.closedRooms).not.toContain(dana.room);

      documents.failure = null;

      await eventually(() => {
        expect(documents.textOf(dana.room)).toBe("Nobody is left");
        expect(documents.closedRooms).toContain(dana.room);
      });
      expect(documents.contributors.at(-1)).toEqual([owner.userId]);
    });

    it("closes the room when its record is gone", async () => {
      const dana = await tabs.join(owner, slug, article);
      documents.gone.add(dana.room);

      dana.type("Too late");

      expect((await dana.tab.closed).code).toBe(4403);
      await eventually(() =>
        expect(documents.closedRooms).toContain(dana.room),
      );
      expect(documents.textOf(dana.room)).toBeNull();
    });
  });
});
