import { readdir, rm } from "node:fs/promises";
import { request as httpRequest } from "node:http";
import type { AddressInfo } from "node:net";
import { setTimeout as sleep } from "node:timers/promises";
import { getQueueToken } from "@nestjs/bullmq";
import { ForbiddenException, INestApplication } from "@nestjs/common";
import type { TestingModule } from "@nestjs/testing";
import type {
  HistoryListResponse,
  ImportState,
  WorldImport,
} from "@loreum/types";
import type { Queue } from "bullmq";
import { strToU8, zipSync } from "fflate";
import sharp from "sharp";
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
import { AuditLedgerService } from "../audit/audit-ledger.service";
import { WORLD_PAUSED_MESSAGE } from "../audit/world-pause";
import {
  EntitlementsService,
  PLAN_LIMITS,
} from "../billing/entitlements.service";
import { PlanLimitsService } from "../billing/plan-limits.service";
import { Clock } from "../common/clock";
import { ChangedMeanwhile } from "../common/database-conflicts";
import { LoreService } from "../lore/lore.service";
import { PrismaService } from "../prisma/prisma.service";
import { cleanDatabase, createTestApp } from "../test/helpers";
import { InMemoryImageStorage } from "../test/in-memory-image-storage";
import { latestChange, restoresOf, setPause } from "../test/restores";
import { worldMembersFixture, type Session } from "../test/world-members";
import { ImportStopped } from "./import-run";
import { ImportsService } from "./imports.service";
import { PART_SIZE } from "./plan/import-plan";
import { UPLOAD_FOLDER } from "./upload-folder";

/** Uploads of other test runs on this machine go to the same folder otherwise. */
vi.mock("./upload-folder", async (importOriginal) => {
  const { mkdtempSync } = await import("node:fs");
  const { tmpdir } = await import("node:os");
  return {
    ...(await importOriginal<typeof import("./upload-folder")>()),
    UPLOAD_FOLDER: mkdtempSync(`${tmpdir()}/loreum-imports-`),
  };
});

type Files = Record<string, string | Uint8Array>;

const vault = (files: Files) =>
  zipSync(
    Object.fromEntries(
      Object.entries(files).map(([path, contents]) => [
        path,
        typeof contents === "string" ? strToU8(contents) : contents,
      ]),
    ),
  );

describe("Imports (integration)", () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let module: TestingModule;
  let people: ReturnType<typeof worldMembersFixture>;
  const storage = new InMemoryImageStorage();
  let owner: Session;
  let projectId: string;
  let png: Uint8Array;

  beforeAll(async () => {
    vi.stubEnv("COLLABORATION_ENABLED", "true");
    vi.stubEnv("SECRET_SECTIONS_ENABLED", "true");
    ({ app, prisma, module } = await createTestApp({ imageStorage: storage }));
    people = worldMembersFixture(app, prisma, module);
    png = new Uint8Array(
      await sharp({
        create: { width: 8, height: 8, channels: 3, background: "#336699" },
      })
        .png()
        .toBuffer(),
    );
  });

  afterAll(async () => {
    await cleanDatabase(prisma);
    await app.close();
    await rm(UPLOAD_FOLDER, { recursive: true, force: true });
    vi.unstubAllEnvs();
  });

  // A job that a test leaves behind would work in the next one's world.
  afterEach(() => jobsEnd());

  beforeEach(async () => {
    vi.restoreAllMocks();
    await cleanDatabase(prisma);
    storage.objects.clear();
    owner = await people.signIn("Odalys");
    ({ id: projectId } = await prisma.project.create({
      data: { name: "Saltmere", slug: "saltmere", ownerId: owner.userId },
    }));
  });

  function upload(files: Files, fields: Record<string, string>, by = owner) {
    let request = people.as(by, "post", "/v1/me/imports");
    for (const [name, value] of Object.entries(fields)) {
      request = request.field(name, value);
    }
    for (const [name, contents] of Object.entries(files)) {
      request = request.attach("files", Buffer.from(contents), name);
    }
    return request;
  }

  /**
   * Resolves once the queues have no job left, of one import or of any. Only
   * the time limit of the test ends the wait, however slow the machine is.
   */
  async function jobsEnd(importId?: string): Promise<void> {
    for (;;) {
      const jobs = await Promise.all(
        ["imports", "import-saves"].map((name) =>
          module
            .get<Queue>(getQueueToken(name))
            .getJobs(["waiting", "active", "delayed", "prioritized"]),
        ),
      );
      const left = jobs
        .flat()
        // One that ended since it was listed is undefined.
        .filter((job) => job && (!importId || job.data.importId === importId));
      if (!left.length) return;
      await sleep(50);
    }
  }

  /** The import once no job works on it. */
  async function settled(id: string, by = owner): Promise<WorldImport> {
    const busy: ImportState[] = ["READING", "SAVING", "UNDOING"];
    for (;;) {
      await jobsEnd(id);
      const { body } = await people
        .as(by, "get", `/v1/me/imports/${id}`)
        .expect(200);
      if (!busy.includes(body.state)) return body;
      // A job that failed for good is given up just after it ends.
      await sleep(50);
    }
  }

  async function start(files: Files, fields = { projectSlug: "saltmere" }) {
    const { body } = await upload(files, fields).expect(201);
    return settled(body.id);
  }

  async function save(id: string): Promise<WorldImport> {
    await people.as(owner, "post", `/v1/me/imports/${id}/save`).expect(202);
    return settled(id);
  }

  const choose = (id: string, choices: object) =>
    people.as(owner, "put", `/v1/me/imports/${id}/choices`).send(choices);

  const entity = (slug: string) =>
    people
      .as(owner, "get", `/v1/projects/saltmere/entities/${slug}`)
      .expect(200)
      .then(({ body }) => body);

  /** The end of a pause that lasts until the test ends it. */
  const NEVER = new Date("2999-01-01");

  const undo = (historyEntryId: string) =>
    people.as(
      owner,
      "post",
      `/v1/projects/saltmere/history/${historyEntryId}/undo`,
    );

  it("saves a vault as entities, articles, tags, links, pictures, and secrets, and one undo takes it back", async () => {
    const read = await start({
      "vault.zip": vault({
        "Characters/Mara Voss.md": [
          "---",
          "aliases: [The Gull]",
          "tags: [pilot]",
          "species: Human",
          "ship: '[[Tern]]'",
          "---",
          "Flies from [[Saltmere Dock|the dock]].",
          "",
          "![[mara.png|At sea]]",
          "",
          "%% She is a spy. %%",
        ].join("\n"),
        "Places/Saltmere Dock.md": "---\nsecret: true\n---\nWet.",
        "Lore/Sea law.md": "Old rules, kept by [[The Gull]].",
        "Ships/Tern.md": "Fast.",
        "mara.png": png,
      }),
    });
    expect(read).toMatchObject({
      state: "READY",
      source: "MARKDOWN",
      world: { slug: "saltmere" },
      review: {
        newTypes: ["Vehicle"],
        skipped: 0,
        warnings: [],
        pictures: { count: 1, fit: true },
      },
    });
    expect(await prisma.entity.count({ where: { projectId } })).toBe(0);

    const done = await save(read.id);
    expect(done).toMatchObject({
      error: null,
      state: "DONE",
      result: { created: 4, updated: 0, pictures: 1, warnings: [] },
    });
    expect(done.result!.parts).toHaveLength(1);

    const mara = await entity("mara-voss");
    expect(mara).toMatchObject({
      type: "CHARACTER",
      secret: false,
      names: [expect.objectContaining({ name: "The Gull" })],
      character: { species: "Human", customFields: { ship: "Tern" } },
    });
    expect(mara.description).toMatch(
      /^Flies from \[\[Saltmere Dock\|the dock\]\]\.\n\n<!-- loreum:section [a-z0-9]{24} -->$/,
    );
    expect(
      await prisma.textSection.findMany({
        select: { body: true, field: true },
      }),
    ).toEqual([{ body: "She is a spy.", field: "description" }]);
    const pictures = await prisma.entityImage.findMany({
      select: {
        caption: true,
        isProfile: true,
        entity: { select: { slug: true } },
      },
    });
    expect(pictures).toEqual([
      { caption: "At sea", isProfile: true, entity: { slug: "mara-voss" } },
    ]);
    expect((await entity("saltmere-dock")).secret).toBe(true);
    expect((await entity("tern")).item.itemType.name).toBe("Vehicle");
    expect(
      await prisma.loreArticle.findMany({ select: { title: true } }),
    ).toEqual([{ title: "Sea law" }]);
    // The files and what was read from them are gone; the picture is an image now.
    expect(
      [...storage.objects.keys()].filter((key) => key.includes("imports/")),
    ).toEqual([]);

    await undo(done.result!.parts[0]!.historyEntryId).expect(200);
    expect(await prisma.entity.count({ where: { projectId } })).toBe(0);
    expect(await prisma.loreArticle.count({ where: { projectId } })).toBe(0);
    expect(await prisma.itemType.count({ where: { projectId } })).toBe(0);
    expect(await prisma.textSection.count({ where: { projectId } })).toBe(0);
  }, 40_000);

  it("saves into a new world, made when the author confirms", async () => {
    const read = await start({ "people.csv": "Name,Age\nMara,34" }, {
      worldName: "The Tern",
    } as never);
    expect(read).toMatchObject({ world: null, newWorldName: "The Tern" });
    expect(await prisma.project.count()).toBe(1);

    const done = await save(read.id);

    expect(done.world).toEqual({ slug: "the-tern", name: "The Tern" });
    const made = await prisma.project.findUniqueOrThrow({
      where: { slug: "the-tern" },
      include: { entities: { include: { character: true } } },
    });
    expect(made.ownerId).toBe(owner.userId);
    expect(made.visibility).toBe("PRIVATE");
    expect(made.entities).toEqual([
      expect.objectContaining({
        name: "Mara",
        character: expect.objectContaining({ age: "34" }),
      }),
    ]);
  }, 40_000);

  describe("updating a record", () => {
    beforeEach(async () => {
      await people
        .as(owner, "post", "/v1/projects/saltmere/entities")
        .send({
          type: "CHARACTER",
          name: "Mara",
          secret: true,
          summary: "A pilot.",
          description: `Tall.\n\n<!-- loreum:section ${"a".repeat(24)} -->`,
          sections: [
            { id: "a".repeat(24), field: "description", body: "A spy." },
          ],
          tags: ["crew"],
          names: [{ name: "The Gull" }],
        })
        .expect(201);
    });

    it("adds to it and keeps what the file doesn't have, its secrets first of all", async () => {
      const read = await start({
        "people.csv":
          'Name,Species,Tags,Aliases,Secret\nmara,Human,"Crew, pilot","the gull, Red",no',
      });
      expect(read.review!.records).toEqual([
        expect.objectContaining({ clash: "world", action: "update" }),
      ]);
      expect((await save(read.id)).result).toMatchObject({
        created: 0,
        updated: 1,
      });

      const mara = await entity("mara");
      expect(mara).toMatchObject({
        name: "Mara",
        secret: true,
        summary: "A pilot.",
        character: { species: "Human" },
      });
      expect(mara.description).toContain("Tall.");
      expect(mara.names.map((n: { name: string }) => n.name)).toEqual([
        "The Gull",
        "Red",
      ]);
      const tags = await prisma.entityTag.findMany({
        where: { entity: { slug: "mara" } },
        select: { tag: { select: { name: true } } },
      });
      expect(tags.map(({ tag }) => tag.name).sort()).toEqual(["crew", "pilot"]);
      expect(
        await prisma.textSection.findMany({ select: { body: true } }),
      ).toEqual([{ body: "A spy." }]);
    }, 40_000);

    it("changes the text and keeps every secret section once", async () => {
      const file = {
        "Characters/Mara.md": "Short.\n\n%% A spy. %%\n\n%% A thief. %%",
      };
      const zip = () => ({ "vault.zip": vault(file) });
      for (let round = 0; round < 2; round += 1) {
        const read = await start(zip());
        expect(read.review!.records[0]!.action).toBe("skip");
        await choose(read.id, {
          records: { n1: { action: "update" } },
        }).expect(200);
        expect((await save(read.id)).state).toBe("DONE");
      }

      expect((await entity("mara")).description).toMatch(/^Short\./);
      const sections = await prisma.textSection.findMany({
        select: { id: true, body: true },
        orderBy: { body: "asc" },
      });
      expect(sections).toEqual([
        // The same section, with whomever it is shared.
        { id: "a".repeat(24), body: "A spy." },
        { id: expect.any(String), body: "A thief." },
      ]);
    }, 60_000);
  });

  it("shows how the author's choices change the review, and reads the columns again", async () => {
    const read = await start({ "list.csv": "Who,What\nMara,Pilot\nTam,Cook" });
    expect(read.tables[0]!.columns.map(({ use }) => use)).toEqual([
      "name",
      "field",
    ]);

    await choose(read.id, {
      tables: {
        t1: { kind: "TYPE:Crew member", columns: { 0: "name", 1: "summary" } },
      },
      records: { t1r3: { action: "skip" } },
    }).expect(200);
    const again = await settled(read.id);

    expect(again.review).toMatchObject({
      counts: [{ kind: "TYPE:Crew member", create: 1, update: 0 }],
      skipped: 1,
      newTypes: ["Crew member"],
    });
    const { body: preview } = await people
      .as(owner, "get", `/v1/me/imports/${read.id}/records/t1r2`)
      .expect(200);
    expect(preview).toMatchObject({ name: "Mara", summary: "Pilot" });
    await choose(read.id, { records: { t1r3: { kind: "PLANET" } } }).expect(
      400,
    );
  }, 40_000);

  it("keeps the type of a row when its sheet's type or columns change", async () => {
    const read = await start({
      "list.csv": "Name,Kept under\nMara,Crew\nThe Tide Guild,Trade",
    });
    const records = { t1r3: { kind: "ARTICLE" } };
    const shown = async (tables: object) => {
      await choose(read.id, { records, tables }).expect(200);
      const { review } = await settled(read.id);
      return review!.records.map(({ name, kind }) => [name, kind]);
    };

    expect(await shown({ t1: { kind: "LOCATION" } })).toEqual([
      ["Mara", "LOCATION"],
      ["The Tide Guild", "ARTICLE"],
    ]);
    expect(
      await shown({ t1: { kind: "LOCATION", columns: { 1: "category" } } }),
    ).toEqual([
      ["Mara", "LOCATION"],
      ["The Tide Guild", "ARTICLE"],
    ]);

    // Only the row that is a lore article gets the category.
    expect((await save(read.id)).state).toBe("DONE");
    expect(
      await prisma.loreArticle.findMany({
        select: { title: true, category: { select: { name: true } } },
      }),
    ).toEqual([{ title: "The Tide Guild", category: { name: "Trade" } }]);
  }, 40_000);

  it("says why files can't be read, and deletes them", async () => {
    const read = await start({ "notes.zip": strToU8("not a zip") });
    expect(read).toMatchObject({ state: "FAILED", review: null });
    expect(read.error).toContain("notes.zip");
    expect([...storage.objects.keys()]).toEqual([]);
  }, 40_000);

  it("leaves out a file that only looks like a picture, and says so", async () => {
    const read = await start({
      "vault.zip": vault({ "Mara.md": "![[a.png]]", "a.png": "<script>" }),
    });
    const { result } = await save(read.id);
    expect(result).toMatchObject({ created: 1, pictures: 0 });
    expect(result!.warnings).toEqual([
      {
        place: { file: "a.png" },
        message: expect.stringContaining("This picture was left out."),
      },
    ]);
  }, 40_000);

  it("saves a large import in parts, and goes on after the last one when a part fails", async () => {
    const rows = Array.from({ length: PART_SIZE + 20 }, (_, n) => `P${n}`);
    const read = await start({ "people.csv": `Name\n${rows.join("\n")}` });
    const ledger = module.get(AuditLedgerService);
    const batch = ledger.batch.bind(ledger);
    let calls = 0;
    vi.spyOn(ledger, "batch").mockImplementation((...given) => {
      calls += 1;
      if (calls === 2) throw new (class extends Error {})("out of order");
      return batch(...(given as Parameters<typeof batch>)) as never;
    });

    const done = await save(read.id);

    expect(done.result).toMatchObject({ created: rows.length });
    expect(done.result!.parts.map(({ records }) => records)).toEqual([
      PART_SIZE,
      20,
    ]);
    expect(await prisma.entity.count({ where: { projectId } })).toBe(
      rows.length,
    );

    const undoStates = async () =>
      (await settled(read.id)).result!.parts.map((part) => part.undo);
    expect(await undoStates()).toEqual(["possible", "possible"]);
    await undo(done.result!.parts[1]!.historyEntryId).expect(200);
    expect(await undoStates()).toEqual(["possible", "done"]);
    await undo(done.result!.parts[0]!.historyEntryId).expect(200);
    expect(await prisma.entity.count({ where: { projectId } })).toBe(0);
  }, 90_000);

  it("offers no undo of a history entry of another world", async () => {
    const read = await start({ "people.csv": "Name\nMira" });
    const done = await save(read.id);
    const elsewhere = await prisma.project.create({
      data: { name: "Elsewhere", slug: "elsewhere", ownerId: owner.userId },
    });
    await prisma.ledgerEntry.update({
      where: { id: done.result!.parts[0]!.historyEntryId },
      data: { projectId: elsewhere.id },
    });

    const { result } = await settled(read.id);

    expect(result!.parts.map((part) => part.undo)).toEqual(["expired"]);
  });

  /** A spreadsheet of people that needs two parts. */
  const twoParts = {
    "people.csv": `Name\n${Array.from({ length: PART_SIZE + 20 }, (_, n) => `P${n}`).join("\n")}`,
  };

  /** Runs `meanwhile` before the ledger's batch with this number, from 1. */
  function beforeBatch(number: number, meanwhile: () => Promise<unknown>) {
    const ledger = module.get(AuditLedgerService);
    const batch = ledger.batch.bind(ledger);
    let calls = 0;
    vi.spyOn(ledger, "batch").mockImplementation(async (...given) => {
      calls += 1;
      if (calls === number) await meanwhile();
      return batch(...(given as Parameters<typeof batch>)) as never;
    });
  }

  const countPeople = () => prisma.entity.count({ where: { projectId } });

  it("saves a part again that was undone while the import was stopped", async () => {
    const read = await start(twoParts);
    beforeBatch(2, () => Promise.reject(new ImportStopped("Not now.")));
    const stopped = await save(read.id);
    expect(stopped).toMatchObject({
      state: "READY",
      error: "Not now.",
      result: { created: PART_SIZE, parts: [{ undo: "possible" }] },
    });

    await undo(stopped.result!.parts[0]!.historyEntryId).expect(200);
    const undone = await settled(read.id);
    expect(undone.review!.records.some(({ saved }) => saved)).toBe(false);
    expect(undone.result).toMatchObject({ created: 0 });
    const done = await save(read.id);

    expect(await countPeople()).toBe(PART_SIZE + 20);
    expect(done.result).toMatchObject({
      created: PART_SIZE + 20,
      parts: [{ undo: "done" }, { undo: "possible" }, { undo: "possible" }],
    });
  }, 90_000);

  it("saves an updated record again whose own change was undone in the history", async () => {
    for (const name of ["Mara", "Tam"]) {
      await people
        .as(owner, "post", "/v1/projects/saltmere/entities")
        .send({ type: "CHARACTER", name, summary: "Before." })
        .expect(201);
    }
    // The part of 100 that is saved updates both; the second part fails.
    const read = await start({
      "people.csv": `Name,Summary\nMara,After.\nTam,After.\n${Array.from({ length: PART_SIZE }, (_, n) => `P${n},x`).join("\n")}`,
    });
    beforeBatch(2, () => Promise.reject(new ImportStopped("Not now.")));
    const stopped = await save(read.id);
    expect(stopped.result).toMatchObject({
      created: PART_SIZE - 2,
      updated: 2,
    });
    const tam = await prisma.entity.findFirstOrThrow({
      where: { projectId, name: "Tam" },
    });
    const change = await prisma.ledgerEntry.findFirstOrThrow({
      where: { targetId: tam.id, operation: "UPDATE" },
    });
    expect(change.operationId).not.toBe(change.id);

    await undo(change.id).expect(200);
    const after = await settled(read.id);

    expect(after.result).toMatchObject({ created: PART_SIZE - 2, updated: 1 });
    const savedOf = (name: string) =>
      after.review!.records.find((record) => record.name === name);
    expect(savedOf("Mara")).toMatchObject({ saved: true });
    expect(savedOf("Tam")).toMatchObject({ saved: false, action: "update" });
    vi.restoreAllMocks();
    expect((await save(read.id)).state).toBe("DONE");
    expect((await entity("tam")).summary).toBe("After.");
  }, 90_000);

  describe("whose world is restored between two of its parts", () => {
    const STOPPED = {
      state: "READY",
      error: "This import stopped because the world was restored.",
      result: { created: 0, updated: 0, parts: [{ undo: "done" }] },
    };
    let restore: () => Promise<unknown>;
    let read: WorldImport;

    beforeEach(async () => {
      vi.stubEnv("WORLD_RESTORE_ENABLED", "true");
      const { restoreBefore } = restoresOf((method, path, body) => {
        const call = people.as(owner, method, `/v1/projects/saltmere${path}`);
        return body ? call.send(body) : call;
      });
      await people
        .as(owner, "post", "/v1/projects/saltmere/entities")
        .send({ type: "CHARACTER", name: "Mara", summary: "Before." })
        .expect(201);
      await people
        .as(owner, "post", "/v1/projects/saltmere/lore")
        .send({ title: "Tides", content: "Text." })
        .expect(201);
      const change = await latestChange(prisma, projectId);
      restore = () => restoreBefore(change);
      // The first part updates Mara.
      read = await start({
        "people.csv": `Name,Summary\nMara,After.\n${Array.from({ length: PART_SIZE }, (_, n) => `P${n},x`).join("\n")}`,
      });
    });

    it("stops, and saves all of it when its author starts it again", async () => {
      beforeBatch(2, restore);

      expect(await save(read.id)).toMatchObject(STOPPED);
      expect(await countPeople()).toBe(1);
      const done = await save(read.id);

      expect(done).toMatchObject({
        state: "DONE",
        error: null,
        result: {
          created: PART_SIZE,
          updated: 1,
          parts: [{ undo: "done" }, { undo: "possible" }, { undo: "possible" }],
        },
      });
      expect(await countPeople()).toBe(1 + PART_SIZE);
      expect((await entity("mara")).summary).toBe("After.");
      await people
        .as(owner, "post", `/v1/me/imports/${read.id}/undo`)
        .expect(202);
      expect((await settled(read.id)).error).toBeNull();
      expect(await countPeople()).toBe(1);
      expect((await entity("mara")).summary).toBe("Before.");
    }, 120_000);

    it("goes on after a restore that was before its author started it again, also when its job fails and runs again", async () => {
      beforeBatch(2, () => Promise.reject(new ImportStopped("Not now.")));
      expect((await save(read.id)).error).toBe("Not now.");
      await restore();
      vi.restoreAllMocks();
      beforeBatch(1, () => Promise.reject(new Error("The server stopped")));

      expect(await save(read.id)).toMatchObject({
        state: "DONE",
        error: null,
        result: { created: PART_SIZE, updated: 1 },
      });
      expect(await countPeople()).toBe(1 + PART_SIZE);
    }, 120_000);

    it("stops also when its job had failed just then and runs again", async () => {
      beforeBatch(2, async () => {
        await restore();
        throw new Error("The server stopped");
      });

      expect(await save(read.id)).toMatchObject(STOPPED);
      expect(await countPeople()).toBe(1);
    }, 120_000);
  });

  describe("undoing an import", () => {
    const undoImport = (id: string, by = owner) =>
      people.as(by, "post", `/v1/me/imports/${id}/undo`);

    /** Runs `meanwhile` before each of the ledger's undos, numbered from 1. */
    function beforeUndos(meanwhile: (number: number) => Promise<unknown>) {
      const ledger = module.get(AuditLedgerService);
      const undoEntry = ledger.undo.bind(ledger);
      let calls = 0;
      vi.spyOn(ledger, "undo").mockImplementation(async (...given) => {
        calls += 1;
        await meanwhile(calls);
        return undoEntry(...given);
      });
    }

    it("takes back every part in a job, the newest first", async () => {
      const read = await start(twoParts);
      await save(read.id);
      const coAuthor = await people.join(owner, "saltmere", "AUTHOR", "Anselm");
      const history = async (by: Session) => {
        const { body } = await people
          .as(by, "get", "/v1/projects/saltmere/history")
          .expect(200);
        return (body as HistoryListResponse).entries.flatMap(
          ({ undoing, import: data }) =>
            data && !data.isUndo ? [{ undoing, ...data }] : [],
        );
      };
      const inHistory: unknown[] = [];
      const atSecond: unknown[] = [];
      let showAnswer!: () => void;
      const isAnswered = new Promise<void>((resolve) => (showAnswer = resolve));
      beforeUndos(async (number) => {
        // The answer shows the import as it is by then.
        if (number === 1) return isAnswered;
        const { body } = await people.as(
          owner,
          "get",
          `/v1/me/imports/${read.id}`,
        );
        atSecond.push(body.state, body.progress, await countPeople());
        inHistory.push(...(await history(owner)), ...(await history(coAuthor)));
      });

      const { status, body } = await undoImport(read.id);
      showAnswer();

      expect(status).toBe(202);
      expect(body).toMatchObject({
        state: "UNDOING",
        progress: { done: 0, total: 2 },
      });
      const undone = await settled(read.id);
      expect(atSecond).toEqual([
        "UNDOING",
        { done: 1, total: 2, secondsLeft: expect.any(Number) },
        PART_SIZE,
      ]);
      const partly = { undoing: true, undone: "partly", canUndo: false };
      expect(inHistory).toEqual([
        expect.objectContaining({ ...partly, hasProgress: true }),
        expect.objectContaining({ ...partly, hasProgress: false }),
      ]);
      expect(await history(owner)).toEqual([
        expect.objectContaining({ undoing: false, undone: "all" }),
      ]);
      expect(undone).toMatchObject({
        state: "DONE",
        error: null,
        result: { created: 0, parts: [{ undo: "done" }, { undo: "done" }] },
      });
      expect(await countPeople()).toBe(0);
      await undoImport(read.id).expect(409);
    }, 90_000);

    it("says how far it came when a record was changed since, and goes on later", async () => {
      const read = await start(twoParts);
      await save(read.id);
      const { body: edit } = await people
        .as(owner, "patch", "/v1/projects/saltmere/entities/p5")
        .send({ summary: "Mine." })
        .expect(200);
      expect(edit.summary).toBe("Mine.");

      await undoImport(read.id).expect(202);
      const stopped = await settled(read.id);

      expect(stopped).toMatchObject({
        state: "DONE",
        result: { parts: [{ undo: "possible" }, { undo: "done" }] },
      });
      expect(stopped.error).toMatch(
        /P5.*Only 1 of 2 parts of this import were undone\./,
      );
      expect(await countPeople()).toBe(PART_SIZE);

      const change = await prisma.ledgerEntry.findFirstOrThrow({
        where: { projectId, operation: "UPDATE", operationId: null },
      });
      await undo(change.id).expect(200);
      const { body: again } = await undoImport(read.id).expect(202);
      // Only what is left counts, as when the history undoes the rest.
      expect(again.progress.total).toBe(1);
      expect((await settled(read.id)).error).toBeNull();
      expect(await countPeople()).toBe(0);
    }, 90_000);

    it("shows as one entry of the history, and so does the undo, while the import opens to its parts", async () => {
      const read = await start(twoParts);
      await save(read.id);
      await people
        .as(owner, "patch", "/v1/projects/saltmere")
        .send({ description: "Mine." })
        .expect(200);
      const coAuthor = await people.join(owner, "saltmere", "AUTHOR", "Anselm");
      const history = async (query = "", by = owner) =>
        (
          await people
            .as(by, "get", `/v1/projects/saltmere/history${query}`)
            .expect(200)
        ).body as HistoryListResponse;
      const rows = async (query = "", by = owner) => {
        const { entries, total } = await history(query, by);
        return [
          total,
          ...entries.map(({ summary, reversible, ...entry }) => ({
            summary,
            reversible,
            import: entry.import,
          })),
        ];
      };
      const saved = {
        id: read.id,
        isUndo: false,
        records: PART_SIZE + 20,
        undone: "none",
        canUndo: true,
        left: [],
        hasProgress: false,
      };
      const edit = {
        summary: "Added description",
        reversible: true,
        import: null,
      };
      const row = {
        summary: `Imported ${PART_SIZE + 20} records`,
        reversible: false,
        import: saved,
      };

      expect(await rows()).toEqual([2, edit, row]);
      expect(await rows("?targetModel=Entity")).toEqual([1, row]);
      expect(await rows("", coAuthor)).toEqual([
        2,
        edit,
        { ...row, import: { ...saved, canUndo: false } },
      ]);
      // Open, it lists every record, and undoes a part from its first entry.
      const inside = await history(`?import=${read.id}&limit=200`);
      expect([
        inside.total,
        new Set(inside.entries.map((e) => e.import)),
      ]).toEqual([PART_SIZE + 20, new Set([null])]);
      expect(
        inside.entries.flatMap(({ undoes }) => (undoes! > 1 ? [undoes] : [])),
      ).toEqual([20, PART_SIZE]);
      const p5 = inside.entries.find(({ record }) => record.name === "P5")!;
      // A record's own history has its entry.
      expect(await rows(`?targetModel=Entity&targetId=${p5.targetId}`)).toEqual(
        [1, { summary: p5.summary, reversible: true, import: null }],
      );

      await undoImport(read.id).expect(202);
      await settled(read.id);

      const undone = { ...saved, undone: "all", canUndo: false };
      expect(await rows()).toEqual([
        3,
        {
          summary: `Undid an import of ${PART_SIZE + 20} records`,
          reversible: false,
          import: { ...undone, isUndo: true },
        },
        edit,
        { ...row, import: undone },
      ]);
      // The import is deleted a week later, and its history stays one entry.
      await prisma.worldImport.delete({ where: { id: read.id } });
      expect((await history()).total).toBe(3);
    }, 90_000);

    it("shows as partly undone, with the entries that take back the rest, to an author who can't undo the whole import", async () => {
      const read = await start(twoParts);
      await save(read.id);
      const coAuthor = await people.join(owner, "saltmere", "AUTHOR", "Anselm");
      const history = async (query = "", by = owner) =>
        (
          await people
            .as(by, "get", `/v1/projects/saltmere/history${query}`)
            .expect(200)
        ).body as HistoryListResponse;
      const shown = async (by = owner) =>
        (await history("?limit=200", by)).entries.flatMap(({ import: data }) =>
          data ? [data] : [],
        );
      const inside = await history(`?import=${read.id}&limit=200`);
      const [newest, oldest] = inside.entries.filter(
        ({ undoes }) => undoes! > 1,
      );
      const partly = {
        id: read.id,
        isUndo: false,
        records: PART_SIZE + 20,
        undone: "partly",
        hasProgress: false,
      };

      await undo(newest!.id).expect(200);

      expect(await shown()).toEqual([{ ...partly, canUndo: true, left: [] }]);
      const rest = { ...partly, canUndo: false, left: [oldest!.id] };
      expect(await shown(coAuthor)).toEqual([rest]);
      await prisma.worldImport.delete({ where: { id: read.id } });
      expect(await shown()).toEqual([rest]);
      await undo(rest.left[0]!).expect(200);
      expect(await shown()).toEqual([{ ...rest, undone: "all", left: [] }]);
      expect(await countPeople()).toBe(0);
    }, 90_000);

    it("can't be undone from the history once it was deleted there", async () => {
      const read = await start({ "a.csv": "Name\nMara" });
      await save(read.id);
      await prisma.worldImport.delete({ where: { id: read.id } });

      const { body } = await people
        .as(owner, "get", "/v1/projects/saltmere/history")
        .expect(200);

      expect(
        (body as HistoryListResponse).entries.map(({ summary, ...entry }) => [
          summary,
          entry.import?.canUndo,
        ]),
      ).toEqual([["Imported 1 record", false]]);
    }, 60_000);

    it("goes on when the author undoes the same part in the history", async () => {
      const read = await start(twoParts);
      const done = await save(read.id);
      const ledger = module.get(AuditLedgerService);
      const undoEntry = ledger.undo.bind(ledger);
      const spy = vi.spyOn(ledger, "undo");
      spy.mockImplementationOnce(async (...given) => {
        await undoEntry(...given);
        return undoEntry(...given);
      });

      await undoImport(done.id).expect(202);

      expect(await settled(read.id)).toMatchObject({
        error: null,
        result: { parts: [{ undo: "done" }, { undo: "done" }] },
      });
    }, 90_000);

    it("ends when its author loses their place in the world", async () => {
      const author = await people.join(owner, "saltmere", "AUTHOR", "Anselm");
      const { body } = await upload(
        twoParts,
        { projectSlug: "saltmere" },
        author,
      ).expect(201);
      await settled(body.id, author);
      await people
        .as(author, "post", `/v1/me/imports/${body.id}/save`)
        .expect(202);
      await settled(body.id, author);
      const lose = () =>
        prisma.worldMember.update({
          where: { id: author.memberId },
          data: { status: "REMOVED" },
        });
      // After the first part, before access is checked for the second.
      const ledger = module.get(AuditLedgerService);
      const undoEntry = ledger.undo.bind(ledger);
      vi.spyOn(ledger, "undo").mockImplementation(async (...given) => {
        const entry = await undoEntry(...given);
        await lose();
        return entry;
      });

      await undoImport(body.id, author).expect(202);

      await jobsEnd(body.id);
      const ended = await prisma.worldImport.findUniqueOrThrow({
        where: { id: body.id },
      });
      expect(ended.state).toBe("DONE");
      expect(ended.error).toContain("Only 1 of 2 parts");
      expect(await countPeople()).toBe(PART_SIZE);
      await undoImport(body.id, author).expect(404);
    }, 90_000);

    it("can't be started by someone else, before the save is done, or beside another", async () => {
      const files = { "a.csv": "Name\nMara" };
      const read = await start(files);
      await undoImport(read.id).expect(409);
      await save(read.id);
      const other = await people.join(owner, "saltmere", "AUTHOR", "Anselm");
      await undoImport(read.id, other).expect(404);
      const running = await start(files);
      await prisma.worldImport.update({
        where: { id: running.id },
        data: { state: "UNDOING", savingRun: "r1" },
      });
      await undoImport(read.id).expect(409);
      await people
        .as(owner, "delete", `/v1/me/imports/${running.id}`)
        .expect(409);
    }, 60_000);

    it("can be started again after it stalled", async () => {
      const read = await start({ "a.csv": "Name\nMara" });
      await save(read.id);
      await prisma.$executeRaw`
        UPDATE "imports" SET "state" = 'UNDOING', "savingRun" = 'r1',
          "updatedAt" = now() at time zone 'utc' - interval '11 minutes'
        WHERE "id" = ${read.id}`;

      const stalled = await settled(read.id);

      expect(stalled.state).toBe("DONE");
      expect(stalled.error).toMatch(/^The undo stopped partway\./);
      await undoImport(read.id).expect(202);
      expect((await settled(read.id)).error).toBeNull();
      expect(await countPeople()).toBe(0);
    }, 60_000);
  });

  it("stops at the next part when its author loses their place in the world", async () => {
    const author = await people.join(owner, "saltmere", "AUTHOR", "Anselm");
    const { body } = await upload(
      twoParts,
      { projectSlug: "saltmere" },
      author,
    ).expect(201);
    await settled(body.id, author);
    beforeBatch(2, () =>
      prisma.worldMember.update({
        where: { id: author.memberId },
        data: { status: "REMOVED" },
      }),
    );
    await people
      .as(author, "post", `/v1/me/imports/${body.id}/save`)
      .expect(202);

    await jobsEnd(body.id);
    const { state } = await prisma.worldImport.findUniqueOrThrow({
      where: { id: body.id },
    });
    expect(state).toBe("READY");
    expect(await countPeople()).toBe(PART_SIZE);
  }, 60_000);

  it("saves every record once when a second run takes over from the first", async () => {
    const read = await start(twoParts);
    beforeBatch(2, () => module.get(ImportsService).runSave(read.id));

    const done = await save(read.id);

    expect(done).toMatchObject({
      state: "DONE",
      result: { created: PART_SIZE + 20 },
    });
    expect(await countPeople()).toBe(PART_SIZE + 20);
  }, 60_000);

  it("takes a save that stalled back to the review", async () => {
    const read = await start({ "a.csv": "Name\nMara" });
    const stalled = (minutes: number) => prisma.$executeRaw`
      UPDATE "imports" SET "state" = 'SAVING', "savingRun" = 'r1', "confirmed" = '{}',
        "updatedAt" = now() at time zone 'utc' - make_interval(mins => ${minutes}::int)
      WHERE "id" = ${read.id}`;
    const now = () =>
      people.as(owner, "get", `/v1/me/imports/${read.id}`).expect(200);

    await stalled(5);
    expect((await now()).body.state).toBe("SAVING");
    await stalled(11);
    const { body } = await now();
    expect(body.state).toBe("READY");
    expect(body.error).toMatch(/^The import stopped partway\./);
    expect((await save(read.id)).state).toBe("DONE");
  }, 40_000);

  it("saves one import of a person at a time, and estimates the time left", async () => {
    const files = { "a.csv": "Name\nMara" };
    const first = await start(files);
    const second = await start(files);
    const now = new Date();
    vi.spyOn(module.get(Clock), "now").mockReturnValue(now);
    await prisma.worldImport.update({
      where: { id: first.id },
      data: {
        state: "SAVING",
        savingRun: "r1",
        savingSince: new Date(now.getTime() - 10_000),
        savingFrom: 100,
        progressDone: 200,
        progressTotal: 400,
      },
    });

    const refused = await people
      .as(owner, "post", `/v1/me/imports/${second.id}/save`)
      .expect(409);

    expect(refused.body.message).toContain("Another import of yours");
    const { body } = await people.as(
      owner,
      "get",
      `/v1/me/imports/${first.id}`,
    );
    expect(body.progress).toEqual({ done: 200, total: 400, secondsLeft: 20 });
  }, 40_000);

  describe("in a world whose plan keeps little history", () => {
    const keepAtMost = (maxHistoryEntries: number) =>
      vi.spyOn(module.get(EntitlementsService), "limits").mockResolvedValue({
        ...PLAN_LIMITS.TEAM,
        maxHistoryEntries,
      });

    it("says before saving what the history loses and that not all can be undone", async () => {
      await people
        .as(owner, "post", "/v1/projects/saltmere/entities")
        .send({ type: "CHARACTER", name: "Ana" })
        .expect(201);
      const files = {
        "people.csv": `Name,Tags\n${Array.from({ length: 30 }, (_, n) => `P${n},crew`).join("\n")}`,
      };
      const read = await start(files);
      expect(read.review!.history).toMatchObject({
        entries: 31,
        losesEarlier: false,
        canUndoAll: true,
      });

      keepAtMost(31);
      const { review } = await settled(read.id);
      expect(review!.history).toEqual({
        entries: 31,
        limit: 31,
        losesEarlier: true,
        canUndoAll: false,
      });

      vi.restoreAllMocks();
      const before = await prisma.ledgerEntry.count({ where: { projectId } });
      await save(read.id);
      const after = await prisma.ledgerEntry.count({ where: { projectId } });
      expect(after - before).toBe(31);
    }, 40_000);

    it("names the parts that undoing the newer ones pushes out", async () => {
      const read = await start(twoParts);
      await save(read.id);
      const undoStates = async () =>
        (await settled(read.id)).result!.parts.map((part) => part.undo);
      const all = PART_SIZE + 20;

      keepAtMost(all + 20);
      expect(await undoStates()).toEqual(["possible", "possible"]);
      keepAtMost(all + 19);
      expect(await undoStates()).toEqual(["beyond", "possible"]);
    }, 60_000);
  });

  it("goes back to the review and the earlier choices when reading again fails", async () => {
    const read = await start({ "list.csv": "Who,What\nMara,Pilot" });
    const earlier = { records: { t1r2: { secret: true } } };
    await choose(read.id, earlier).expect(200);
    const file = [...storage.objects.keys()].find((key) =>
      key.endsWith("/files/0"),
    )!;
    const stored = storage.objects.get(file)!;
    storage.objects.delete(file);

    const table = { t1: { columns: { 1: "summary" } } };
    await choose(read.id, { ...earlier, tables: table }).expect(200);
    const failed = await settled(read.id);

    expect(failed).toMatchObject({ state: "READY", choices: earlier });
    expect(failed.error).toContain("your earlier choices are back");
    expect(failed.review!.records).toEqual([
      expect.objectContaining({ name: "Mara", secret: true }),
    ]);
    // The same choice works once the file can be read.
    storage.objects.set(file, stored);
    await choose(read.id, { tables: table }).expect(200);
    expect(await settled(read.id)).toMatchObject({
      state: "READY",
      error: null,
      choices: { tables: table },
    });
  }, 60_000);

  it("lists imports without their sheets and choices, which each import has", async () => {
    const read = await start({ "a.csv": "Name,Role\nMara,Smuggler" });
    await choose(read.id, {
      records: { [read.review!.records[0]!.key]: { secret: true } },
    }).expect(200);

    const one = await settled(read.id);
    expect(one.tables).toHaveLength(1);
    expect(one.choices.records).toBeDefined();
    const { body } = await people
      .as(owner, "get", "/v1/me/imports")
      .expect(200);
    expect(body).toMatchObject([
      { id: read.id, state: "READY", tables: [], choices: {}, review: null },
    ]);
  });

  it("refuses a new world past the plan's limit at the upload, and says so in the review", async () => {
    const files = { "a.csv": "Name\nMara" };
    const into = { worldName: "The Tern" } as never;
    const read = await start(files, into);
    expect(read.review!.refusal).toBeNull();
    vi.spyOn(
      module.get(PlanLimitsService),
      "assertRoomForWorld",
    ).mockRejectedValue(new ForbiddenException("Your plan allows 1 project."));

    await upload(files, into).expect(403);
    expect((await settled(read.id)).review!.refusal).toBe(
      "Your plan allows 1 project.",
    );
    await people
      .as(owner, "post", `/v1/me/imports/${read.id}/save`)
      .expect(403);
  }, 40_000);

  it("refuses a fourth import before its files are sent, and keeps no upload on the server", async () => {
    const files = { "a.csv": "Name\nMara" };
    for (let n = 0; n < 3; n += 1) await start(files);
    // They are deleted beside the answer to the upload, which doesn't wait.
    while ((await readdir(UPLOAD_FOLDER)).length) await sleep(50);

    if (!app.getHttpServer().listening) await app.listen(0);
    const { port } = app.getHttpServer().address() as AddressInfo;
    const status = await new Promise((resolve, reject) => {
      const sent = httpRequest({
        port,
        method: "POST",
        path: "/v1/me/imports",
        headers: {
          cookie: owner.cookie,
          "x-csrf-token": owner.csrfToken,
          "content-type": "multipart/form-data; boundary=x",
          "content-length": 1_000_000,
        },
      });
      sent.on("response", (response) => {
        resolve(response.statusCode);
        sent.destroy();
      });
      sent.on("error", reject);
      // The body never follows.
      sent.flushHeaders();
    });
    expect(status).toBe(409);
  }, 40_000);

  it("saves nothing of a part that is refused, and names the record", async () => {
    const read = await start({
      "a.zip": vault({ "A.md": "One", "B.md": "Two" }),
    });
    const lore = module.get(LoreService);
    const create = lore.create.bind(lore);
    vi.spyOn(lore, "create").mockImplementation((id, dto, audit) =>
      create(
        id,
        dto.title === "B" ? { ...dto, parentArticleSlug: "gone" } : dto,
        audit,
      ),
    );

    const stopped = await save(read.id);

    expect(stopped).toMatchObject({ state: "READY", result: null });
    expect(stopped.error).toMatch(/^B \(B\.md\) couldn't be imported\./);
    expect(await prisma.loreArticle.count({ where: { projectId } })).toBe(0);
    // It can be saved once the reason is gone.
    vi.restoreAllMocks();
    expect((await save(read.id)).state).toBe("DONE");
  }, 60_000);

  it("saves a part again by itself when another change got in between", async () => {
    const read = await start({ "a.zip": vault({ "A.md": "One" }) });
    vi.spyOn(module.get(LoreService), "create").mockRejectedValueOnce(
      new ChangedMeanwhile("Someone changed this."),
    );

    expect(await save(read.id)).toMatchObject({
      state: "DONE",
      error: null,
      result: { created: 1 },
    });
    expect(
      await prisma.loreArticle.findMany({ select: { title: true } }),
    ).toEqual([{ title: "A" }]);
  }, 40_000);

  it("stops while the world is being restored, says so without blaming a record, and goes on later", async () => {
    const read = await start({ "a.zip": vault({ "A.md": "One" }) });
    // The restore starts once the part is under way.
    const lore = module.get(LoreService);
    const create = lore.create.bind(lore);
    vi.spyOn(lore, "create").mockImplementationOnce(async (...given) => {
      await setPause(prisma, projectId, NEVER);
      return create(...given);
    });

    expect(await save(read.id)).toMatchObject({
      state: "READY",
      error: WORLD_PAUSED_MESSAGE,
      result: null,
    });
    expect(await prisma.loreArticle.count()).toBe(0);

    await setPause(prisma, projectId, null);
    expect((await save(read.id)).state).toBe("DONE");
    expect(await prisma.loreArticle.count()).toBe(1);
  }, 40_000);

  it("goes on after a restore between two of its parts, and saves what is left", async () => {
    vi.stubEnv("WORLD_RESTORE_ENABLED", "true");
    const restores = restoresOf((method, path, body) => {
      const call = people.as(owner, method, `/v1/projects/saltmere${path}`);
      return body ? call.send(body) : call;
    });
    const lore = module.get(LoreService);
    await people
      .as(owner, "post", "/v1/projects/saltmere/lore")
      .send({ title: "Tides", content: "Old." })
      .expect(201);
    await people
      .as(owner, "patch", "/v1/projects/saltmere/lore/tides")
      .send({ content: "New." })
      .expect(200);
    const change = await latestChange(prisma, projectId);
    const count = PART_SIZE + 1;
    const read = await start({
      "a.zip": vault(
        Object.fromEntries(
          Array.from({ length: count }, (_, at) => [`Note ${at}.md`, "Text"]),
        ),
      ),
    });
    // The restore starts before the second part, and takes the first back.
    const create = lore.create.bind(lore);
    let created = 0;
    vi.spyOn(lore, "create").mockImplementation(async (...given) => {
      created += 1;
      if (created === count) await setPause(prisma, projectId, NEVER);
      return create(...given);
    });
    expect(await save(read.id)).toMatchObject({
      state: "READY",
      error: WORLD_PAUSED_MESSAGE,
    });
    await setPause(prisma, projectId, null);
    await restores.restoreBefore(change);
    expect(
      await prisma.loreArticle.findMany({ select: { content: true } }),
    ).toEqual([{ content: "Old." }]);

    vi.mocked(lore.create).mockRestore();
    expect((await save(read.id)).state).toBe("DONE");

    // What the restore took back is saved again, each of them once.
    expect(await prisma.loreArticle.count()).toBe(1 + count);
  }, 120_000);

  it("puts what it saves into the search, and an undo takes it out again", async () => {
    const found = async (words: string) => {
      const { body } = await people
        .as(owner, "get", `/v1/projects/saltmere/search?q=${words}`)
        .expect(200);
      return body.results.map(({ name }: { name: string }) => name);
    };
    const read = await start({
      "vault.zip": vault({
        "Characters/Mara Voss.md": "Smuggles lanterns.",
        "Lore/Sea law.md": "Forbids lanterns.",
      }),
    });
    const { result } = await save(read.id);
    expect(await found("Voss")).toEqual(["Mara Voss"]);
    expect((await found("lanterns")).sort()).toEqual(["Mara Voss", "Sea law"]);

    await undo(result!.parts[0]!.historyEntryId).expect(200);
    expect(await found("lanterns")).toEqual([]);
    expect(await prisma.searchEntry.count({ where: { projectId } })).toBe(0);
  }, 40_000);

  it("lets its world be deleted, also in a restored database", async () => {
    const read = await start({ "a.csv": "Name\nMara" });
    await save(read.id);
    // A restore can create the keys in another order.
    await prisma.$executeRaw`ALTER TABLE entities DROP CONSTRAINT "entities_projectId_fkey"`;
    await prisma.$executeRaw`
      ALTER TABLE entities ADD CONSTRAINT "entities_projectId_fkey"
      FOREIGN KEY ("projectId") REFERENCES projects(id)
      ON DELETE CASCADE ON UPDATE CASCADE`;

    await people.as(owner, "delete", "/v1/projects/saltmere").expect(204);

    expect(await prisma.entity.count()).toBe(0);
    expect(
      await prisma.worldImport.findMany({ select: { projectId: true } }),
    ).toEqual([{ projectId: null }]);
  }, 40_000);

  describe("belongs to one person", () => {
    it("and is unknown to everyone else, other authors of the world too", async () => {
      const read = await start({ "a.csv": "Name\nMara" });
      const other = await people.join(owner, "saltmere", "AUTHOR", "Anselm");
      const path = `/v1/me/imports/${read.id}`;
      await people.as(other, "get", path).expect(404);
      await people.as(other, "get", `${path}/records/t1r2`).expect(404);
      await people.as(other, "put", `${path}/choices`).send({}).expect(404);
      await people.as(other, "post", `${path}/save`).expect(404);
      await people.as(other, "delete", path).expect(404);
      const { body } = await people.as(other, "get", "/v1/me/imports");
      expect(body).toEqual([]);
    }, 40_000);

    it("who must be an author of the world, from the upload to the save", async () => {
      const files = { "a.csv": "Name\nMara" };
      const player = await people.join(owner, "saltmere", "PLAYER", "Pim");
      const stranger = await people.signIn("Sten");
      const into = { projectSlug: "saltmere" };
      await upload(files, into, player).expect(403);
      await upload(files, into, stranger).expect(404);

      const author = await people.join(owner, "saltmere", "AUTHOR", "Anselm");
      const { body } = await upload(files, into, author).expect(201);
      await settled(body.id, author);
      await prisma.worldMember.update({
        where: { id: author.memberId },
        data: { status: "REMOVED" },
      });
      const path = `/v1/me/imports/${body.id}`;
      await people.as(author, "get", path).expect(404);
      await people.as(author, "post", `${path}/save`).expect(404);
      expect(await prisma.entity.count({ where: { projectId } })).toBe(0);
    }, 40_000);
  });

  it("refuses more than three unfinished imports, and room is made by cancelling", async () => {
    const files = { "a.csv": "Name\nMara" };
    const first = await start(files);
    await start(files);
    await start(files);
    await upload(files, { projectSlug: "saltmere" }).expect(409);
    await people.as(owner, "delete", `/v1/me/imports/${first.id}`).expect(204);
    await upload(files, { projectSlug: "saltmere" }).expect(201);
  }, 40_000);

  it("reads one import of a person at a time, until they cancel it", async () => {
    const files = { "a.csv": "Name\nMara" };
    const into = { projectSlug: "saltmere" };
    const first = await start(files);
    const second = await start(files);
    await prisma.worldImport.update({
      where: { id: first.id },
      data: { state: "READING" },
    });

    const refused = await upload(files, into).expect(409);
    expect(refused.body.message).toContain("still reading another import");
    const tables = { t1: { columns: { 0: "name" } } };
    await choose(second.id, { tables }).expect(409);
    await choose(second.id, { pictures: false }).expect(200);

    await people.as(owner, "delete", `/v1/me/imports/${first.id}`).expect(204);
    await upload(files, into).expect(201);
  }, 40_000);

  it("says how many records everyone can read once they are saved, unless all are hidden", async () => {
    const read = await start({ "a.csv": "Name,Secret\nMara,\nTam,\nAna,yes" });
    expect(read.review).toMatchObject({ audience: "members", open: 2 });
    await prisma.project.update({
      where: { id: projectId },
      data: { visibility: "PUBLIC" },
    });
    expect((await settled(read.id)).review).toMatchObject({
      audience: "public",
      open: 2,
    });

    const { body } = await choose(read.id, { allSecret: true }).expect(200);
    expect(body.review).toMatchObject({ audience: "public", open: 0 });
    await save(read.id);

    const saved = await prisma.entity.findMany({
      where: { projectId },
      select: { secret: true },
    });
    expect(saved).toEqual([
      { secret: true },
      { secret: true },
      { secret: true },
    ]);
  }, 40_000);

  it("refuses an upload without files, or without one world to go to", async () => {
    await upload({}, { projectSlug: "saltmere" }).expect(400);
    await upload({ "a.csv": "Name" }, {}).expect(400);
    await upload(
      { "a.csv": "Name" },
      { projectSlug: "saltmere", worldName: "New" },
    ).expect(400);
  });

  it("deletes files when their time is over or their person is gone", async () => {
    const files = { "a.csv": "Name\nMara" };
    const old = await start(files);
    const kept = await start(files);
    await prisma.worldImport.update({
      where: { id: old.id },
      data: { expiresAt: new Date(Date.now() - 1000) },
    });

    expect(await module.get(ImportsService).sweep()).toBe(1);

    const stored = () =>
      new Set([...storage.objects.keys()].map((key) => key.split("/")[2]));
    expect(stored()).toEqual(new Set([kept.id]));

    await prisma.user.delete({ where: { id: owner.userId } });
    expect(await module.get(ImportsService).sweep()).toBe(1);
    expect(stored()).toEqual(new Set());
  }, 40_000);

  it("is not there while secret sections are off", async () => {
    vi.stubEnv("SECRET_SECTIONS_ENABLED", "false");
    try {
      await people.as(owner, "get", "/v1/me/imports").expect(404);
    } finally {
      vi.stubEnv("SECRET_SECTIONS_ENABLED", "true");
    }
  });
});
