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
import type { HistoryEntry, RestoreRecord, WorldRestore } from "@loreum/types";
import request from "supertest";
import { ApiKeysService } from "../api-keys/api-keys.service";
import { AuditLedgerService } from "../audit/audit-ledger.service";
import { recordedTables } from "../audit/record-snapshot";
import { RESTORE_LIMITS } from "../audit/world-moments";
import { WORLD_PAUSED_MESSAGE } from "../audit/world-pause";
import { PrismaService } from "../prisma/prisma.service";
import { heldTransaction } from "../test/held-transaction";
import { cleanDatabase, createTestApp } from "../test/helpers";
import {
  allowIncompleteEntries,
  differences,
  placeOf,
  type StoredWorld,
} from "../test/history-coverage";
import { InMemoryImageStorage } from "../test/in-memory-image-storage";
import { questWorld, type QuestWorld } from "../test/quest-world";
import type { Member } from "../test/world-members";
import { WorldRestoreService } from "./world-restore.service";

const id = (name: string) => name.padEnd(24, "0");
const marker = (name: string) => `<!-- loreum:section ${id(name)} -->`;
const text = (...blocks: string[]) => blocks.join("\n\n");
const OPEN = "Open.";
const OLDER = "The king murdered his brother.";
const NEWER = "The king is ill.";
const FLAGS = [
  "QUESTS_ENABLED",
  "COLLABORATION_ENABLED",
  "SECRET_SECTIONS_ENABLED",
  "MAP_LAYERS_ENABLED",
  "WORLD_RESTORE_ENABLED",
];

/** The preview of a restore and the restore itself, as admins use them. */
describe("Restoring a world (integration)", () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let module: TestingModule;
  let ledger: AuditLedgerService;
  let world: QuestWorld;

  beforeAll(async () => {
    for (const flag of FLAGS) vi.stubEnv(flag, "true");
    ({ app, prisma, module } = await createTestApp({
      imageStorage: new InMemoryImageStorage(),
    }));
    ledger = module.get(AuditLedgerService);
  });

  afterAll(async () => {
    vi.unstubAllEnvs();
    await cleanDatabase(prisma);
    await app.close();
  });

  beforeEach(async () => {
    await cleanDatabase(prisma);
    world = await questWorld(app, prisma, module);
  });

  afterEach(() => {
    vi.restoreAllMocks();
    vi.stubEnv("WORLD_RESTORE_ENABLED", "true");
  });

  const save = async (
    method: "post" | "patch" | "put" | "delete",
    path: string,
    body?: object,
  ) => {
    const res = await world.call(method, path, body);
    if (res.status >= 300) {
      throw new Error(`${path}: ${res.status} ${res.text}`);
    }
    return res;
  };

  /** The newest entry, or the one that opens its operation. */
  const latest = async () => {
    const entry = await prisma.ledgerEntry.findFirstOrThrow({
      where: { projectId: world.projectId },
      orderBy: { sequence: "desc" },
    });
    return entry.operationId ?? entry.id;
  };

  /** Makes a change and returns its history entry. */
  const change = async (...args: Parameters<typeof save>) => {
    await save(...args);
    return latest();
  };

  async function settled(restoreId: string): Promise<WorldRestore> {
    return vi.waitFor(
      async () => {
        const { body } = await world
          .call("get", `/restores/${restoreId}`)
          .expect(200);
        if (["planning", "applying"].includes(body.status)) {
          throw new Error(body.status);
        }
        return body as WorldRestore;
      },
      { timeout: 20_000, interval: 50 },
    );
  }

  /** A preview of the moment just before an entry. */
  async function previewBefore(beforeEntryId: string) {
    const { body } = await save("post", "/restores", { beforeEntryId });
    const restore = await settled(body.id);
    expect(restore.message).toBeNull();
    expect(restore.status).toBe("ready");
    return restore;
  }

  const confirm = async (restore: WorldRestore) => {
    await save("post", `/restores/${restore.id}/apply`, {
      seen: restore.preview!.seen,
    });
    return settled(restore.id);
  };

  async function restoreBefore(entryId: string) {
    const done = await confirm(await previewBefore(entryId));
    expect(done).toMatchObject({ status: "done", message: null });
    return done;
  }

  const recordsOf = async (restoreId: string, query = "") =>
    (await world.call("get", `/restores/${restoreId}/records${query}`)).body
      .records as RestoreRecord[];

  const history = async (query = "", as = world.owner) =>
    (await world.as(as, "get", `/history${query}`).expect(200)).body
      .entries as HistoryEntry[];

  async function storedWorld(): Promise<StoredWorld> {
    const stored: StoredWorld = new Map();
    for (const { name, key } of recordedTables()) {
      const rows = await prisma.$queryRawUnsafe<
        { row: Record<string, unknown> }[]
      >(`SELECT to_jsonb(t) AS row FROM "${name}" t`);
      for (const { row } of rows) stored.set(placeOf(name, key, row), row);
    }
    return stored;
  }

  const publish = () => save("patch", "", { visibility: "PUBLIC" });
  const wiki = (path: string) =>
    request(app.getHttpServer()).get(`/v1/worlds/${world.slug}${path}`);

  /** The article of most tests: an open sentence and a secret section. */
  const createTides = (body = OLDER) =>
    save("post", "/lore", {
      title: "Tides",
      content: text(OPEN, marker("king")),
      sections: [{ id: id("king"), field: "content", body }],
    });
  const reword = (body: string) =>
    change("patch", "/lore/tides", {
      sections: [{ id: id("king"), field: "content", body }],
    });
  const shareSection = () =>
    save("patch", `/knowledge/section/${id("king")}`, {
      set: [{ audience: "ALL_PLAYERS" }],
    });
  const contentFor = async (reader: Member) =>
    (await world.as(reader, "get", "/lore/tides").expect(200)).body
      .content as string;

  describe("who may, and when", () => {
    it("answers 404 while restoring is off", async () => {
      vi.stubEnv("WORLD_RESTORE_ENABLED", "false");

      await world.call("get", "/restore/reach").expect(404);
      await world
        .call("post", "/restores", { beforeEntryId: await latest() })
        .expect(404);
    });

    it("refuses everyone but the owner and admins", async () => {
      const player = await world.join("PLAYER", "Vela");
      const author = await world.join("AUTHOR", "Orrin");
      await world.as(author, "get", "/restore/reach").expect(200);
      await prisma.worldMember.update({
        where: { id: author.memberId },
        data: { isAdmin: false },
      });
      const body = { beforeEntryId: await latest() };

      for (const person of [player, author]) {
        await world.as(person, "get", "/restore/reach").expect(403);
        await world.as(person, "post", "/restores", body).expect(403);
      }
    });

    it("refuses an API key", async () => {
      const { key } = await module
        .get(ApiKeysService)
        .create(world.projectId, world.owner.userId, {
          name: "test",
          permissions: "READ_WRITE",
        });

      await request(app.getHttpServer())
        .post(`/v1/projects/${world.slug}/restores`)
        .set("Authorization", `Bearer ${key}`)
        .send({ beforeEntryId: await latest() })
        .expect(401);
    });

    it("offers it in the history to admins only", async () => {
      const author = await world.join("AUTHOR", "Orrin");
      await prisma.worldMember.update({
        where: { id: author.memberId },
        data: { isAdmin: false },
      });
      await world.entity("CHARACTER", "Mira");
      const offered = async (as = world.owner) =>
        (await history("", as)).map((entry) => entry.canRestoreBefore);

      // Nothing can be restored to before the world was made.
      expect(await offered()).toEqual([true, false]);
      expect(await offered(author)).toEqual([false, false]);
      vi.stubEnv("WORLD_RESTORE_ENABLED", "false");
      expect(await offered()).toEqual([false, false]);
    });

    it("says how far back the world can go, and refuses an earlier time", async () => {
      await world.entity("CHARACTER", "Mira");
      const { body } = await world.call("get", "/restore/reach").expect(200);
      expect(body).toEqual({
        since: expect.any(String),
        openRestoreId: null,
      });

      const res = await world
        .call("post", "/restores", { at: "2020-01-01T00:00:00Z" })
        .expect(400);
      expect(res.body.message).toBe(
        `This world can be restored to ${body.since} at the earliest.`,
      );
    });

    it("refuses a time after which nothing was changed", async () => {
      await world.entity("CHARACTER", "Mira");

      const res = await world
        .call("post", "/restores", { at: "2099-01-01T00:00:00Z" })
        .expect(400);
      expect(res.body.message).toBe("Nothing was changed since then.");
    });

    it("has one open preview for a world, which can be canceled", async () => {
      await world.entity("CHARACTER", "Mira");
      const beforeEntryId = await latest();
      const open = await previewBefore(beforeEntryId);
      const { body: reach } = await world.call("get", "/restore/reach");
      expect(reach.openRestoreId).toBe(open.id);

      await world.call("post", "/restores", { beforeEntryId }).expect(409);
      await world.call("delete", `/restores/${open.id}`).expect(204);

      expect(await prisma.worldRestoreRecord.count()).toBe(0);
      await previewBefore(beforeEntryId);
    });

    it("ends a preview that nobody confirmed for a day", async () => {
      await world.entity("CHARACTER", "Mira");
      const { id: restoreId } = await previewBefore(await latest());
      await prisma.worldRestore.update({
        where: { id: restoreId },
        data: { expiresAt: new Date(Date.now() - 1000) },
      });

      expect(await module.get(WorldRestoreService).sweep()).toBe(1);

      expect(await prisma.worldRestore.count()).toBe(0);
    });

    it("refuses the eleventh preview of a day", async () => {
      await world.entity("CHARACTER", "Mira");
      await prisma.worldRestore.createMany({
        data: Array.from({ length: 10 }, () => ({
          projectId: world.projectId,
          status: "CANCELED" as const,
          at: new Date(),
          afterSequence: 0n,
          expiresAt: new Date(),
        })),
      });

      await world
        .call("post", "/restores", { beforeEntryId: await latest() })
        .expect(429);
    });
  });

  describe("the preview", () => {
    describe("when an operator has deleted a picture", () => {
      const images = () => prisma.entityImage.count();
      let imageId: string;

      beforeEach(async () => {
        await world.entity("CHARACTER", "Mira");
        imageId = await world.picture();
        await save("post", "/entities/mira/images", { imageId });
      });

      it("counts the character that comes back without it", async () => {
        const from = await change("delete", "/entities/mira");
        await prisma.image.delete({ where: { id: imageId } });

        const preview = await previewBefore(from);
        expect(preview.preview!.flagged.lostPictures).toBe(1);
        await confirm(preview);

        expect(await prisma.entity.findMany()).toMatchObject([
          { name: "Mira" },
        ]);
        expect(await images()).toBe(0);
      });

      it("counts and lists a character that would get only the picture back", async () => {
        const from = await change("delete", `/entities/mira/images/${imageId}`);
        await prisma.image.delete({ where: { id: imageId } });

        const { id, preview } = await previewBefore(from);

        expect(preview).toMatchObject({
          counts: [],
          flagged: { unshared: 0, readable: 0, lostPictures: 1 },
        });
        expect(await recordsOf(id, "?flag=lostPictures")).toMatchObject([
          {
            heading: "same",
            record: { kind: "character", name: "Mira" },
            flags: ["lostPictures"],
            changes: [],
          },
        ]);
      });

      it("names the character it was taken from by hand until the character is saved again", async () => {
        const from = await change("patch", "/entities/mira", {
          summary: "A diver.",
        });
        await prisma.entityImage.deleteMany({ where: { imageId } });
        await prisma.image.delete({ where: { id: imageId } });

        const refused = await previewBefore(from);
        expect(refused.preview!.unexplained).toMatchObject([{ name: "Mira" }]);
        await world
          .call("post", `/restores/${refused.id}/apply`, {
            seen: refused.preview!.seen,
          })
          .expect(409);
        await save("delete", `/restores/${refused.id}`);
        await save("patch", "/entities/mira", { summary: "A pearl diver." });
        await restoreBefore(from);

        expect(await prisma.entity.findFirstOrThrow()).toMatchObject({
          name: "Mira",
          summary: null,
        });
        expect(await images()).toBe(0);
      });
    });

    it("lists what comes back, goes away and changes", async () => {
      await world.entity("CHARACTER", "Mira");
      await world.entity("LOCATION", "Harbor", {
        names: [{ name: "The Old Port" }],
      });
      const from = await change("patch", "/entities/mira", { name: "Mirabel" });
      await save("delete", "/entities/harbor");
      await world.entity("CHARACTER", "Kael");

      const { id: restoreId, preview } = await previewBefore(from);

      expect(preview).toMatchObject({
        flagged: { unshared: 0, readable: 0, lostPictures: 0 },
        readers: null,
        becomesPrivate: false,
        unexplained: [],
        people: [{ person: { id: world.owner.userId }, records: 3 }],
      });
      expect(
        [...preview!.counts].sort((a, b) => a.heading.localeCompare(b.heading)),
      ).toEqual([
        { heading: "away", kind: "character", count: 1 },
        { heading: "back", kind: "location", count: 1 },
        { heading: "changed", kind: "character", count: 1 },
      ]);
      expect(await recordsOf(restoreId, "?heading=back")).toMatchObject([
        {
          record: { kind: "location", name: "Harbor" },
          parts: "1 other name",
          changes: [],
        },
      ]);
      const [changed] = await recordsOf(restoreId, "?heading=changed");
      expect(changed).toMatchObject({
        record: { name: "Mira" },
        changes: [{ field: "name", before: "Mirabel", after: "Mira" }],
      });
      expect(await recordsOf(restoreId, "?q=KAE")).toMatchObject([
        { heading: "away", record: { name: "Kael" } },
      ]);
    });

    it("lists trees that change, go away and come back", async () => {
      const { body: type } = await save("post", "/entity-types", {
        name: "Skill",
      });
      const item = { itemTypeId: type.id };
      const spark = await world.entity("ITEM", "Spark", { item });
      const arrange = (side: number, tree: string | null = "skill") =>
        change("put", "/relationships/tree/places", {
          type: tree,
          link: null,
          moved: [{ entityId: spark.id, forward: 0, side }],
          others: [],
        });
      const first = await arrange(0);
      await save("post", "/relationships/tree/levels", {
        type: "skill",
        link: null,
        level: 5,
        forward: 100,
        others: [],
      });
      await arrange(0, null);
      const moved = await arrange(40);
      const deleted = await change(
        "delete",
        "/entity-types/skill?entities=delete",
      );
      const treesOf = async (entryId: string) => {
        const preview = await previewBefore(entryId);
        const records = await recordsOf(preview.id);
        await save("delete", `/restores/${preview.id}`);
        return records
          .filter(({ record }) => record.kind === "tree")
          .map(({ heading, record, parts }) => [heading, record.name, parts]);
      };

      expect(await treesOf(deleted)).toEqual([
        ["back", "Skill", "1 card in a tree and 1 level line"],
        ["changed", null, null],
      ]);
      await restoreBefore(deleted);
      expect(await treesOf(moved)).toEqual([["changed", "Skill", null]]);
      expect(await treesOf(first)).toEqual([
        ["away", "Skill", "1 card in a tree and 1 level line"],
        ["away", null, "1 card in a tree"],
      ]);
    });

    it("names the player of a character that goes away", async () => {
      const vela = await world.join("PLAYER", "Vela");
      const kael = await world.entity("CHARACTER", "Kael");
      const made = await latest();
      await save("put", `/members/${vela.memberId}/characters`, {
        entityIds: [kael.id],
      });

      const { preview } = await previewBefore(made);

      expect(preview!.losesPlayer).toEqual([
        { character: "Kael", players: ["Vela"] },
      ]);
    });

    it("changes nothing in the world", async () => {
      await world.entity("CHARACTER", "Mira");
      const made = await latest();
      const before = await storedWorld();

      await previewBefore(made);

      expect(differences(before, await storedWorld())).toEqual([]);
      await save("patch", "/entities/mira", { summary: "Dives." });
    });
  });

  describe("what the history doesn't hold", () => {
    it("can't go behind a change that an earlier release recorded", async () => {
      allowIncompleteEntries();
      await world.entity("CHARACTER", "Mira");
      const old = await latest();
      await prisma.ledgerEntry.update({
        where: { id: old },
        data: { rowsVersion: null },
      });
      await world.entity("CHARACTER", "Kael");
      const made = await latest();

      expect((await history()).map((entry) => entry.canRestoreBefore)).toEqual([
        true,
        false,
        false,
      ]);
      await world.call("post", "/restores", { beforeEntryId: old }).expect(400);
      await restoreBefore(made);

      expect((await prisma.entity.findMany()).map(({ name }) => name)).toEqual([
        "Mira",
      ]);
    });

    it("leaves notes, dismissed names and the world's settings as they are", async () => {
      const mira = await world.entity("CHARACTER", "Mira");
      await save("post", "/lore", { title: "Tides", content: "Mira dives." });
      const from = await latest();
      await save("put", "/references/unlinked/dismissals", {
        targets: [{ model: "Entity", id: mira.id }],
        name: "Mira",
        dismissed: true,
      });
      await save("patch", "", { theme: "fantasy" });

      await restoreBefore(from);

      expect(await prisma.unlinkedNameDismissal.count()).toBe(1);
      expect(
        await prisma.project.findUniqueOrThrow({
          where: { id: world.projectId },
        }),
      ).toMatchObject({ theme: "fantasy" });
    });
  });

  describe("a text that was being written at the moment", () => {
    /** One automatic save; `at` is when its sitting says that it was. */
    const autosave = (articleId: string, content: string) =>
      ledger.transact(
        { type: "user", id: world.owner.userId },
        async (tx, writer) => {
          const before = await writer.capture(
            world.projectId,
            "LoreArticle",
            articleId,
            "update",
          );
          await tx.loreArticle.update({
            where: { id: articleId },
            data: { content },
          });
          await writer.record({
            projectId: world.projectId,
            operation: "UPDATE",
            model: "LoreArticle",
            targetId: articleId,
            before,
            sitting: { contributorUserIds: [world.owner.userId] },
          });
        },
      );

    it("comes back as it was after or before that time, as the author chooses", async () => {
      const { body: article } = await save("post", "/lore", {
        title: "Tides",
        content: "First.",
      });
      await autosave(article.id, "First. Second.");
      // The moment is between the first and the last save of the sitting.
      const at = new Date();
      await new Promise((resolve) => setTimeout(resolve, 20));
      await autosave(article.id, "First. Second. Third.");
      await save("patch", "/lore/tides", { content: "All new." });
      const { body } = await save("post", "/restores", {
        at: at.toISOString(),
      });
      const after = await settled(body.id);
      const [sitting] = after.preview!.sittings;
      expect(sitting).toMatchObject({
        record: { name: "Tides" },
        choice: "after",
      });
      const planned = async () =>
        (await recordsOf(body.id))[0]!.changes[0] as { after?: string };
      expect((await planned()).after).toBe("First. Second. Third.");

      await save("patch", `/restores/${body.id}`, {
        sittings: { [sitting!.id]: "before" },
      });
      const before = await settled(body.id);
      expect(before.preview!.sittings[0]!.choice).toBe("before");
      expect((await planned()).after).toBe("First.");
      await confirm(before);

      const stored = await prisma.loreArticle.findUniqueOrThrow({
        where: { id: article.id },
      });
      expect(stored.content).toBe("First.");
    });
  });

  describe("the restore", () => {
    it("is one item of the history, with its records inside, and can be undone", async () => {
      await world.entity("CHARACTER", "Mira");
      const from = await change("patch", "/entities/mira", { name: "Mirabel" });
      await world.entity("CHARACTER", "Kael");
      const before = await storedWorld();
      const listed = (await history()).length;

      const restore = await restoreBefore(from);

      const entries = await history();
      expect(entries).toHaveLength(listed + 1);
      expect(entries[0]).toMatchObject({
        summary: "Restored the world to an earlier moment",
        restore: { id: restore.id, at: restore.at, opens: true, undoes: null },
        canRestoreBefore: true,
        reversible: false,
        person: { id: world.owner.userId },
      });
      const parts = await history(`?restore=${restore.id}`);
      expect(parts.map((part) => [part.operation, part.record.name])).toEqual(
        expect.arrayContaining([
          ["DELETE", "Kael"],
          ["UPDATE", "Mira"],
        ]),
      );
      expect(parts).toHaveLength(2);
      // One record of it can't be taken back alone.
      await world.call("post", `/history/${parts[0]!.id}/undo`).expect(400);

      const undo = await restoreBefore(entries[0]!.id);

      expect(differences(before, await storedWorld())).toEqual([]);
      const [undoing] = await history();
      const again = await previewBefore(undoing!.id);
      expect([restore.undoes, undo.undoes, again.undoes]).toEqual([
        null,
        restore.at,
        null,
      ]);
      expect(undoing!.restore).toEqual({
        id: undo.id,
        at: undo.at,
        opens: true,
        undoes: restore.at,
      });

      const redone = await confirm(again);
      expect(redone.status).toBe("done");
      const undoneAgain = await previewBefore((await history())[0]!.id);
      expect(undoneAgain.undoes).toBe(redone.at);
    });

    it("asks again when the world was changed after the preview", async () => {
      await world.entity("CHARACTER", "Mira");
      const first = await previewBefore(await latest());
      await world.entity("CHARACTER", "Kael");
      const before = await storedWorld();

      const again = await confirm(first);

      expect(again.status).toBe("ready");
      expect(again.message).toMatch(
        /^The world was changed after this preview/,
      );
      expect(differences(before, await storedWorld())).toEqual([]);
      expect(again.preview!.counts).toEqual([
        { heading: "away", kind: "character", count: 2 },
      ]);
      // The one that was seen first can't be confirmed any more.
      await world
        .call("post", `/restores/${again.id}/apply`, {
          seen: first.preview!.seen,
        })
        .expect(409);
      // Held, so that the second try can't fail for the same reason.
      const refused = await world
        .call("post", "/entities", { type: "CHARACTER", name: "Orrin" })
        .expect(409);
      expect(refused.body.message).toBe(WORLD_PAUSED_MESSAGE);

      expect((await confirm(again)).status).toBe("done");
      expect(await prisma.entity.count()).toBe(0);
      await world.entity("CHARACTER", "Orrin");
    });

    it("lets authors go on when the held preview is canceled", async () => {
      await world.entity("CHARACTER", "Mira");
      const first = await previewBefore(await latest());
      await world.entity("CHARACTER", "Kael");
      const again = await confirm(first);

      await world.call("delete", `/restores/${again.id}`).expect(204);

      await world.entity("CHARACTER", "Orrin");
    });

    it("refuses a change made while it is written, and keeps one that was under way", async () => {
      const mira = await world.entity("CHARACTER", "Mira");
      const from = await change("patch", "/entities/mira", {
        summary: "Dives.",
      });
      const preview = await previewBefore(from);
      // A save that has written and not committed yet.
      let release!: () => void;
      const released = new Promise<void>((resolve) => (release = resolve));
      let written!: () => void;
      const ready = new Promise<void>((resolve) => (written = resolve));
      const underWay = ledger.transact(
        { type: "user", id: world.owner.userId },
        async (tx, writer) => {
          const before = await writer.capture(
            world.projectId,
            "Entity",
            mira.id,
            "update",
          );
          await tx.entity.update({
            where: { id: mira.id },
            data: { notes: "Saved just in time." },
          });
          await writer.record({
            projectId: world.projectId,
            operation: "UPDATE",
            model: "Entity",
            targetId: mira.id,
            before,
          });
          written();
          await released;
        },
      );
      await ready;

      await save("post", `/restores/${preview.id}/apply`, {
        seen: preview.preview!.seen,
      });
      await vi.waitFor(
        async () => {
          const res = await world.call("patch", "/entities/mira", {
            summary: "Too late.",
          });
          expect(res.status).toBe(409);
        },
        { timeout: 15_000, interval: 50 },
      );
      release();
      await underWay;
      const again = await settled(preview.id);

      // The save counts as a change after the preview.
      expect(again.status).toBe("ready");
      expect(
        await prisma.entity.findUniqueOrThrow({ where: { id: mira.id } }),
      ).toMatchObject({ notes: "Saved just in time.", summary: "Dives." });
    }, 40_000);

    it("leaves the world as it was when it fails, and opens it again", async () => {
      await world.entity("CHARACTER", "Mira");
      const made = await latest();
      await save("post", "/lore", { title: "Tides", content: "[[Mira]]." });
      const preview = await previewBefore(made);
      const before = await storedWorld();
      const restores = module.get(WorldRestoreService);
      const finish = vi
        .spyOn(restores as unknown as { finish: () => Promise<void> }, "finish")
        .mockRejectedValue(new Error("The database went away"));

      const failed = await confirm(preview);

      expect(finish).toHaveBeenCalledTimes(2);
      expect(failed.status).toBe("failed");
      expect(failed.message).toMatch(/Nothing in the world was changed\.$/);
      expect(differences(before, await storedWorld())).toEqual([]);
      await world.entity("CHARACTER", "Kael");
    }, 40_000);

    it("refuses to change too much at once, except to undo a restore", async () => {
      for (const name of ["Mira", "Kael", "Ilse"]) {
        await world.entity("CHARACTER", name);
      }
      for (const targetEntitySlug of ["kael", "ilse"]) {
        await save("post", "/relationships", {
          sourceEntitySlug: "mira",
          targetEntitySlug,
          label: "sister",
          targetLabel: "sister",
        });
      }
      const complete = await storedWorld();
      // One change, and three records to bring back.
      const from = await change("delete", "/entities/mira");
      const afterwards = await storedWorld();
      const { records } = RESTORE_LIMITS;
      try {
        RESTORE_LIMITS.records = 2;
        const { body } = await save("post", "/restores", {
          beforeEntryId: from,
        });
        expect(await settled(body.id)).toMatchObject({
          status: "failed",
          message:
            "Too much was changed since then to restore it at once. Choose a later moment.",
        });

        RESTORE_LIMITS.records = 3;
        await restoreBefore(from);
        expect(differences(complete, await storedWorld())).toEqual([]);

        RESTORE_LIMITS.records = 1;
        await restoreBefore(await latest());
        expect(differences(afterwards, await storedWorld())).toEqual([]);
      } finally {
        RESTORE_LIMITS.records = records;
      }
    }, 40_000);

    it("isn't made twice when its job runs again", async () => {
      await world.entity("CHARACTER", "Mira");
      const { id: restoreId } = await restoreBefore(await latest());
      const entries = await prisma.ledgerEntry.count();

      await module.get(WorldRestoreService).runApply(restoreId);

      expect(await prisma.ledgerEntry.count()).toBe(entries);
    });

    it("isn't held up by a change in another world", async () => {
      const other = await prisma.project.create({
        data: { name: "Other", slug: "other", ownerId: world.owner.userId },
      });
      const held = await heldTransaction(prisma, (tx) =>
        tx.entity.create({
          data: {
            projectId: other.id,
            type: "CHARACTER",
            name: "Ilse",
            slug: "ilse",
          },
        }),
      );
      await world.entity("CHARACTER", "Mira");

      await restoreBefore(await latest());

      await held.commit();
    });
  });

  describe("secrets", () => {
    it("shares a section that gets its earlier words back with nobody", async () => {
      const vela = await world.join("PLAYER", "Vela");
      await createTides();
      await shareSection();
      const from = await reword(NEWER);
      expect(await contentFor(vela)).toBe(text(OPEN, NEWER));

      const preview = await previewBefore(from);
      expect(await recordsOf(preview.id, "?flag=unshared")).toMatchObject([
        { record: { name: "Tides" } },
      ]);
      await confirm(preview);

      expect(await contentFor(vela)).toBe(OPEN);
      expect(await prisma.knowledgeGrant.count()).toBe(0);
    });

    it("keeps what was made secret since a secret", async () => {
      await publish();
      await world.entity("CHARACTER", "Mira", { summary: "A spy." });
      const from = await change("patch", "/entities/mira", { secret: true });
      await save("patch", "/entities/mira", { summary: "Gone." });
      await wiki("/entities/mira").expect(404);

      await restoreBefore(from);

      const mira = await prisma.entity.findFirstOrThrow();
      expect(mira).toMatchObject({ summary: "A spy.", secret: true });
      await wiki("/entities/mira").expect(404);
    });

    it("says which pages return to the public wiki", async () => {
      await publish();
      await save("post", "/lore", { title: "Tides", content: "Open." });
      await save("post", "/lore", {
        title: "Plans",
        content: "Hidden.",
        secret: true,
      });
      const from = await change("delete", "/lore/tides");
      await save("delete", "/lore/plans");

      const preview = await previewBefore(from);

      expect(preview.preview).toMatchObject({
        readers: "public",
        flagged: { readable: 1, unshared: 1 },
      });
      expect(await recordsOf(preview.id, "?flag=readable")).toMatchObject([
        { heading: "back", record: { name: "Tides" } },
      ]);
      await confirm(preview);
      await wiki("/lore/tides").expect(200);
      await wiki("/lore/plans").expect(404);
    });

    it("asks about words that are in a secret section now, and can leave the text", async () => {
      await publish();
      await save("post", "/lore", { title: "Tides", content: OLDER });
      const from = await change("patch", "/lore/tides", {
        content: text(OPEN, marker("king")),
        sections: [{ id: id("king"), field: "content", body: OLDER }],
      });

      const preview = await previewBefore(from);
      const [exposure] = preview.preview!.exposures;
      expect(exposure).toMatchObject({
        record: { name: "Tides" },
        passages: [OLDER],
        choice: null,
      });
      await world
        .call("post", `/restores/${preview.id}/apply`, {
          seen: preview.preview!.seen,
        })
        .expect(400);
      const { body: chosen } = await save("patch", `/restores/${preview.id}`, {
        texts: { [exposure!.key]: "keep" },
      });
      // The list follows the choice: the text doesn't change any more.
      expect(chosen.status).toBe("planning");
      const planned = await settled(chosen.id);
      expect(planned.preview!.counts).not.toEqual(preview.preview!.counts);
      await confirm(planned);

      const { body } = await wiki("/lore/tides").expect(200);
      expect(JSON.stringify(body)).not.toContain(OLDER);
      expect(
        await prisma.textSection.findUniqueOrThrow({
          where: { id: id("king") },
        }),
      ).toMatchObject({ body: OLDER });
    });

    it("shows those words when the author says so", async () => {
      await publish();
      await save("post", "/lore", { title: "Tides", content: OLDER });
      const from = await change("patch", "/lore/tides", {
        content: text(OPEN, marker("king")),
        sections: [{ id: id("king"), field: "content", body: OLDER }],
      });
      const preview = await previewBefore(from);
      const { body: chosen } = await save("patch", `/restores/${preview.id}`, {
        texts: { [preview.preview!.exposures[0]!.key]: "restore" },
      });

      await confirm(chosen);

      const { body } = await wiki("/lore/tides").expect(200);
      expect(body.content).toBe(OLDER);
    });

    it("asks again before something that a link to a later event hid can be read", async () => {
      await publish();
      await save("put", "/timeline-config", {
        publicUntil: { date: "1200-01-01" },
      });
      await save("post", "/lore", { title: "Tides", content: "Open." });
      const event = await save("post", "/timeline", {
        name: "Fall",
        date: "1300-01-01",
      });
      const from = await change("patch", "/lore/tides", {
        timelineEventId: event.body.id,
      });
      await wiki("/lore/tides").expect(404);

      const asked = await confirm(await previewBefore(from));

      expect(asked).toMatchObject({
        status: "ready",
        preview: { alsoReadable: ["Tides"] },
      });
      await wiki("/lore/tides").expect(404);
      expect((await confirm(asked)).status).toBe("done");
      await wiki("/lore/tides").expect(200);
    });

    it("leaves pins of a layer that is secret now on it", async () => {
      await publish();
      await save("post", "/maps", {
        name: "Coast",
        imageId: await world.picture(),
      });
      await world.entity("LOCATION", "Cove");
      await save("put", "/maps/coast/pins/cove", { x: 0.5, y: 0.5 });
      const from = await change("post", "/maps/coast/layers", {
        name: "Smugglers",
        secret: true,
      });
      const { id: layerId } = await prisma.mapLayer.findFirstOrThrow({
        where: { name: "Smugglers" },
      });
      await save("put", "/maps/coast/pins/cove", { x: 0.2, y: 0.2, layerId });

      await restoreBefore(from);

      expect(await prisma.mapPlacement.findFirstOrThrow()).toMatchObject({
        x: 0.5,
        layerId,
      });
      const { body } = await wiki("/maps/coast").expect(200);
      expect(body.pins).toEqual([]);
    });

    it("shares a returning character with nobody, and gives it back what it knew but no player", async () => {
      const vela = await world.join("PLAYER", "Vela");
      const kael = await world.entity("CHARACTER", "Kael", { secret: true });
      const { body: plans } = await save("post", "/lore", {
        title: "Plans",
        content: "Hidden.",
        secret: true,
      });
      await save("patch", `/knowledge/lore/${plans.id}`, {
        set: [{ audience: "CHARACTER", character: { id: kael.id } }],
      });
      await save("patch", `/knowledge/entity/${kael.id}`, {
        set: [{ audience: "MEMBER", member: { id: vela.memberId } }],
      });
      await save("put", `/members/${vela.memberId}/characters`, {
        entityIds: [kael.id],
      });
      const from = await change("delete", "/entities/kael");

      await restoreBefore(from);

      const grants = await prisma.knowledgeGrant.findMany();
      expect(grants).toMatchObject([
        { loreArticleId: plans.id, characterId: kael.id },
      ]);
      expect(await prisma.characterAssignment.count()).toBe(0);
      await world.as(vela, "get", "/entities/kael").expect(404);
      await world.as(vela, "get", "/lore/plans").expect(404);
    });

    it("makes the world private when its story cutoff can mean another day in the earlier calendar", async () => {
      await publish();
      const from = await change("put", "/timeline-config", {
        timelineMode: "custom",
      });
      await save("put", "/timeline-config", { publicUntil: { dateValue: 5 } });

      const preview = await previewBefore(from);
      expect(preview.preview!.becomesPrivate).toBe(true);
      await wiki("").expect(200);
      await confirm(preview);

      await wiki("").expect(404);
    });

    it("tells players nothing of a restore", async () => {
      const vela = await world.join("PLAYER", "Vela");
      await world.entity("CHARACTER", "Mira");
      const { id: restoreId } = await restoreBefore(await latest());

      expect(await history(`?restore=${restoreId}`, vela)).toEqual([]);
      await world.as(vela, "get", `/restores/${restoreId}`).expect(403);
    });
  });
});
