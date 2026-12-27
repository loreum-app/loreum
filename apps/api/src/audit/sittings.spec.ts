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
import type { HistoryEntry } from "@loreum/types";
import { PrismaService } from "../prisma/prisma.service";
import { ProjectsService } from "../projects/projects.service";
import { cleanDatabase, createTestApp } from "../test/helpers";
import { heldTransaction, sessionsWait } from "../test/held-transaction";
import { type Session, worldMembersFixture } from "../test/world-members";
import { AuditLedgerService } from "./audit-ledger.service";
import { lockRecord } from "./record-snapshot";

/*
 * Sittings: automatic saves of one text that extend one history entry. The
 * saves here go through the ledger the way the co-editing server's do.
 */

const MINUTE = 60_000;

describe("Sittings (integration)", () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let module: TestingModule;
  let ledger: AuditLedgerService;
  let fixture: ReturnType<typeof worldMembersFixture>;
  let dana: Session;
  let ravi: Session;
  let slug: string;
  let projectId: string;
  let articleId: string;

  beforeAll(async () => {
    process.env.COLLABORATION_ENABLED = "true";
    ({ app, prisma, module } = await createTestApp());
    ledger = module.get(AuditLedgerService);
    fixture = worldMembersFixture(app, prisma, module);
  });

  afterAll(async () => {
    delete process.env.COLLABORATION_ENABLED;
    await cleanDatabase(prisma);
    await app.close();
  });

  beforeEach(async () => {
    await cleanDatabase(prisma);
    dana = await fixture.signIn("Dana");
    ({ slug, id: projectId } = await module.get(ProjectsService).create(
      dana.userId,
      { name: "Saltmere" },
      // With its creation in the history, as a world made in the app has it.
      // Without it, an export refuses a cursor while any other database on
      // the server has an older transaction open.
      { type: "user", id: dana.userId },
    ));
    ravi = await fixture.join(dana, slug, "AUTHOR", "Ravi");
    const article = await api(dana, "post", "/lore", {
      title: "Tides",
      content: "The tide comes in.",
    }).expect(201);
    articleId = article.body.id;
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  function api(
    session: Session,
    method: "get" | "post" | "patch" | "put" | "delete",
    path: string,
    body?: object,
  ) {
    const req = fixture.as(session, method, `/v1/projects/${slug}${path}`);
    return body ? req.send(body) : req;
  }

  /** Moves the clock `minutes` on from now, for what is written after. */
  function later(minutes: number) {
    vi.useFakeTimers({
      now: Date.now() + minutes * MINUTE,
      toFake: ["Date"],
    });
  }

  /** One automatic save of the article's text, as a sitting. */
  async function autosave(session: Session, content: string, others = [""]) {
    return ledger.transact(
      { type: "user", id: session.userId },
      async (tx, writer) => {
        const before = await writer.capture(
          projectId,
          "LoreArticle",
          articleId,
          "update",
        );
        await tx.loreArticle.update({
          where: { id: articleId },
          data: { content },
        });
        await writer.record({
          projectId,
          operation: "UPDATE",
          model: "LoreArticle",
          targetId: articleId,
          before,
          sitting: { contributorUserIds: others.filter(Boolean) },
        });
        return writer.entryIdFor("LoreArticle", articleId)!;
      },
    );
  }

  async function history(): Promise<HistoryEntry[]> {
    // The session's token would have expired by the time `later` set.
    vi.useRealTimers();
    const res = await api(
      dana,
      "get",
      `/history?targetModel=LoreArticle&targetId=${articleId}`,
    ).expect(200);
    return res.body.entries;
  }

  /** The article's updates, newest first, as the texts before and after. */
  const updates = async () =>
    (await history())
      .filter((entry) => entry.operation === "UPDATE")
      .map((entry) => [entry.beforeData!.content, entry.afterData!.content]);

  const storedContent = async () =>
    (await prisma.loreArticle.findUniqueOrThrow({ where: { id: articleId } }))
      .content;

  it("extends one entry with every save of a sitting and credits everyone who wrote", async () => {
    const first = await autosave(dana, "One.");
    later(4);
    const second = await autosave(ravi, "One. Two.");
    const third = await autosave(dana, "One. Two. Three.");

    const [entry, created, ...rest] = await history();
    expect([second, third]).toEqual([first, first]);
    expect(rest).toEqual([]);
    expect(created!.operation).toBe("CREATE");
    expect(entry).toMatchObject({
      id: first,
      operation: "UPDATE",
      summary: "Edited content",
      person: { id: dana.userId, name: "Dana" },
      contributors: [
        { id: dana.userId, name: "Dana" },
        { id: ravi.userId, name: "Ravi" },
      ],
      reversible: true,
    });
    expect(entry!.beforeData!.content).toBe("The tide comes in.");
    expect(entry!.afterData!.content).toBe("One. Two. Three.");
    expect(
      Date.parse(entry!.lastChangedAt!) - Date.parse(entry!.createdAt),
    ).toBeGreaterThanOrEqual(4 * MINUTE);
  });

  it("credits everyone whose edits one save holds", async () => {
    await autosave(dana, "Together.", [ravi.userId, dana.userId]);

    const [entry] = await history();
    expect(entry!.contributors.map((person) => person.name)).toEqual([
      "Dana",
      "Ravi",
    ]);
  });

  it("names one contributor and no later change for an ordinary save", async () => {
    await api(dana, "patch", "/lore/tides", { content: "Saved." }).expect(200);

    const [entry] = await history();
    expect(entry).toMatchObject({
      contributors: [{ id: dana.userId, name: "Dana" }],
      lastChangedAt: null,
    });
  });

  describe("starts a new entry", () => {
    it("more than 5 minutes after the last save", async () => {
      await autosave(dana, "One.");
      later(4);
      await autosave(dana, "Two.");
      later(6);
      await autosave(dana, "Three.");

      expect(await updates()).toEqual([
        ["Two.", "Three."],
        ["The tide comes in.", "Two."],
      ]);
    });

    it("more than 15 minutes after the sitting began", async () => {
      await autosave(dana, "0");
      for (let save = 1; save <= 4; save += 1) {
        later(4);
        await autosave(dana, String(save));
      }

      // The fourth save after the first is 16 minutes in.
      expect(await updates()).toEqual([
        ["3", "4"],
        ["The tide comes in.", "3"],
      ]);
    });

    it("when a save removes most of a text, so that the text can be restored", async () => {
      const long = "The tide comes in twice a day. ".repeat(20).trim();
      await autosave(dana, long);
      await autosave(dana, "Oops.");
      await autosave(dana, "Oops. Where is it?");

      expect(await updates()).toEqual([
        [long, "Oops. Where is it?"],
        ["The tide comes in.", long],
      ]);
    });

    it("after someone saves the record another way", async () => {
      await autosave(dana, "One.");
      await api(ravi, "patch", "/lore/tides", { content: "Two." }).expect(200);
      await autosave(dana, "Three.");

      expect(await updates()).toEqual([
        ["Two.", "Three."],
        ["One.", "Two."],
        ["The tide comes in.", "One."],
      ]);
    });

    it("after the sitting was undone", async () => {
      const first = await autosave(dana, "One.");
      await api(dana, "post", `/history/${first}/undo`).expect(200);
      const second = await autosave(dana, "Two.");

      expect(second).not.toBe(first);
      expect(await updates()).toEqual([
        ["The tide comes in.", "Two."],
        ["The tide comes in.", "One."],
      ]);
    });

    it("after the record changed without an entry of its own", async () => {
      await api(dana, "patch", "/lore/tides", { tags: ["sea"] }).expect(200);
      await autosave(dana, "One.");
      const tag = await prisma.tag.findFirstOrThrow({ where: { projectId } });
      await prisma.tag.delete({ where: { id: tag.id } });
      await autosave(dana, "Two.");

      expect((await updates()).slice(0, 2)).toEqual([
        ["One.", "Two."],
        ["The tide comes in.", "One."],
      ]);
    });

    it("after a release without sittings wrote the newest entry", async () => {
      await autosave(dana, "One.");
      // The columns 0.16 writes, and no others.
      await prisma.$executeRaw`
        INSERT INTO "ledger_entries" ("id", "projectId", "operation",
          "targetModel", "targetId", "beforeData", "afterData", "actorType",
          "actorId", "actorUserId", "createdAt")
        SELECT 'old-release', "projectId", 'UPDATE', "targetModel", "targetId",
          "afterData", "afterData", 'user', ${dana.userId}, ${dana.userId},
          ${new Date()}
        FROM "ledger_entries"
        WHERE "targetId" = ${articleId} AND "sittingOpenedAt" IS NOT NULL`;
      await autosave(dana, "Two.");

      const entries = await history();
      expect(entries.map((entry) => entry.operation)).toEqual([
        "UPDATE",
        "UPDATE",
        "UPDATE",
        "CREATE",
      ]);
      expect(entries[1]).toMatchObject({
        id: "old-release",
        contributors: [{ id: dana.userId, name: "Dana" }],
        lastChangedAt: null,
      });
    });
  });

  it("puts two people's simultaneous saves in one entry", async () => {
    const ids = await Promise.all([
      autosave(dana, "Dana's."),
      autosave(ravi, "Ravi's."),
    ]);

    const [entry] = await history();
    expect(new Set(ids).size).toBe(1);
    expect(entry!.contributors.map((person) => person.name).sort()).toEqual([
      "Dana",
      "Ravi",
    ]);
    expect(entry!.afterData!.content).toBe(await storedContent());
  });

  it("refuses a sitting for a write that isn't one text's update", async () => {
    await expect(
      ledger.transact({ type: "user", id: dana.userId }, (_tx, writer) =>
        writer.record({
          projectId,
          operation: "UPDATE",
          model: "LoreArticle",
          targetId: articleId,
          before: null,
          opensOperation: true,
          sitting: { contributorUserIds: [] },
        }),
      ),
    ).rejects.toThrow("sitting");
  });

  it("refuses a sitting that doesn't say how the record was before it", async () => {
    await expect(
      ledger.transact({ type: "user", id: dana.userId }, (_tx, writer) =>
        writer.record({
          projectId,
          operation: "UPDATE",
          model: "LoreArticle",
          targetId: articleId,
          sitting: { contributorUserIds: [] },
        }),
      ),
    ).rejects.toThrow("sitting");
    expect(await updates()).toEqual([]);
  });

  describe("undoing a sitting", () => {
    it("puts back the text from before its first save", async () => {
      await autosave(dana, "One.");
      await autosave(ravi, "Two.");
      const entryId = await autosave(dana, "Three.");

      await api(ravi, "post", `/history/${entryId}/undo`).expect(200);

      expect(await storedContent()).toBe("The tide comes in.");
    });

    it("puts back a secret section that a later save of it removed, shared with nobody", async () => {
      const section = "heir".padEnd(24, "0");
      const marker = `<!-- loreum:section ${section} -->`;
      process.env.SECRET_SECTIONS_ENABLED = "true";
      try {
        await api(dana, "patch", "/lore/tides", {
          content: `Open.\n\n${marker}`,
          sections: [{ id: section, field: "content", body: "The heir." }],
        }).expect(200);
      } finally {
        delete process.env.SECRET_SECTIONS_ENABLED;
      }
      await prisma.knowledgeGrant.create({
        data: { projectId, sectionId: section, audience: "ALL_PLAYERS" },
      });
      // A text save first, so that the entry has no section to restore yet.
      await autosave(dana, `Open, and more.\n\n${marker}`);
      const entryId = await ledger.transact(
        { type: "user", id: dana.userId },
        async (tx, writer) => {
          const before = await writer.capture(
            projectId,
            "LoreArticle",
            articleId,
            "update",
          );
          await tx.textSection.delete({ where: { id: section } });
          await tx.loreArticle.update({
            where: { id: articleId },
            data: { content: "Open, and more." },
          });
          await writer.record({
            projectId,
            operation: "UPDATE",
            model: "LoreArticle",
            targetId: articleId,
            before,
            sitting: { contributorUserIds: [] },
          });
          return writer.entryIdFor("LoreArticle", articleId)!;
        },
      );
      expect(await updates()).toHaveLength(2);

      await api(dana, "post", `/history/${entryId}/undo`).expect(200);

      expect(await storedContent()).toBe(`Open.\n\n${marker}`);
      expect(
        await prisma.textSection.findMany({
          select: {
            id: true,
            body: true,
            knowledgeGrants: { select: { audience: true } },
          },
        }),
      ).toEqual([
        {
          id: section,
          body: "The heir.",
          knowledgeGrants: [],
        },
      ]);
    });
  });

  it("ends a sitting when a character who knows a section of the text is deleted", async () => {
    const kael = await api(dana, "post", "/entities", {
      type: "CHARACTER",
      name: "Kael the Lost",
    }).expect(201);
    await prisma.textSection.create({
      data: {
        id: "heir",
        projectId,
        loreArticleId: articleId,
        field: "content",
        body: "There is an heir.",
        knowledgeGrants: {
          create: {
            audience: "CHARACTER",
            characterId: kael.body.id,
          },
        },
      },
    });
    const sitting = await autosave(dana, "One.");
    await api(dana, "delete", `/entities/${kael.body.slug}`).expect((res) =>
      expect(res.status).toBeLessThan(300),
    );

    // Undoing the delete reads the section's words from the next entry.
    expect(await autosave(dana, "Two.")).not.toBe(sitting);
  });

  describe("incremental exports", () => {
    const exported = (since?: string, etag?: string) => {
      const req = api(dana, "get", "/export");
      if (etag) req.set("If-None-Match", etag);
      return since ? req.query({ since }) : req;
    };

    it("send a text again when a sitting that began before the cursor goes on", async () => {
      await autosave(dana, "One.");
      const full = await exported().expect(200);
      await autosave(dana, "Two.");

      const changes = await exported(
        full.body.cursor,
        full.headers.etag as string,
      ).expect(200);

      expect(
        changes.body.loreArticles.map((a: { content: string }) => a.content),
      ).toEqual(["Two."]);
    });

    it("change their ETag when a sitting goes on without the article's own row changing", async () => {
      await autosave(dana, "One.");
      const full = await exported().expect(200);
      const { updatedAt } = await prisma.loreArticle.findUniqueOrThrow({
        where: { id: articleId },
      });
      await autosave(dana, "One.");
      await prisma.$executeRaw`
        UPDATE "lore_articles" SET "updatedAt" = ${updatedAt}
        WHERE "id" = ${articleId}`;

      await exported(full.body.cursor, full.headers.etag as string).expect(200);
    });
  });

  it("refreshes the wiki after each save of a sitting", async () => {
    await autosave(dana, "One.");
    const refreshed = vi.spyOn(
      (
        ledger as unknown as {
          wikiRevalidation: { projectAutosaved(id: string): void };
        }
      ).wikiRevalidation,
      "projectAutosaved",
    );
    await autosave(dana, "Two.");

    expect(refreshed.mock.calls).toEqual([[projectId]]);
  });

  describe("for someone who is now a player", () => {
    /** Ravi's character, whose backstory Ravi and Dana wrote. */
    async function sharedSitting(writers: Session[]) {
      const kael = await api(dana, "post", "/entities", {
        type: "CHARACTER",
        name: "Kael",
      }).expect(201);
      let entryId = "";
      for (const [index, writer] of writers.entries()) {
        entryId = await ledger.transact(
          { type: "user", id: writer.userId },
          async (tx, ledgerWriter) => {
            const before = await ledgerWriter.capture(
              projectId,
              "Entity",
              kael.body.id,
              "update",
            );
            await tx.entity.update({
              where: { id: kael.body.id },
              data: { backstory: `Draft ${index}` },
            });
            await ledgerWriter.record({
              projectId,
              operation: "UPDATE",
              model: "Entity",
              targetId: kael.body.id,
              before,
              sitting: { contributorUserIds: [] },
            });
            return ledgerWriter.entryIdFor("Entity", kael.body.id)!;
          },
        );
      }
      const member = await prisma.worldMember.update({
        where: {
          projectId_userId: { projectId, userId: ravi.userId },
        },
        data: { role: "PLAYER" },
      });
      await prisma.characterAssignment.create({
        data: { projectId, entityId: kael.body.id, memberId: member.id },
      });
      return entryId;
    }

    it("hides a sitting that others wrote in too, and refuses to undo it as if it weren't there", async () => {
      const entryId = await sharedSitting([ravi, dana]);

      const list = await api(ravi, "get", "/history").expect(200);
      expect(list.body).toEqual({ entries: [], total: 0 });
      await api(ravi, "get", `/history/${entryId}`).expect(404);
      await api(ravi, "post", `/history/${entryId}/undo`).expect(404);
    });

    it("answers their undo as if the sitting weren't there when someone else joins it meanwhile", async () => {
      const entryId = await sharedSitting([ravi, ravi]);
      const { targetId } = await prisma.ledgerEntry.findUniqueOrThrow({
        where: { id: entryId },
      });
      // Dana's save has the record locked and has already joined the entry.
      const saving = await heldTransaction(prisma, async (tx) => {
        await lockRecord(tx, { projectId, model: "Entity", targetId });
        await tx.ledgerEntry.update({
          where: { id: entryId },
          data: { contributorUserIds: [ravi.userId, dana.userId] },
        });
      });

      const undoing = api(ravi, "post", `/history/${entryId}/undo`).then(
        (res) => res,
      );
      await sessionsWait(prisma);
      await saving.commit();

      const res = await undoing;
      const later = await api(ravi, "post", `/history/${entryId}/undo`);
      expect([res.status, res.body.message]).toEqual([404, "Not found"]);
      expect([later.status, later.body.message]).toEqual([404, "Not found"]);
      const kael = await prisma.entity.findUniqueOrThrow({
        where: { id: targetId },
      });
      expect(kael.backstory).toBe("Draft 1");
    });

    it("lists and undoes a sitting only they wrote in", async () => {
      const entryId = await sharedSitting([ravi, ravi]);

      const list = await api(ravi, "get", "/history").expect(200);
      expect(
        list.body.entries.map((entry: HistoryEntry) => [
          entry.id,
          entry.contributors.map((person) => person.id),
          entry.restorableTexts,
        ]),
      ).toEqual([[entryId, [ravi.userId], []]]);
      await api(ravi, "post", `/history/${entryId}/undo`).expect(200);
    });
  });
});
