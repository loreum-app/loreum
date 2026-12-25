import { INestApplication } from "@nestjs/common";
import type { TestingModule } from "@nestjs/testing";
import type { ImportState, WorldImport } from "@loreum/types";
import { strToU8, zipSync } from "fflate";
import sharp from "sharp";
import {
  afterAll,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest";
import { AuditLedgerService } from "../audit/audit-ledger.service";
import { LoreService } from "../lore/lore.service";
import { PrismaService } from "../prisma/prisma.service";
import { cleanDatabase, createTestApp } from "../test/helpers";
import { InMemoryImageStorage } from "../test/in-memory-image-storage";
import { worldMembersFixture, type Session } from "../test/world-members";
import { PART_SIZE } from "./import-saver";
import { ImportsService } from "./imports.service";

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
    vi.unstubAllEnvs();
  });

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

  /** The import once no job works on it. */
  async function settled(id: string, by = owner): Promise<WorldImport> {
    return vi.waitFor(
      async () => {
        const { body } = await people
          .as(by, "get", `/v1/me/imports/${id}`)
          .expect(200);
        const busy: ImportState[] = ["READING", "SAVING"];
        if (busy.includes(body.state)) throw new Error(body.state);
        return body;
      },
      { timeout: 20_000, interval: 100 },
    );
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
    expect(stopped.error).toMatch(/^B \(B\.md\) couldn't be saved\./);
    expect(await prisma.loreArticle.count({ where: { projectId } })).toBe(0);
    // It can be saved once the reason is gone.
    vi.restoreAllMocks();
    expect((await save(read.id)).state).toBe("DONE");
  }, 60_000);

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
