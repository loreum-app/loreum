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
import { monitorEventLoopDelay } from "node:perf_hooks";
import { setTimeout as sleep } from "node:timers/promises";
import { ForbiddenException, type INestApplication } from "@nestjs/common";
import type { TestingModule } from "@nestjs/testing";
import * as Y from "yjs";
import { repairSharedDocument } from "@loreum/rich-text/shared";
import {
  COLLAB_FRAGMENT,
  COLLAB_SCHEMA_VERSION,
  type CollabTicketRequest,
  type HistoryEntry,
} from "@loreum/types";
import { ApiKeysService } from "../../api-keys/api-keys.service";
import { AuditLedgerService } from "../../audit/audit-ledger.service";
import { lockWorld } from "../../audit/record-snapshot";
import { EntitlementsService } from "../../billing/entitlements.service";
import { PrismaService } from "../../prisma/prisma.service";
import { ProjectsService } from "../../projects/projects.service";
import {
  type CollabRoomTab,
  collabTabs,
  createCoEditingApp,
  eventually,
  sharedText,
} from "../../test/collab";
import { cleanDatabase } from "../../test/helpers";
import { heldTransaction, sessionsWait } from "../../test/held-transaction";
import { TestMcpClient } from "../../test/mcp-client";
import { latestChange, restoresOf, setPause } from "../../test/restores";
import {
  addBlock,
  blocksOf,
  deleteBlock,
  deleteItem,
  deleteWords,
  paragraph,
  paragraphWithLink,
  section,
  nestedQuotes,
  typeAfter,
  undoOf,
} from "../../test/shared-text";
import {
  type Member,
  type Session,
  worldMembersFixture,
} from "../../test/world-members";
import { WikiRevalidationService } from "../../wiki-revalidation/wiki-revalidation.service";
import { CollabRooms } from "../collab-rooms";
import { sharedSchema } from "./markdown-worker";
import { RoomRestarted, TextFromLaterRelease } from "../room-documents";
import { MarkdownThread } from "./markdown-thread";
import { TextDocuments } from "./text-documents";

const id = (name: string) => name.padEnd(24, "0");
const marker = (name: string) => `<!-- loreum:section ${id(name)} -->`;
const text = (...blocks: string[]) => blocks.join("\n\n");

interface Process {
  app: INestApplication;
  prisma: PrismaService;
  module: TestingModule;
  tabs: ReturnType<typeof collabTabs>;
  fixture: ReturnType<typeof worldMembersFixture>;
}

describe("Storing texts that are written together", () => {
  /** Two API processes on one database, as during a deploy. */
  let blue: Process;
  let green: Process;
  let prisma: PrismaService;
  let fixture: Process["fixture"];

  let dana: Session;
  let ravi: Member;
  let slug: string;
  let projectId: string;

  beforeAll(async () => {
    process.env.COLLABORATION_ENABLED = "true";
    process.env.SECRET_SECTIONS_ENABLED = "true";
    process.env.BILLING_ENABLED = "false";
    blue = await start();
    green = await start();
    ({ prisma, fixture } = blue);
  });

  afterAll(async () => {
    await cleanDatabase(prisma);
    await blue.app.close();
    await green.app.close();
    delete process.env.COLLABORATION_ENABLED;
    delete process.env.SECRET_SECTIONS_ENABLED;
    delete process.env.CO_EDITING_ENABLED;
  });

  beforeEach(async () => {
    await cleanDatabase(prisma);
    dana = await fixture.signIn("Dana");
    ({ slug, id: projectId } = await blue.module
      .get(ProjectsService)
      .create(dana.userId, { name: "Saltmere", kind: "TABLETOP" }));
    ravi = await fixture.join(dana, slug, "AUTHOR", "Ravi");
  });

  afterEach(async () => {
    vi.restoreAllMocks();
    for (const { tabs, module } of [blue, green]) {
      tabs.closeAll();
      await eventually(() => expect(module.get(CollabRooms).size).toBe(0));
    }
  });

  async function start(): Promise<Process> {
    const test = await createCoEditingApp({
      saveAfterMs: 50,
      saveAtLeastMs: 200,
      saveRetryMs: 100,
      // Long, so that only what is announced reaches a room in a test.
      accessCheckMs: 600_000,
      refreshMs: 600_000,
    });
    const people = worldMembersFixture(test.app, test.prisma, test.module);
    return {
      ...test,
      fixture: people,
      tabs: collabTabs(test.app, people.as),
    };
  }

  // ── What a test starts from and looks at ──

  function api(
    session: Session,
    method: "get" | "post" | "patch" | "put" | "delete",
    path: string,
    body?: object,
  ) {
    const req = fixture.as(session, method, `/v1/projects/${slug}${path}`);
    return body ? req.send(body) : req;
  }

  /** Adds the article "Tides" and returns the request to join its text. */
  async function addTides(
    content = text("The tide comes in.", "Boats wait."),
    sections: { id: string; body: string }[] = [],
  ): Promise<CollabTicketRequest> {
    const res = await api(dana, "post", "/lore", {
      title: "Tides",
      content,
      sections: sections.map((row) => ({ ...row, field: "content" })),
    }).expect(201);
    return sharedText("LoreArticle", res.body.id, "content");
  }

  const open = async (
    tides: CollabTicketRequest,
    session: Session = dana,
    process: Process = blue,
  ) => {
    const room = await process.tabs.join(session, slug, tides);
    return Object.assign(room, { document: room.provider.document });
  };

  /** The text open in a process that has no socket for it. */
  const openDirectly = async ({ id: recordId }: CollabTicketRequest) => {
    const documents = blue.module.get(TextDocuments);
    const room = {
      projectId,
      model: "LoreArticle",
      id: recordId,
      field: "content",
    } as const;
    const live = new Y.Doc();
    await documents.load(room, live, dana.userId);
    return { documents, room, live };
  };

  const storedContent = async () =>
    (await prisma.loreArticle.findFirstOrThrow({ where: { projectId } }))
      .content;

  const storedDocument = () => prisma.textDocument.findFirstOrThrow();

  const historyOf = async (targetId: string): Promise<HistoryEntry[]> =>
    (await api(dana, "get", `/history?targetId=${targetId}`).expect(200)).body
      .entries;

  const saves = (room: CollabRoomTab) =>
    room.notices.filter((notice) => notice.type === "saved").length;

  /** Waits until the article says this. */
  const becomes = (content: string) =>
    eventually(async () => expect(await storedContent()).toBe(content));

  const storedSections = async () =>
    (
      await prisma.textSection.findMany({
        orderBy: { id: "asc" },
        select: {
          id: true,
          body: true,
          knowledgeGrants: { select: { audience: true } },
        },
      })
    ).map(({ knowledgeGrants, ...row }) => ({
      ...row,
      sharedWith: knowledgeGrants.map((grant) => grant.audience),
    }));

  const share = (sectionId: string) =>
    prisma.knowledgeGrant.create({
      data: { projectId, sectionId, audience: "ALL_PLAYERS" },
    });

  // ── Tests ──

  describe("saving", () => {
    it("stores what two authors type as one history entry that credits both", async () => {
      const tides = await addTides();
      const hers = await open(tides);
      const his = await open(tides, ravi);

      typeAfter(hers.document, "comes in", " fast");
      typeAfter(his.document, "Boats wait", " outside");

      await becomes(text("The tide comes in fast.", "Boats wait outside."));
      await eventually(() => expect(saves(hers)).toBeGreaterThan(0));
      const [latest, ...older] = await historyOf(tides.id);
      expect(older.map((entry) => entry.operation)).toEqual(["CREATE"]);
      expect(latest).toMatchObject({
        beforeData: { content: text("The tide comes in.", "Boats wait.") },
        afterData: {
          content: text("The tide comes in fast.", "Boats wait outside."),
        },
      });
      const entry = await prisma.ledgerEntry.findUniqueOrThrow({
        where: { id: latest!.id },
      });
      expect(new Set(entry.contributorUserIds)).toEqual(
        new Set([dana.userId, ravi.userId]),
      );
    });

    it("tells an author's open page which text changed", async () => {
      const tides = await addTides();
      const page = await blue.tabs.openPage(ravi, slug);
      const hers = await open(tides);

      typeAfter(hers.document, "comes in", " fast");

      await becomes(text("The tide comes in fast.", "Boats wait."));
      await eventually(() =>
        expect(page.notices.at(-1)).toEqual({
          type: "changed",
          texts: [tides.id],
        }),
      );
    });

    it("leaves the Markdown of the blocks nobody changed as it was written", async () => {
      const written = text("Tides\n=====", "*  one\n*  two", "Last __line__.");
      const hers = await open(await addTides(written));

      typeAfter(hers.document, "Last ", "but one ");

      await eventually(async () => {
        const content = await storedContent();
        expect(content).toContain("but one");
        expect(content.startsWith(text("Tides\n=====", "*  one\n*  two"))).toBe(
          true,
        );
      });
    });

    it("keeps a scene's word count and makes an emptied text null", async () => {
      const work = await prisma.work.create({
        data: {
          projectId,
          title: "Book",
          slug: "book",
          chronologicalOrder: 1,
          releaseOrder: 1,
        },
      });
      const chapter = await prisma.chapter.create({
        data: {
          projectId,
          workId: work.id,
          title: "One",
          sequenceNumber: 1,
        },
      });
      const scene = await prisma.scene.create({
        data: {
          projectId,
          chapterId: chapter.id,
          title: "Shore",
          sequenceNumber: 1,
          content: "Two words",
          wordCount: 2,
        },
      });
      const hers = await open(sharedText("Scene", scene.id, "content"));
      const stored = () =>
        prisma.scene.findUniqueOrThrow({
          where: { id: scene.id },
          select: { content: true, wordCount: true },
        });

      typeAfter(hers.document, "words", " and more");
      await eventually(async () =>
        expect(await stored()).toEqual({
          content: "Two words and more",
          wordCount: 4,
        }),
      );
      deleteWords(hers.document, "Two words and more");

      await eventually(async () =>
        expect(await stored()).toEqual({ content: null, wordCount: 0 }),
      );
    });

    it("indexes the links of the text", async () => {
      await api(dana, "post", "/entities", {
        type: "CHARACTER",
        name: "Kael",
      }).expect(201);
      const hers = await open(await addTides());

      addBlock(hers.document, paragraphWithLink("Boats of ", "Kael"));

      await eventually(async () =>
        expect(await prisma.contentReference.count()).toBe(1),
      );
    });

    it("says a text over the limit is not saved, keeps it, and saves it once it is shorter", async () => {
      const tides = await addTides("Start.");
      const hers = await open(tides);
      const extra = "x".repeat(100_000);

      typeAfter(hers.document, "Start", extra);

      await eventually(() =>
        expect(hers.notices).toContainEqual({
          type: "unsaved",
          save: 1,
          reason: "too_long",
          message: "A text can have at most 100,000 characters.",
        }),
      );
      expect(saves(hers)).toBe(0);
      expect(await storedContent()).toBe("Start.");
      hers.tab.leave();
      await eventually(() => expect(blue.module.get(CollabRooms).size).toBe(0));
      const again = await open(tides);
      expect(blocksOf(again.document)).toEqual([`Start${extra}.`]);
      deleteWords(again.document, extra.slice(1));

      await becomes("Startx.");
    });

    it("says a text whose Markdown couldn't be opened again is not saved, and saves it once it can", async () => {
      const tides = await addTides("Start.");
      const hers = await open(tides);

      addBlock(hers.document, nestedQuotes("Deep.", 201));

      await eventually(() =>
        expect(hers.notices).toContainEqual({
          type: "unsaved",
          save: 1,
          reason: "too_complex",
          message: "The text is nested too deeply",
        }),
      );
      expect(await storedContent()).toBe("Start.");
      typeAfter(hers.document, "Start", "ed");
      deleteBlock(hers.document, 1);

      await becomes("Started.");
      await eventually(() => expect(saves(hers)).toBeGreaterThan(0));
    });

    it("keeps the words of a text that grows past what can be edited together, also after everyone left, and saves it once it is shorter", async () => {
      const tides = await addTides("Start.");
      const hers = await open(tides);
      typeAfter(hers.document, "Start", "ed");
      hers.document.transact(() => {
        for (let i = 0; i < 6_000; i += 1) {
          addBlock(hers.document, paragraph(`Wave ${i}.`));
        }
      });
      const tooMany = {
        type: "unsaved",
        reason: "too_complex",
        message:
          "The text has too many paragraphs, list items, or table cells to be edited together. Make it shorter to save it.",
      };
      const told = (room: CollabRoomTab) =>
        eventually(() =>
          expect(room.notices).toContainEqual(expect.objectContaining(tooMany)),
        );
      await told(hers);
      expect(await storedContent()).toBe("Start.");
      hers.tab.leave();
      await eventually(() => expect(blue.module.get(CollabRooms).size).toBe(0));

      const again = await open(tides);
      await told(again);
      expect(blocksOf(again.document)).toEqual([
        "Started.",
        ...Array.from({ length: 6_000 }, (_, i) => `Wave ${i}.`),
      ]);
      again.document.getXmlFragment(COLLAB_FRAGMENT).delete(2, 5_999);

      await becomes(text("Started.", "Wave 0."));
    });

    it("repairs what is typed while a save is running", async () => {
      const tides = await addTides(text("Start.", "- one\n- two"));
      const { documents, room, live } = await openDirectly(tides);
      typeAfter(live, "Start", "ed");

      const saving = documents.save(room, live, [dana.userId]);
      // Two authors who each delete one item leave a list without any.
      deleteItem(live, 1, 1);
      deleteItem(live, 1, 0);
      await saving;

      expect(await storedContent()).toBe(text("Started.", "- one\n- two"));
      const { changed } = repairSharedDocument(
        live.getXmlFragment(COLLAB_FRAGMENT),
        sharedSchema(true),
      );
      expect(changed).toBe(false);
      await documents.save(room, live, [dana.userId]);
      expect(await storedContent()).not.toMatch(/one|two/);
    });

    it("says nothing is saved while the database fails, and saves the words later", async () => {
      const hers = await open(await addTides("Start."));
      await eventually(() => expect(hers.people).toHaveLength(1));
      const failing = vi
        .spyOn(prisma, "$transaction")
        .mockRejectedValue(new Error("no connection"));

      typeAfter(hers.document, "Start", "ed");
      await eventually(() =>
        expect(failing.mock.calls.length).toBeGreaterThan(1),
      );
      expect(saves(hers)).toBe(0);
      failing.mockRestore();

      await becomes("Started.");
      await eventually(() => expect(saves(hers)).toBe(1));
    });

    it("tells people who open a text later that it holds words that aren't saved", async () => {
      const tides = await addTides("Start.");
      const hers = await open(tides);
      typeAfter(hers.document, "Start", "x".repeat(100_000));
      const unsaved = {
        type: "unsaved",
        reason: "too_long",
        message: "A text can have at most 100,000 characters.",
      };
      await eventually(() =>
        expect(hers.notices).toContainEqual({ ...unsaved, save: 1 }),
      );

      const his = await open(tides, ravi);
      await eventually(() =>
        expect(his.notices).toContainEqual({ ...unsaved, save: 1 }),
      );
      his.tab.leave();
      hers.tab.leave();
      await eventually(() => expect(blue.module.get(CollabRooms).size).toBe(0));
      await prisma.worldMember.update({
        where: { id: ravi.memberId },
        data: { status: "READ_ONLY", statusReason: null },
      });

      const reader = await open(tides, ravi);
      await eventually(() =>
        expect(reader.notices).toContainEqual({ ...unsaved, save: 0 }),
      );
    });

    it("saves the words that a stopped server only kept once an author opens the text", async () => {
      const tides = await addTides("Start.");
      const { live } = await openDirectly(tides);
      typeAfter(live, "Start", "ed");
      await prisma.textDocument.updateMany({
        data: {
          unsavedState: new Uint8Array(Y.encodeStateAsUpdate(live)),
          unsavedByIds: [ravi.userId],
        },
      });

      const hers = await open(tides);

      await becomes("Started.");
      await eventually(() => expect(saves(hers)).toBe(1));
      const [latest] = await historyOf(tides.id);
      const entry = await prisma.ledgerEntry.findUniqueOrThrow({
        where: { id: latest!.id },
      });
      expect(entry.actorUserId).toBe(ravi.userId);
    });

    it("saves a text without the zero characters that the database refuses", async () => {
      const hers = await open(await addTides(text("Start.", "End.")));

      typeAfter(hers.document, "Start", "\0ed");
      const link = paragraphWithLink("Boats of ", "Ka\0el");
      addBlock(hers.document, link);

      await becomes(text("Started.", "End.", "Boats of [[Kael]]"));
      await eventually(() =>
        expect(blocksOf(hers.document)[0]).toBe("Started."),
      );
    });

    it("says a text is not saved, and keeps it, when only its own save keeps failing", async () => {
      const hers = await open(await addTides("Start."));
      const failing = vi
        .spyOn(blue.module.get(AuditLedgerService), "transact")
        .mockRejectedValue(new Error("value out of range"));

      typeAfter(hers.document, "Start", "ed");

      await eventually(() =>
        expect(hers.notices).toContainEqual(
          expect.objectContaining({ type: "unsaved", reason: "refused" }),
        ),
      );
      expect((await storedDocument()).unsavedState).not.toBeNull();
      failing.mockRestore();
      typeAfter(hers.document, "Started", " now");
      await becomes("Started now.");
    });

    it("closes the room of a world that became read-only, and stores nothing", async () => {
      const hers = await open(await addTides("Start."));
      const readOnly = vi
        .spyOn(blue.module.get(EntitlementsService), "assertProjectWritable")
        .mockRejectedValue(new ForbiddenException("read-only"));

      typeAfter(hers.document, "Start", "ed");

      expect((await hers.tab.closed).code).toBe(4403);
      readOnly.mockRestore();
      expect(await storedContent()).toBe("Start.");
      expect(saves(hers)).toBe(0);
    });

    it("saves what is typed during a restore of the world once the world takes changes again", async () => {
      const hers = await open(await addTides("Start."));
      const tried = vi.spyOn(
        blue.module.get(EntitlementsService),
        "assertProjectWritable",
      );
      await setPause(prisma, projectId, new Date(Date.now() + 60_000));

      typeAfter(hers.document, "Start", "ed");
      await eventually(() =>
        expect(tried.mock.calls.length).toBeGreaterThan(1),
      );
      expect(await storedContent()).toBe("Start.");
      await setPause(prisma, projectId, null);

      await becomes("Started.");
      tried.mockRestore();
    });

    it("keeps what was typed offline in a text that a restore changed meanwhile", async () => {
      vi.stubEnv("WORLD_RESTORE_ENABLED", "true");
      const restores = restoresOf((...request) => api(dana, ...request));
      const tides = await addTides();
      const offline = await open(tides);
      const { document } = offline;
      await api(dana, "patch", "/lore/tides", {
        content: text("The tide comes in.", "Ships wait."),
      }).expect(200);
      const change = await latestChange(prisma, projectId);
      await eventually(() => expect(blocksOf(document)[1]).toBe("Ships wait."));
      offline.tab.leave();
      typeAfter(document, "The tide comes in", " fast");

      await restores.restoreBefore(change);
      expect(await storedContent()).toBe(
        text("The tide comes in.", "Boats wait."),
      );
      await blue.tabs.join(dana, slug, tides, document);

      await becomes(text("The tide comes in fast.", "Boats wait."));
    });

    it("closes the room of a deleted record", async () => {
      const tides = await addTides("Start.");
      const hers = await open(tides);

      await api(dana, "delete", "/lore/tides").expect((res) =>
        expect(res.status).toBeLessThan(300),
      );

      expect((await hers.tab.closed).code).toBe(4403);
      await api(dana, "post", "/collab/tickets", tides).expect(404);
    });

    it("stores what someone typed before they lost access", async () => {
      const tides = await addTides("Start.");
      await open(tides);
      const his = await open(tides, ravi);
      typeAfter(his.document, "Start", "ed");
      await eventually(() =>
        expect(his.provider.hasUnsyncedChanges).toBe(false),
      );

      await api(dana, "delete", `/members/${ravi.memberId}`).expect((res) =>
        expect(res.status).toBeLessThan(300),
      );

      expect((await his.tab.closed).code).toBe(4403);
      await becomes("Started.");
    });
  });

  describe("a change made outside the room", () => {
    /** Each changes "Boats wait." to "Ships wait." */
    const writers: [
      string,
      (tides: CollabTicketRequest) => Promise<unknown>,
    ][] = [
      [
        "a form",
        () =>
          api(dana, "patch", "/lore/tides", {
            content: text("The tide comes in.", "Ships wait."),
          }).expect(200),
      ],
      [
        "MCP",
        async () => {
          const { key } = await blue.module
            .get(ApiKeysService)
            .create(projectId, dana.userId, {
              name: "test",
              permissions: "READ_WRITE",
            });
          const client = new TestMcpClient(blue.app, `/v1/mcp/${slug}`, key);
          await client.initialize();
          await client.run("update_lore_article", {
            articleSlug: "tides",
            content: text("The tide comes in.", "Ships wait."),
          });
        },
      ],
    ];

    it.each(writers)(
      "reaches the open text from %s, and what is being typed is kept",
      async (_name, write) => {
        const tides = await addTides();
        const hers = await open(tides);

        await write(tides);
        // Typed whether or not the change arrived here yet.
        typeAfter(hers.document, "comes in", " fast");

        const both = text("The tide comes in fast.", "Ships wait.");
        await becomes(both);
        await eventually(() =>
          expect(blocksOf(hers.document)).toEqual([
            "The tide comes in fast.",
            "Ships wait.",
          ]),
        );
      },
    );

    it("comes from an undo and a restored version", async () => {
      const tides = await addTides();
      await api(dana, "patch", "/lore/tides", {
        content: text("The tide comes in.", "Ships wait."),
      }).expect(200);
      const [change, created] = await historyOf(tides.id);
      const hers = await open(tides);

      await api(dana, "post", `/history/${change!.id}/undo`).expect(200);
      await eventually(() =>
        expect(blocksOf(hers.document)[1]).toBe("Boats wait."),
      );
      typeAfter(hers.document, "comes in", " fast");
      await becomes(text("The tide comes in fast.", "Boats wait."));
      await api(dana, "post", `/history/${created!.id}/restore`).expect(200);

      await eventually(() =>
        expect(blocksOf(hers.document)).toEqual([
          "The tide comes in.",
          "Boats wait.",
        ]),
      );
      expect(await storedContent()).toBe(
        text("The tide comes in.", "Boats wait."),
      );
    });

    it("renames a linked record in a line that is being typed in", async () => {
      await api(dana, "post", "/entities", {
        type: "CHARACTER",
        name: "Kael",
      }).expect(201);
      const hers = await open(await addTides("[[Kael]] waits."));

      typeAfter(hers.document, " waits", " here");
      await api(dana, "patch", "/entities/kael", { name: "Kaelen" }).expect(
        200,
      );
      typeAfter(hers.document, " here", " alone");

      await becomes("[[Kaelen]] waits here alone.");
    });

    it("that empties a list together with an author's own change keeps the words of both", async () => {
      const tides = await addTides(text("Start.", "- one\n- two"));
      const { documents, room, live } = await openDirectly(tides);

      deleteItem(live, 1, 1);
      typeAfter(live, "Start", "ed");
      await prisma.loreArticle.update({
        where: { id: tides.id },
        data: { content: text("Start.", "- two") },
      });
      const saved = await documents.save(room, live, [dana.userId]);

      expect(saved).toBeNull();
      expect(await storedContent()).toMatch(/^Started\./);
      expect(await storedContent()).not.toMatch(/one|two/);
      // The repair reached the open document, so nothing is left to save.
      const { version } = await storedDocument();
      const stored = new Y.Doc();
      Y.applyUpdate(stored, (await storedDocument()).state);
      expect(blocksOf(live)).toEqual(blocksOf(stored));
      typeAfter(live, "Started", " again");
      await documents.save(room, live, [dana.userId]);
      expect(await storedContent()).toMatch(/^Started again\./);
      expect((await storedDocument()).version).toBe(version + 1);
    });

    describe.each(["save", "refresh", "ticket"] as const)(
      "found by a %s",
      (by) => {
        it.each([
          ["before", "two", "one two hello three [[four]] five six"],
          ["after", "five", "one two three [[four]] five hello six"],
        ])(
          "that links a word leaves unsaved words %s it in their place",
          async (_side, typedAt, expected) => {
            const tides = await addTides("one two three four five six");
            const { documents, room, live } = await openDirectly(tides);
            typeAfter(live, typedAt, " hello");
            await prisma.loreArticle.update({
              where: { id: tides.id },
              data: { content: "one two three [[four]] five six" },
            });

            if (by === "refresh") await documents.refresh(room, live);
            if (by === "ticket") await blue.tabs.ticket(dana, slug, tides);
            await documents.save(room, live, [dana.userId]);

            expect(await storedContent()).toBe(expected);
          },
        );
      },
    );

    it("is kept when it commits while a save waits for the record", async () => {
      const tides = await addTides();
      const hers = await open(tides);
      const form = await heldTransaction(prisma, async (tx) => {
        await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`LoreArticle:${projectId}:${tides.id}`}))`;
        await tx.loreArticle.update({
          where: { id: tides.id },
          data: { content: text("The tide comes in.", "Ships wait.") },
        });
      });

      typeAfter(hers.document, "comes in", " fast");
      await sessionsWait(prisma);
      await form.commit();

      await becomes(text("The tide comes in fast.", "Ships wait."));
    });

    it("by a release without shared documents is found when the text is opened and when it is saved", async () => {
      const tides = await addTides();
      const first = await open(tides);
      typeAfter(first.document, "comes in", " fast");
      await becomes(text("The tide comes in fast.", "Boats wait."));
      first.tab.leave();
      await eventually(() => expect(blue.module.get(CollabRooms).size).toBe(0));
      // That release writes the column and knows nothing of the document.
      const older = (content: string) =>
        prisma.loreArticle.update({
          where: { id: tides.id },
          data: { content },
        });

      await older(text("The tide goes out.", "Boats wait."));
      const again = await open(tides);
      expect(blocksOf(again.document)).toEqual([
        "The tide goes out.",
        "Boats wait.",
      ]);
      await older(text("The tide goes out.", "Ships wait."));
      typeAfter(again.document, "goes out", " slowly");

      await becomes(text("The tide goes out slowly.", "Ships wait."));
    });

    it("reaches the open text at the next comparison when nothing announced it", async () => {
      const tides = await addTides();
      const hers = await open(tides);
      await prisma.loreArticle.update({
        where: { id: tides.id },
        data: { content: text("The tide comes in.", "Ships wait.") },
      });

      await blue.module.get(CollabRooms).refreshAll();

      await eventually(() =>
        expect(blocksOf(hers.document)).toEqual([
          "The tide comes in.",
          "Ships wait.",
        ]),
      );
    });
  });

  describe("in two API processes", () => {
    it("keeps what is typed in both at once, and shows each the other's words", async () => {
      const tides = await addTides();
      const hers = await open(tides, dana, blue);
      const his = await open(tides, ravi, green);

      typeAfter(hers.document, "comes in", " fast");
      typeAfter(his.document, "Boats wait", " outside");

      const both = ["The tide comes in fast.", "Boats wait outside."];
      await becomes(text(...both));
      await eventually(() => {
        expect(blocksOf(hers.document)).toEqual(both);
        expect(blocksOf(his.document)).toEqual(both);
      });
    });

    it("keeps what one process couldn't save while a save of the other waits for the record", async () => {
      const tides = await addTides();
      const { documents, room, live } = await openDirectly(tides);
      const other = new Y.Doc();
      Y.applyUpdate(other, Y.encodeStateAsUpdate(live));
      typeAfter(other, "Boats wait", " outside");
      const keeping = await heldTransaction(prisma, async (tx) => {
        await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`LoreArticle:${projectId}:${tides.id}`}))`;
        await tx.textDocument.updateMany({
          data: {
            unsavedState: new Uint8Array(Y.encodeStateAsUpdate(other)),
            unsavedByIds: [ravi.userId],
            version: { increment: 1 },
          },
        });
      });
      typeAfter(live, "comes in", " fast");

      const saving = documents.save(room, live, [dana.userId]);
      await sessionsWait(prisma);
      await keeping.commit();
      await saving;

      expect(await storedContent()).toBe(
        text("The tide comes in fast.", "Boats wait outside."),
      );
    });

    it("makes one document when both open the text for the first time", async () => {
      const tides = await addTides();

      const [hers, his] = await Promise.all([
        open(tides, dana, blue),
        open(tides, ravi, green),
      ]);
      typeAfter(his.document, "Boats wait", " outside");

      const both = ["The tide comes in.", "Boats wait outside."];
      await eventually(() => {
        expect(blocksOf(hers.document)).toEqual(both);
        expect(blocksOf(his.document)).toEqual(both);
      });
      expect(await prisma.textDocument.count()).toBe(1);
    });
  });

  describe("a process that stops in the middle of a save", () => {
    it("leaves the text, its document, and its history as they were before the save", async () => {
      const tides = await addTides("Start.");
      const { documents, room, live } = await openDirectly(tides);
      const before = await storedDocument();
      typeAfter(live, "Start", "ed");
      const real = prisma.$transaction.bind(prisma);
      vi.spyOn(prisma, "$transaction").mockImplementationOnce(((
        work: (tx: unknown) => Promise<unknown>,
      ) =>
        real(async (tx) => {
          await work(tx);
          throw new Error("stopped before the commit");
        })) as never);

      await expect(documents.save(room, live, [dana.userId])).rejects.toThrow(
        "stopped",
      );

      expect(await storedContent()).toBe("Start.");
      expect(await storedDocument()).toEqual(before);
      expect(await historyOf(tides.id)).toHaveLength(1);
      expect(await documents.save(room, live, [dana.userId])).toBeNull();
      expect(await storedContent()).toBe("Started.");
    });

    it("doesn't repeat the text for a browser that never heard of the commit", async () => {
      const tides = await addTides("Start.");
      const { documents, room, live } = await openDirectly(tides);
      typeAfter(live, "Start", "ed");
      const browser = new Y.Doc();
      Y.applyUpdate(browser, Y.encodeStateAsUpdate(live));
      await documents.save(room, live, [dana.userId]);

      // The process is gone, and the browser joins the other one.
      const issued = await green.tabs.ticket(dana, slug, tides);
      const tab = green.tabs.open();
      const again = await tab.join(issued, browser);
      typeAfter(again.provider.document, "Started", " again");

      await becomes("Started again.");
    });
  });

  describe("secret sections", () => {
    const heir = { id: id("heir"), body: "There is an heir." };
    const withHeir = text("Open.", marker("heir"), "Later.");

    it("keeps who knows a section that is deleted and put back while the text is open", async () => {
      const hers = await open(await addTides(withHeir, [heir]));
      await share(heir.id);
      const undo = undoOf(hers.document);

      deleteBlock(hers.document, 1);
      await becomes(text("Open.", "Later."));
      undo.undo();
      await becomes(withHeir);

      hers.tab.leave();
      await eventually(() => expect(blue.module.get(CollabRooms).size).toBe(0));
      expect(await storedSections()).toEqual([
        { ...heir, sharedWith: ["ALL_PLAYERS"] },
      ]);
    });

    it("deletes a removed section with the save that removes it, as one change of the history", async () => {
      const tides = await addTides(withHeir, [heir]);
      const hers = await open(tides);

      deleteBlock(hers.document, 1);
      await becomes(text("Open.", "Later."));

      const read = await api(dana, "get", "/lore/tides").expect(200);
      expect(read.body).toMatchObject({
        content: text("Open.", "Later."),
        sections: [],
      });
      expect(await storedSections()).toEqual([]);
      expect(await historyOf(tides.id)).toHaveLength(2);
    });

    const nobodyIsLeft = () =>
      eventually(() => expect(blue.module.get(CollabRooms).size).toBe(0));

    /** Someone leaves with their copy of the text, and joins again with it. */
    const rejoin = async (tides: CollabTicketRequest, copy: Y.Doc) => {
      const issued = await blue.tabs.ticket(dana, slug, tides);
      const tab = blue.tabs.open();
      return Object.assign(await tab.join(issued, copy), {
        tab,
        document: copy,
      });
    };

    /** The removed section that comes back is announced, with no readers. */
    const comesBackUnshared = async (hers: CollabRoomTab, body = heir.body) => {
      await eventually(() =>
        expect(hers.notices).toContainEqual({
          type: "sections-separated",
          ids: [heir.id],
        }),
      );
      expect(await storedSections()).toEqual([
        { id: heir.id, body, sharedWith: [] },
      ]);
    };

    it("gives a section its readers back when it is put back after everyone left", async () => {
      const tides = await addTides(withHeir, [heir]);
      const hers = await open(tides);
      await share(heir.id);
      const undo = undoOf(hers.document);
      deleteBlock(hers.document, 1);
      await becomes(text("Open.", "Later."));
      hers.tab.leave();
      await nobodyIsLeft();

      const again = await rejoin(tides, hers.document);
      undo.undo();

      await becomes(withHeir);
      await eventually(() => expect(saves(again)).toBeGreaterThan(0));
      expect(await storedSections()).toEqual([
        { ...heir, sharedWith: ["ALL_PLAYERS"] },
      ]);
      expect(again.notices.map((notice) => notice.type)).not.toContain(
        "sections-separated",
      );
    });

    it("shares a section that comes back with other words with nobody, and says so", async () => {
      const hers = await open(await addTides(withHeir, [heir]));
      await share(heir.id);
      deleteBlock(hers.document, 1);
      await becomes(text("Open.", "Later."));

      addBlock(hers.document, section(heir.id, "The heir is Oswin."));

      await comesBackUnshared(hers, "The heir is Oswin.");
    });

    it("says that a section came back without the player who left meanwhile", async () => {
      const mira = await fixture.join(dana, slug, "PLAYER", "Mira");
      const hers = await open(await addTides(withHeir, [heir]));
      await prisma.knowledgeGrant.create({
        data: {
          projectId,
          sectionId: heir.id,
          audience: "MEMBER",
          memberId: mira.memberId,
        },
      });
      const undo = undoOf(hers.document);
      deleteBlock(hers.document, 1);
      await becomes(text("Open.", "Later."));
      await api(dana, "delete", `/members/${mira.memberId}`).expect((res) =>
        expect(res.status).toBeLessThan(300),
      );

      undo.undo();

      await comesBackUnshared(hers);
    });

    it("doesn't give back readers that an author took away before it was removed again", async () => {
      const hers = await open(await addTides(withHeir, [heir]));
      await share(heir.id);
      const undo = undoOf(hers.document);
      deleteBlock(hers.document, 1);
      await becomes(text("Open.", "Later."));
      undo.undo();
      await becomes(withHeir);
      await prisma.knowledgeGrant.deleteMany();

      deleteBlock(hers.document, 1);
      await becomes(text("Open.", "Later."));
      undo.undo();
      await becomes(withHeir);

      expect(await storedSections()).toEqual([{ ...heir, sharedWith: [] }]);
    });

    it("says that a section deleted in a form came back without its readers", async () => {
      const hers = await open(await addTides(withHeir, [heir]));
      await share(heir.id);
      await api(dana, "patch", "/lore/tides", {
        content: text("Open.", "Later."),
        sections: [{ ...heir, field: "content" }],
      }).expect(200);
      await eventually(() =>
        expect(blocksOf(hers.document)).toEqual(["Open.", "Later."]),
      );

      addBlock(hers.document, section(heir.id, heir.body));

      await comesBackUnshared(hers);
    });

    it("says that a section deleted by an undo came back without its readers", async () => {
      const tides = await addTides(text("Open.", "Later."));
      const hers = await open(tides);
      await api(dana, "patch", "/lore/tides", {
        content: withHeir,
        sections: [{ ...heir, field: "content" }],
      }).expect(200);
      await eventually(() => expect(blocksOf(hers.document)).toHaveLength(3));
      await share(heir.id);
      const [added] = await historyOf(tides.id);
      await api(dana, "post", `/history/${added!.id}/undo`).expect(200);
      await eventually(() =>
        expect(blocksOf(hers.document)).toEqual(["Open.", "Later."]),
      );

      addBlock(hers.document, section(heir.id, heir.body));

      await comesBackUnshared(hers);
    });

    it("says that an undo brought back a section without its readers", async () => {
      const mira = await fixture.join(dana, slug, "PLAYER", "Mira");
      const tides = await addTides(withHeir, [heir]);
      const hers = await open(tides);
      await prisma.knowledgeGrant.create({
        data: {
          projectId,
          sectionId: heir.id,
          audience: "MEMBER",
          memberId: mira.memberId,
        },
      });
      await api(dana, "patch", "/lore/tides", {
        content: text("Open.", "Later."),
        sections: [{ ...heir, field: "content" }],
      }).expect(200);
      const [removal] = await historyOf(tides.id);
      await api(dana, "delete", `/members/${mira.memberId}`).expect((res) =>
        expect(res.status).toBeLessThan(300),
      );

      await api(dana, "post", `/history/${removal!.id}/undo`).expect(200);

      await comesBackUnshared(hers);
    });

    it("moves its readers with a section that is cut from one text and pasted in another of the record", async () => {
      const kael = (
        await api(dana, "post", "/entities", {
          type: "CHARACTER",
          name: "Kael",
          description: text("Tall.", marker("heir")),
          backstory: "Born at sea.",
          sections: [{ ...heir, field: "description" }],
        }).expect(201)
      ).body as { id: string };
      await share(heir.id);
      const description = await open(
        sharedText("Entity", kael.id, "description"),
      );
      const backstory = await open(sharedText("Entity", kael.id, "backstory"));
      const texts = () =>
        prisma.entity.findUniqueOrThrow({
          where: { id: kael.id },
          select: { description: true, backstory: true },
        });

      deleteBlock(description.document, 1);
      await eventually(async () =>
        expect((await texts()).description).toBe("Tall."),
      );
      addBlock(backstory.document, section(heir.id, heir.body));

      await eventually(async () =>
        expect(await texts()).toEqual({
          description: "Tall.",
          backstory: text("Born at sea.", marker("heir")),
        }),
      );
      expect(await storedSections()).toEqual([
        { ...heir, sharedWith: ["ALL_PLAYERS"] },
      ]);
    });

    describe("of Notes, shared by an earlier release", () => {
      let description: Awaited<ReturnType<typeof open>>;
      let kaelId: string;

      beforeEach(async () => {
        const kael = await api(dana, "post", "/entities", {
          type: "CHARACTER",
          name: "Kael",
          description: "Tall.",
          notes: text("Ask Ravi.", marker("heir")),
          sections: [{ ...heir, field: "notes" }],
        }).expect(201);
        kaelId = kael.body.id;
        await share(heir.id);
        description = await open(sharedText("Entity", kaelId, "description"));
      });

      it("shares one that comes back in the open description with nobody, and says so", async () => {
        const notes = await open(sharedText("Entity", kaelId, "notes"));
        deleteBlock(notes.document, 1);
        await eventually(async () =>
          expect(await storedSections()).toEqual([]),
        );

        addBlock(description.document, section(heir.id, heir.body));

        await comesBackUnshared(description);
      });

      it("shares one that a form moves to the open description with nobody, and says so", async () => {
        await api(dana, "patch", "/entities/kael", {
          description: text("Tall.", marker("heir")),
          sections: [{ ...heir, field: "description" }],
        }).expect(200);

        await comesBackUnshared(description);
      });
    });

    it("tells of a copied section on every visit until an author has seen it", async () => {
      const tides = await addTides(withHeir, [heir]);
      const { documents, room, live } = await openDirectly(tides);
      addBlock(live, section(heir.id, "There is an heir."));
      await documents.save(room, live, [dana.userId]);
      const copy = (await storedSections()).find((row) => row.id !== heir.id)!;
      const notice = { type: "sections-separated", ids: [copy.id] };
      await prisma.worldMember.update({
        where: { id: ravi.memberId },
        data: { status: "READ_ONLY", statusReason: null },
      });

      const first = await open(tides);
      await eventually(() => expect(first.notices).toContainEqual(notice));
      first.tab.leave();
      const hers = await open(tides);
      const his = await open(tides, ravi);
      await eventually(() => expect(hers.notices).toContainEqual(notice));
      expect(his.notices).not.toContainEqual(notice);
      // Only someone who can share the section says that it was seen.
      for (const room of [his, hers]) {
        room.provider.sendStateless(
          JSON.stringify({ type: "sections-seen", ids: [copy.id] }),
        );
        if (room === his) {
          const visit = await open(tides);
          await eventually(() => expect(visit.notices).toContainEqual(notice));
        }
      }
      await eventually(async () =>
        expect(await blue.module.get(TextDocuments).unshared(room)).toEqual([]),
      );
    });

    it("shares a copied section with nobody, and says which one it is", async () => {
      const hers = await open(await addTides(withHeir, [heir]));
      await share(heir.id);

      addBlock(hers.document, section(heir.id, "There is an heir."));

      await eventually(async () =>
        expect((await storedSections()).map((row) => row.sharedWith)).toEqual(
          expect.arrayContaining([["ALL_PLAYERS"], []]),
        ),
      );
      const rows = await storedSections();
      const copy = rows.find((row) => row.id !== heir.id)!;
      expect(rows).toHaveLength(2);
      expect(copy).toMatchObject({ body: heir.body, sharedWith: [] });
      await eventually(() =>
        expect(hers.notices).toContainEqual({
          type: "sections-separated",
          ids: [copy.id],
        }),
      );
    });

    it("gives a section pasted from another record a new id, and leaves that record's section alone", async () => {
      await api(dana, "post", "/lore", {
        title: "Heirs",
        content: marker("heir"),
        sections: [{ ...heir, field: "content" }],
      }).expect(201);
      await share(heir.id);
      const work = await addTides("Open.");
      const hers = await open(work);

      addBlock(hers.document, section(heir.id, "Changed words."));

      await eventually(async () =>
        expect(await storedSections()).toHaveLength(2),
      );
      const rows = await storedSections();
      expect(rows).toContainEqual({ ...heir, sharedWith: ["ALL_PLAYERS"] });
      const pasted = rows.find((row) => row.id !== heir.id)!;
      expect(pasted).toMatchObject({ body: "Changed words.", sharedWith: [] });
      const stored = await prisma.loreArticle.findUniqueOrThrow({
        where: { id: work.id },
      });
      expect(stored.content).toBe(
        text("Open.", `<!-- loreum:section ${pasted.id} -->`),
      );
    });

    it("gives a pasted section a new id when a section with its id is saved elsewhere at the same moment", async () => {
      const tides = await addTides("Open.");
      const { documents, room, live } = await openDirectly(tides);
      addBlock(live, section(heir.id, "Changed words."));
      const elsewhere = await heldTransaction(prisma, async (tx) => {
        await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`LoreArticle:${projectId}:${tides.id}`}))`;
        const other = await tx.loreArticle.create({
          data: {
            projectId,
            title: "Heirs",
            slug: "heirs",
            content: marker("heir"),
          },
        });
        await tx.textSection.create({
          data: {
            ...heir,
            projectId,
            field: "content",
            loreArticleId: other.id,
            knowledgeGrants: { create: { audience: "ALL_PLAYERS" } },
          },
        });
      });

      const saving = documents.save(room, live, [dana.userId]);
      await sessionsWait(prisma);
      await elsewhere.commit();
      await saving;
      const separated = await documents.unshared(room);

      const rows = await storedSections();
      expect(rows).toHaveLength(2);
      expect(rows).toContainEqual({ ...heir, sharedWith: ["ALL_PLAYERS"] });
      expect(rows).toContainEqual({
        id: separated[0],
        body: "Changed words.",
        sharedWith: [],
      });
    });

    it("shares a restored section with nobody, though it was only just removed", async () => {
      const tides = await addTides(withHeir, [heir]);
      await share(heir.id);
      const [created] = await historyOf(tides.id);
      const hers = await open(tides);
      deleteBlock(hers.document, 1);
      await becomes(text("Open.", "Later."));

      await api(dana, "post", `/history/${created!.id}/restore`).expect(200);

      expect(await storedContent()).toBe(withHeir);
      expect(await storedSections()).toEqual([{ ...heir, sharedWith: [] }]);
      await eventually(() =>
        expect(blocksOf(hers.document)).toEqual([
          "Open.",
          "There is an heir.",
          "Later.",
        ]),
      );
    });

    it("merges a form's change to a section with what is typed in it", async () => {
      const hers = await open(await addTides(withHeir, [heir]));

      await api(dana, "patch", "/lore/tides", {
        content: withHeir,
        sections: [
          { ...heir, field: "content", body: "Once there is an heir." },
        ],
      }).expect(200);
      typeAfter(hers.document, "an heir", " in hiding");

      await eventually(async () =>
        expect(await storedSections()).toEqual([
          {
            id: heir.id,
            body: "Once there is an heir in hiding.",
            sharedWith: [],
          },
        ]),
      );
    });

    it("says nothing of a section to a player who reads the text, its history, or the wiki", async () => {
      const mira = await fixture.join(dana, slug, "PLAYER", "Mira");
      await prisma.project.update({
        where: { id: projectId },
        data: { visibility: "PUBLIC" },
      });
      const hers = await open(await addTides(withHeir, [heir]));
      typeAfter(hers.document, "an heir", " named Oswin");
      await eventually(async () =>
        expect((await storedSections())[0]!.body).toContain("Oswin"),
      );

      const answers = await Promise.all(
        ["/lore/tides", "/lore", "/history"].map(
          async (path) => (await api(mira, "get", path)).text,
        ),
      );
      const wiki = await fixture.as(
        mira,
        "get",
        `/v1/worlds/${slug}/lore/tides`,
      );
      const found = await api(mira, "get", "/search?q=Oswin").expect(200);
      expect(found.body.results).toEqual([]);
      expect(wiki.status).toBe(200);
      const refused = await api(
        mira,
        "post",
        "/collab/tickets",
        sharedText("LoreArticle", "any", "content"),
      ).expect(403);

      for (const answer of [...answers, wiki.text, refused.text]) {
        expect(answer).not.toMatch(/heir|Oswin|loreum:section/);
      }
    });
  });

  describe("a document that can't be merged", () => {
    const unreadable: [string, (document: Y.Doc) => void][] = [
      [
        "a block of an unknown kind",
        (document) => addBlock(document, new Y.XmlElement("unknownThing")),
      ],
      [
        "words outside any paragraph",
        (document) =>
          document
            .getXmlFragment(COLLAB_FRAGMENT)
            .insert(0, [new Y.XmlText("loose words")]),
      ],
      [
        "an unknown kind of formatting",
        (document) => {
          const block = paragraph("Shouted.");
          addBlock(document, block);
          (block.get(0) as Y.XmlText).format(0, 7, { shouted: {} });
        },
      ],
      [
        "an object among the words",
        (document) => {
          const block = paragraph("Holds ");
          addBlock(document, block);
          (block.get(0) as Y.XmlText).insertEmbed(6, { a: 1 });
        },
      ],
    ];

    it.each(unreadable)(
      "is kept open without %s, and only its sender must connect again",
      async (_what, write) => {
        const tides = await addTides("Start.");
        const hers = await open(tides);
        const his = await open(tides, ravi);
        const { epoch } = await storedDocument();
        typeAfter(hers.document, "Start", "ed");

        write(his.document);

        expect(await his.tab.closed).toEqual({
          code: 1012,
          reason: "content removed",
        });
        await eventually(async () =>
          expect(await storedContent()).toMatch(/^Started\./),
        );
        typeAfter(hers.document, "Started", " again");
        await eventually(async () =>
          expect(await storedContent()).toMatch(/^Started again\./),
        );
        expect(await storedDocument()).toMatchObject({
          epoch,
          damagedState: null,
          unsavedState: null,
        });
      },
    );

    const looseWords = (document: Y.Doc, words: string) =>
      document
        .getXmlFragment(COLLAB_FRAGMENT)
        .insert(0, [new Y.XmlText(words)]);

    it("is started again from the saved text when it can't be repaired, and is kept up to a limit", async () => {
      const tides = await addTides("Start.");
      const { documents, room } = await openDirectly(tides);
      const epochs = new Set<string>();
      const sizes: number[] = [];

      for (const letter of ["a", "b", "c", "d"]) {
        const live = new Y.Doc();
        await documents.load(room, live, dana.userId);
        looseWords(live, letter.repeat(1_900_000));
        await expect(documents.save(room, live, [dana.userId])).rejects.toThrow(
          RoomRestarted,
        );
        const { epoch, damagedState } = await storedDocument();
        epochs.add(epoch);
        sizes.push(damagedState!.byteLength);
      }

      expect(epochs.size).toBe(4);
      expect(Math.max(...sizes)).toBeLessThan(6_000_000);
      const kept = new Y.Doc();
      Y.applyUpdate(kept, (await storedDocument()).damagedState!);
      expect(blocksOf(kept)).toContain("d".repeat(1_900_000));
      expect(await storedContent()).toBe("Start.");
    });

    it("keeps its epoch and is refused when a later release's content is in it", async () => {
      const tides = await addTides("Start.");
      const { documents, room, live } = await openDirectly(tides);
      const { epoch } = await storedDocument();
      addBlock(live, new Y.XmlElement("unknownThing"));

      await expect(documents.save(room, live, [dana.userId])).rejects.toThrow(
        RoomRestarted,
      );

      const stored = await storedDocument();
      expect(stored.epoch).toBe(epoch);
      expect(stored.unsavedState).not.toBeNull();
      await expect(
        documents.load(room, new Y.Doc(), dana.userId),
      ).rejects.toThrow(TextFromLaterRelease);
    });

    it("is not joined with a ticket for the document before it", async () => {
      const tides = await addTides("Start.");
      const issued = await blue.tabs.ticket(dana, slug, tides);
      await prisma.textDocument.updateMany({ data: { epoch: "another" } });

      const tab = blue.tabs.open();
      const browser = new Y.Doc();
      void tab.join(issued, browser);

      expect((await tab.closed).code).toBe(1012);
      expect(blocksOf(browser)).toEqual([]);
      expect((await blue.tabs.ticket(dana, slug, tides)).epoch).toBe("another");
    });

    it("is refused to a page and to a process that know another version of its content", async () => {
      const tides = await addTides("Start.");
      const page = await api(dana, "post", "/collab/tickets", {
        ...tides,
        schemaVersion: COLLAB_SCHEMA_VERSION + 1,
      }).expect(409);
      expect(page.body.error).toBe("schema_changed");
      await blue.tabs.ticket(dana, slug, tides);
      await prisma.textDocument.updateMany({
        data: { schemaVersion: COLLAB_SCHEMA_VERSION + 1 },
      });

      await api(dana, "post", "/collab/tickets", tides).expect(503);
    });

    it("is refused for a text too complex to show with formatting", async () => {
      const tides = await addTides(`${"> ".repeat(300)}deep`);

      const res = await api(dana, "post", "/collab/tickets", tides).expect(409);

      expect(res.body.error).toBe("too_complex");
    });

    it("closes, and keeps what was typed, when a form makes the text too complex", async () => {
      const tides = await addTides("Start.");
      const hers = await open(tides);
      typeAfter(hers.document, "Start", "ed");
      await becomes("Started.");

      await api(dana, "patch", "/lore/tides", {
        content: `${"> ".repeat(300)}deep`,
      }).expect(200);

      expect((await hers.tab.closed).code).toBe(1012);
      expect(await storedContent()).toBe(`${"> ".repeat(300)}deep`);
      expect(await keptBlocks()).toEqual(["Started."]);
    });

    it("keeps words that weren't saved yet apart when a form makes the text too complex", async () => {
      const tides = await addTides("Start.");
      const { documents, room, live } = await openDirectly(tides);
      typeAfter(live, "Start", "ed");
      await prisma.loreArticle.update({
        where: { id: tides.id },
        data: { content: `${"> ".repeat(300)}deep` },
      });

      await expect(documents.refresh(room, live)).rejects.toThrow(
        RoomRestarted,
      );

      expect((await storedDocument()).unsavedState).not.toBeNull();
      expect(await keptBlocks()).toEqual(["Started."]);
    });

    /** The stored document with its unsaved changes. */
    const keptBlocks = async () => {
      const { state, unsavedState } = await storedDocument();
      const kept = new Y.Doc();
      Y.applyUpdate(kept, state);
      if (unsavedState) Y.applyUpdate(kept, unsavedState);
      return blocksOf(kept);
    };
  });

  describe("a long text", () => {
    const lines = Array.from(
      { length: 1_000 },
      (_, line) => `Line ${line} says that the **tide** comes in at the shore.`,
    );

    it("is parsed in another thread and saved with one word changed", async () => {
      const hers = await open(await addTides(text(...lines)));

      typeAfter(hers.document, "Line 500", " now");

      const changed = [...lines];
      changed[500] = changed[500]!.replace("Line 500", "Line 500 now");
      await becomes(text(...changed));
    });

    it("gives a pasted section of another record a new id", async () => {
      await api(dana, "post", "/lore", {
        title: "Heirs",
        content: marker("heir"),
        sections: [{ id: id("heir"), body: "Kael.", field: "content" }],
      }).expect(201);
      const tides = await addTides(text(...lines));
      const { documents, room, live } = await openDirectly(tides);
      addBlock(live, section(id("heir"), "Pasted."));

      await documents.save(room, live, [dana.userId]);
      const separated = await documents.unshared(room);

      expect(separated).toEqual([expect.not.stringMatching(id("heir"))]);
      const rows = await storedSections();
      expect(rows).toHaveLength(2);
      expect(rows).toContainEqual({
        id: id("heir"),
        body: "Kael.",
        sharedWith: [],
      });
      expect(rows).toContainEqual({
        id: separated[0],
        body: "Pasted.",
        sharedWith: [],
      });
    });

    it("that is slow to write as Markdown doesn't hold up the API while it is saved", async () => {
      const { documents, room, live } = await openDirectly(
        await addTides("Start."),
      );
      const words = "<!-- ".repeat(12_000);
      addBlock(live, paragraph(words));
      const delay = monitorEventLoopDelay({ resolution: 10 });
      delay.enable();
      // The first tick only starts the clock.
      await eventually(() => expect(delay.count).toBeGreaterThan(0));
      const started = performance.now();

      const unsaved = await documents.save(room, live, [dana.userId]);

      delay.disable();
      const took = performance.now() - started;
      expect(unsaved).toBeNull();
      expect(delay.max / 1e6).toBeLessThan(took / 3);
    });
  });

  describe("a slow conversion", () => {
    it("never runs while a transaction or the record's lock is held", async () => {
      const tides = await addTides();
      const thread = blue.module.get(MarkdownThread);
      const convert = thread.convert.bind(thread);
      const heldLocks: number[] = [];
      vi.spyOn(thread, "convert").mockImplementation((async (
        ...args: Parameters<typeof convert>
      ) => {
        const [row] = await green.prisma.$queryRaw<{ held: number }[]>`
          SELECT count(*)::int AS held FROM pg_locks
          WHERE locktype = 'advisory' AND granted
            AND database = (SELECT oid FROM pg_database WHERE datname = current_database())`;
        heldLocks.push(row!.held);
        return convert(...args);
      }) as never);

      const { documents, room, live } = await openDirectly(tides);
      typeAfter(live, "comes in", " fast");
      await prisma.loreArticle.update({
        where: { id: tides.id },
        data: { content: text("The tide comes in.", "Ships wait.") },
      });
      await documents.save(room, live, [dana.userId]);
      // Another writer commits between the conversion and the lock.
      const form = await heldTransaction(prisma, async (tx) => {
        await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`LoreArticle:${projectId}:${tides.id}`}))`;
        await tx.loreArticle.update({
          where: { id: tides.id },
          data: { content: text("The tide comes in fast.", "Rafts wait.") },
        });
      });
      heldLocks.length = 0;
      typeAfter(live, "fast", " today");
      const saving = documents.save(room, live, [dana.userId]);
      await sessionsWait(prisma);
      const whileFormHeldIt = heldLocks.splice(0);
      await form.commit();
      await saving;
      looseWord(live);
      await documents.save(room, live, [dana.userId]).catch(() => undefined);

      expect(await storedContent()).toBe(
        text("The tide comes in fast today.", "Rafts wait."),
      );
      expect(whileFormHeldIt.every((held) => held <= 1)).toBe(true);
      expect(heldLocks).not.toHaveLength(0);
      expect(heldLocks).toEqual(heldLocks.map(() => 0));
    });

    const looseWord = (document: Y.Doc) =>
      document
        .getXmlFragment(COLLAB_FRAGMENT)
        .insert(0, [new Y.XmlText("loose")]);

    it("leaves nothing unsaved when a save that was running finishes while the server stops", async () => {
      const tides = await addTides();
      const { documents, room, live } = await openDirectly(tides);
      typeAfter(live, "comes in", " fast");
      const form = await heldTransaction(
        prisma,
        (tx) =>
          tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`LoreArticle:${projectId}:${tides.id}`}))`,
      );
      const saving = documents.save(room, live, [dana.userId]);
      await sessionsWait(prisma);

      const storing = documents.storeUnsaved(room, live, [dana.userId]);
      await sessionsWait(prisma, 2);
      await form.commit();
      await Promise.all([saving, storing]);

      expect(await storedContent()).toBe(
        text("The tide comes in fast.", "Boats wait."),
      );
      expect(await storedDocument()).toMatchObject({
        unsavedState: null,
        unsavedByIds: [],
      });
    });

    it("doesn't keep a stopping server from storing what was typed", async () => {
      const tides = await addTides("Start.");
      const rooms = green.module.get(CollabRooms);
      const his = await open(tides, ravi, green);
      let finish!: () => void;
      const stuck = new Promise<void>((resolve) => (finish = resolve));
      const thread = green.module.get(MarkdownThread);
      const convert = thread.convert.bind(thread);
      vi.spyOn(thread, "convert").mockImplementation((async (
        ...args: Parameters<typeof convert>
      ) => {
        await stuck;
        return convert(...args);
      }) as never);
      typeAfter(his.document, "Start", "ed");
      await eventually(() =>
        expect(his.notices).toContainEqual({ type: "saving", save: 1 }),
      );
      his.tab.leave();

      const left = await rooms.settle(1_000);

      expect(left).toBe(0);
      const { unsavedState, unsavedByIds } = await storedDocument();
      expect(unsavedByIds).toEqual([ravi.userId]);
      const kept = new Y.Doc();
      Y.applyUpdate(kept, unsavedState!);
      expect(blocksOf(kept)).toEqual(["Started."]);
      finish();
    });
  });

  describe("many texts at once", () => {
    it("leave database connections to ordinary requests while they are saved and opened", async () => {
      const documents = blue.module.get(TextDocuments);
      const rooms = await Promise.all(
        Array.from({ length: 24 }, async (_, index) => {
          const { id: recordId } = await prisma.loreArticle.create({
            data: {
              projectId,
              title: `Tide ${index}`,
              slug: `tide-${index}`,
              content: "The tide comes in.",
            },
          });
          return {
            projectId,
            model: "LoreArticle",
            id: recordId,
            field: "content",
          } as const;
        }),
      );
      const written = rooms.slice(0, 12);
      const lives = await Promise.all(
        written.map(async (room) => {
          const live = new Y.Doc();
          await documents.load(room, live, dana.userId);
          typeAfter(live, "comes in", " fast");
          return live;
        }),
      );
      const contents = async () =>
        (
          await prisma.loreArticle.findMany({
            where: { projectId },
            select: { content: true },
          })
        ).map(({ content }) => content);

      // Every save and every first opening now waits for a record's lock.
      const elsewhere = await heldTransaction(
        green.prisma,
        (tx) => tx.$executeRaw`
          SELECT pg_advisory_xact_lock(hashtext('LoreArticle:' || ${projectId} || ':' || id))
          FROM lore_articles WHERE "projectId" = ${projectId}`,
      );
      const working = Promise.all([
        ...written.map((room, index) =>
          documents.save(room, lives[index]!, [dana.userId]),
        ),
        ...rooms.slice(12).map((room) => documents.open(room, dana.userId)),
      ]);
      await sessionsWait(green.prisma, 6);
      const meanwhile = await Promise.race([
        contents(),
        sleep(2_000, "no answer"),
      ]);
      await elsewhere.commit();
      await working;

      expect(meanwhile).toEqual(rooms.map(() => "The tide comes in."));
      expect((await contents()).sort()).toEqual(
        [
          ...rooms.slice(12).map(() => "The tide comes in."),
          ...written.map(() => "The tide comes in fast."),
        ].sort(),
      );
    });

    it("wait for a large change to their world without holding up the texts of another", async () => {
      const documents = blue.module.get(TextDocuments);
      const other = await blue.module
        .get(ProjectsService)
        .create(dana.userId, { name: "Brinefall", kind: "TABLETOP" });
      const openText = async (worldId: string, name: string) => {
        const { id: recordId } = await prisma.loreArticle.create({
          data: {
            projectId: worldId,
            title: name,
            slug: name.toLowerCase(),
            content: "The tide comes in.",
          },
        });
        const room = {
          projectId: worldId,
          model: "LoreArticle",
          id: recordId,
          field: "content",
        } as const;
        const live = new Y.Doc();
        await documents.load(room, live, dana.userId);
        typeAfter(live, "comes in", " fast");
        return () => documents.save(room, live, [dana.userId]);
      };
      // More texts than saves that run at once.
      const waiting = await Promise.all(
        ["Ebb", "Flood", "Neap", "Slack", "Spring", "Surge"].map((name) =>
          openText(projectId, name),
        ),
      );
      const saveElsewhere = await openText(other.id, "Tides");
      const contentsOf = async (worldId: string) =>
        (
          await prisma.loreArticle.findMany({
            where: { projectId: worldId },
            select: { content: true },
          })
        ).map(({ content }) => content);

      const change = await heldTransaction(green.prisma, (tx) =>
        lockWorld(tx, projectId),
      );
      const saving = Promise.all(waiting.map((save) => save()));
      const elsewhere = await Promise.race([
        saveElsewhere().then(() => "saved"),
        sleep(5_000, "no answer"),
      ]);
      const duringChange = await contentsOf(projectId);
      await change.commit();

      expect(elsewhere).toBe("saved");
      expect(await contentsOf(other.id)).toEqual(["The tide comes in fast."]);
      expect(duringChange).toEqual(waiting.map(() => "The tide comes in."));
      expect(await saving).toEqual(waiting.map(() => null));
      expect(await contentsOf(projectId)).toEqual(
        waiting.map(() => "The tide comes in fast."),
      );
    });
  });

  describe("the public wiki", () => {
    it("is refreshed on a delay during a session and at once when the last person leaves", async () => {
      const wiki = blue.module.get(WikiRevalidationService);
      const autosaved = vi.spyOn(wiki, "projectAutosaved");
      const changed = vi.spyOn(wiki, "projectChanged");
      const flushed = vi.spyOn(wiki, "flush");
      const tides = await addTides("Start.");
      const hers = await open(tides);
      changed.mockClear();

      typeAfter(hers.document, "Start", "ed");
      await becomes("Started.");
      await eventually(() => expect(autosaved).toHaveBeenCalled());
      expect(flushed).not.toHaveBeenCalled();
      hers.tab.leave();

      await eventually(() => expect(flushed).toHaveBeenCalledWith(projectId));
      expect(changed).not.toHaveBeenCalled();
    });
  });

  describe("the daily cleanup", () => {
    const tomorrow = () => new Date(Date.now() + 25 * 60 * 60 * 1000);

    it("deletes the documents of deleted records and no other", async () => {
      const tides = await addTides();
      const other = await api(dana, "post", "/lore", {
        title: "Boats",
        content: "Boats.",
      }).expect(201);
      await blue.tabs.ticket(dana, slug, tides);
      await blue.tabs.ticket(
        dana,
        slug,
        sharedText("LoreArticle", other.body.id, "content"),
      );
      await prisma.loreArticle.delete({ where: { id: tides.id } });

      expect(await blue.module.get(TextDocuments).sweep(tomorrow())).toBe(1);

      expect(
        await prisma.textDocument.findMany({ select: { targetId: true } }),
      ).toEqual([{ targetId: other.body.id }]);
    });

    describe("of removed sections", () => {
      const heir = { id: id("heir"), body: "There is an heir." };
      const inDays = (days: number) =>
        new Date(Date.now() + days * 24 * 60 * 60 * 1000);

      /** A text whose section, which all players could read, was removed. */
      const removed = async () => {
        const tides = await addTides(text("Open.", marker("heir")), [heir]);
        await share(heir.id);
        const opened = await openDirectly(tides);
        deleteBlock(opened.live, 1);
        await opened.documents.save(opened.room, opened.live, [dana.userId]);
        return { tides, ...opened };
      };

      const putBack = async ({
        documents,
        room,
        live,
      }: Awaited<ReturnType<typeof removed>>) => {
        addBlock(live, section(heir.id, heir.body));
        await documents.save(room, live, [dana.userId]);
        return {
          sections: await storedSections(),
          unshared: await documents.unshared(room),
        };
      };

      it("keeps who could read them for 30 days", async () => {
        const text = await removed();

        await text.documents.sweep(inDays(29));

        expect(await putBack(text)).toEqual({
          sections: [{ ...heir, sharedWith: ["ALL_PLAYERS"] }],
          unshared: [],
        });
      });

      it("forgets their words and readers after that, and a section that comes back is still announced", async () => {
        const text = await removed();

        await text.documents.sweep(inDays(31));

        expect(
          await prisma.removedSection.findMany({
            select: { id: true, body: true, grants: true },
          }),
        ).toEqual([{ id: heir.id, body: "", grants: [] }]);
        expect(await putBack(text)).toEqual({
          sections: [{ ...heir, sharedWith: [] }],
          unshared: [heir.id],
        });
      });

      it("keeps them longer while the record has words that aren't saved, which can hold the section", async () => {
        const text = await removed();
        await prisma.textDocument.updateMany({
          data: {
            unsavedState: new Uint8Array(Y.encodeStateAsUpdate(text.live)),
          },
        });

        await text.documents.sweep(inDays(31));

        expect((await putBack(text)).sections).toEqual([
          { ...heir, sharedWith: ["ALL_PLAYERS"] },
        ]);
      });

      it("deletes them after a year, whatever the record holds", async () => {
        const { documents, live } = await removed();
        await prisma.textDocument.updateMany({
          data: { unsavedState: new Uint8Array(Y.encodeStateAsUpdate(live)) },
        });

        await documents.sweep(inDays(364));
        const before = await prisma.removedSection.count();
        await documents.sweep(inDays(366));

        expect(before).toBe(1);
        expect(await prisma.removedSection.count()).toBe(0);
      });

      it("forgets each world's own when two worlds removed a section with one id", async () => {
        const { documents } = await removed();
        const mine = await prisma.removedSection.findFirstOrThrow();
        const other = await prisma.project.create({
          data: { name: "Other", slug: "other", ownerId: dana.userId },
        });
        await prisma.removedSection.create({
          data: {
            id: mine.id,
            projectId: other.id,
            model: "LoreArticle",
            recordId: "theirs",
            body: "Theirs",
            grants: [],
          },
        });

        // The other world has no such record.
        await documents.sweep(tomorrow());

        expect(await prisma.removedSection.findMany()).toEqual([mine]);
      });

      it("deletes them with their record", async () => {
        const { tides, documents } = await removed();
        await prisma.loreArticle.delete({ where: { id: tides.id } });

        await documents.sweep(tomorrow());

        expect(await prisma.removedSection.count()).toBe(0);
      });
    });
  });

  describe("a world that is restored", () => {
    const king = { id: id("king"), body: "The king is dead." };
    const withKing = text("Open.", marker("king"), "Later.");

    beforeEach(() => {
      process.env.WORLD_RESTORE_ENABLED = "true";
    });
    afterEach(() => {
      delete process.env.WORLD_RESTORE_ENABLED;
    });

    /** Restores the world to just before the article's newest entry. */
    async function restoreBeforeLast(tides: CollabTicketRequest) {
      const [last] = await historyOf(tides.id);
      const { body } = await api(dana, "post", "/restores", {
        beforeEntryId: last!.id,
      }).expect(201);
      const reaches = async (status: string) => {
        let found: { preview: { seen: string } } | undefined;
        await eventually(async () => {
          const res = await api(dana, "get", `/restores/${body.id}`);
          expect(res.body).toMatchObject({ status, message: null });
          found = res.body;
        });
        return found!;
      };
      const { preview } = await reaches("ready");
      await api(dana, "post", `/restores/${body.id}/apply`, {
        seen: preview.seen,
      }).expect(200);
      await reaches("done");
    }

    it("shows the restored words in an open text, and saves what is typed after them", async () => {
      const tides = await addTides();
      const hers = await open(tides);
      const his = await open(tides, ravi, green);
      await api(dana, "patch", "/lore/tides", {
        content: text("The tide comes in.", "Ships wait."),
      }).expect(200);
      for (const { document } of [hers, his]) {
        await eventually(() =>
          expect(blocksOf(document)[1]).toBe("Ships wait."),
        );
      }

      await restoreBeforeLast(tides);

      for (const { document } of [hers, his]) {
        await eventually(() =>
          expect(blocksOf(document)[1]).toBe("Boats wait."),
        );
      }
      typeAfter(his.document, "comes in", " fast");
      await becomes(text("The tide comes in fast.", "Boats wait."));
    });

    it("shows the restored words in a text that is opened later", async () => {
      const tides = await addTides();
      const { documents, room, live } = await openDirectly(tides);
      typeAfter(live, "comes in", " fast");
      await documents.save(room, live, [dana.userId]);

      await restoreBeforeLast(tides);

      const hers = await open(tides);
      expect(blocksOf(hers.document)).toEqual([
        "The tide comes in.",
        "Boats wait.",
      ]);
    });

    it("gives no readers to a section that an open text puts back after it", async () => {
      const tides = await addTides(text("Open.", "Later."));
      const hers = await open(tides);
      await api(dana, "patch", "/lore/tides", {
        content: withKing,
        sections: [{ ...king, field: "content" }],
      }).expect(200);
      await eventually(() => expect(blocksOf(hers.document)).toHaveLength(3));
      await share(king.id);

      await restoreBeforeLast(tides);
      await eventually(() =>
        expect(blocksOf(hers.document)).toEqual(["Open.", "Later."]),
      );
      addBlock(hers.document, section(king.id, king.body));

      await eventually(() =>
        expect(hers.notices).toContainEqual({
          type: "sections-separated",
          ids: [king.id],
        }),
      );
      expect(await storedSections()).toEqual([{ ...king, sharedWith: [] }]);
    });

    it("brings a deleted article back without words that were never saved", async () => {
      const tides = await addTides();
      const { live } = await openDirectly(tides);
      typeAfter(live, "comes in", " and was never saved");
      await prisma.textDocument.updateMany({
        data: { unsavedState: new Uint8Array(Y.encodeStateAsUpdate(live)) },
      });
      await api(dana, "delete", "/lore/tides").expect((res) =>
        expect(res.status).toBeLessThan(300),
      );

      await restoreBeforeLast(tides);

      const hers = await open(tides);
      expect(blocksOf(hers.document)).toEqual([
        "The tide comes in.",
        "Boats wait.",
      ]);
      expect((await storedDocument()).unsavedState).toBeNull();
    });

    it("closes the text of an article that goes away", async () => {
      const tides = await addTides();
      const hers = await open(tides);

      await restoreBeforeLast(tides);

      expect((await hers.tab.closed).code).toBe(4403);
    });
  });

  it("adds a paragraph typed at the end", async () => {
    const hers = await open(await addTides("Start."));
    addBlock(hers.document, paragraph("End."));
    await becomes(text("Start.", "End."));
  });
});
