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
import type { CollabTicketRequest } from "@loreum/types";
import { PrismaService } from "../prisma/prisma.service";
import { ProjectsService } from "../projects/projects.service";
import {
  collabTabs,
  createCollabApp,
  eventually,
  openSocket,
  upgradeStatus,
  type InMemoryRoomDocuments,
} from "../test/collab";
import { cleanDatabase } from "../test/helpers";
import { worldMembersFixture, type Session } from "../test/world-members";
import { CollabAccess } from "./collab-access";
import { CollabLimits } from "./collab-limits";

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
    return { model: "LoreArticle", id: row.id, field: "content" };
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
