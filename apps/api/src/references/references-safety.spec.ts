import {
  describe,
  it,
  expect,
  beforeAll,
  afterAll,
  beforeEach,
  vi,
} from "vitest";
import request from "supertest";
import { INestApplication } from "@nestjs/common";
import { TestingModule } from "@nestjs/testing";
import { PrismaService } from "../prisma/prisma.service";
import { AuditLedgerService } from "../audit/audit-ledger.service";
import {
  createTestApp,
  createAuthenticatedUser,
  cleanDatabase,
} from "../test/helpers";

type Method = "get" | "post" | "patch" | "put" | "delete";
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

describe("Reference safety (integration)", () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let module: TestingModule;
  let authCookie: string;
  let csrfToken: string;
  let projectSlug: string;
  let projectId: string;

  beforeAll(async () => {
    ({ app, prisma, module } = await createTestApp());
  });

  afterAll(async () => {
    await cleanDatabase(prisma);
    await app.close();
  });

  beforeEach(async () => {
    vi.restoreAllMocks();
    await cleanDatabase(prisma);
    const auth = await createAuthenticatedUser(prisma, module);
    authCookie = auth.cookie;
    csrfToken = auth.csrfToken;
    const res = await request(app.getHttpServer())
      .post("/v1/projects")
      .set("Cookie", authCookie)
      .set("x-csrf-token", csrfToken)
      .send({ name: "Ashen Reach" });
    projectSlug = res.body.slug;
    projectId = res.body.id;
  });

  function call(method: Method, path: string, body?: object) {
    const req = request(app.getHttpServer())
      [method](`/v1/projects/${projectSlug}${path}`)
      .set("Cookie", authCookie)
      .set("x-csrf-token", csrfToken);
    return body ? req.send(body) : req;
  }

  async function entity(type: string, name: string, fields: object = {}) {
    const res = await call("post", "/entities", {
      type,
      name,
      ...fields,
    }).expect(201);
    return res.body as { id: string; slug: string; name: string };
  }

  async function text(slug: string, field = "description") {
    const res = await call("get", `/entities/${slug}`).expect(200);
    return res.body[field] as string;
  }

  async function publicBacklinks(targetId: string) {
    const res = await request(app.getHttpServer())
      .get(
        `/v1/worlds/${projectSlug}/references/backlinks?targetModel=Entity&targetId=${targetId}`,
      )
      .expect(200);
    return res.body as {
      source: { model: string; title: string };
      mentions: { field: string }[];
    }[];
  }

  async function ownerBacklinks(targetId: string) {
    const res = await call(
      "get",
      `/references/backlinks?targetModel=Entity&targetId=${targetId}`,
    ).expect(200);
    return res.body as {
      source: { model: string; title: string };
      mentions: { field: string }[];
    }[];
  }

  async function storyboard() {
    await call("post", "/storyboard/works", {
      title: "Book One",
      chronologicalOrder: 1,
      releaseOrder: 1,
    }).expect(201);
    const chapter = await call("post", "/storyboard/works/book-one/chapters", {
      title: "Arrival",
      sequenceNumber: 1,
    }).expect(201);
    return chapter.body.id as string;
  }

  describe("public backlinks", () => {
    const privateCases: [string, (kael: string) => Promise<void>][] = [
      [
        "an entity's secrets",
        async () => {
          await entity("CHARACTER", "Ilsa", { secrets: "Child of [[Kael]]." });
        },
      ],
      [
        "an entity's notes",
        async () => {
          await entity("CHARACTER", "Ilsa", { notes: "Watch [[Kael]]." });
        },
      ],
      [
        "a character's voice notes",
        async () => {
          const ilsa = await entity("CHARACTER", "Ilsa");
          await call("patch", `/entities/${ilsa.slug}`, {
            character: { voiceNotes: "Speaks like [[Kael]]." },
          }).expect(200);
        },
      ],
      [
        "a scene's prose",
        async () => {
          const chapterId = await storyboard();
          await call("post", "/storyboard/scenes", {
            chapterId,
            sequenceNumber: 1,
            title: "Dock",
            content: "[[Kael]] waited by the water.",
          }).expect(201);
        },
      ],
      [
        "a scene's style notes",
        async () => {
          const chapterId = await storyboard();
          await call("post", "/storyboard/scenes", {
            chapterId,
            sequenceNumber: 1,
            title: "Dock",
            styleNotes: "Close on [[Kael]].",
          }).expect(201);
        },
      ],
      [
        "a chapter's notes",
        async () => {
          await call("post", "/storyboard/works", {
            title: "Book One",
            chronologicalOrder: 1,
            releaseOrder: 1,
          }).expect(201);
          await call("post", "/storyboard/works/book-one/chapters", {
            title: "Arrival",
            sequenceNumber: 1,
            notes: "Foreshadow [[Kael]].",
          }).expect(201);
        },
      ],
    ];

    it.each(privateCases)(
      "never shows a reference written in %s",
      async (_, write) => {
        const kael = await entity("CHARACTER", "Kael");
        await write(kael.id);
        await call("patch", "", { visibility: "PUBLIC" }).expect(200);

        expect((await ownerBacklinks(kael.id)).length).toBe(1);
        expect(await publicBacklinks(kael.id)).toEqual([]);
      },
    );

    it("shows references from every field the public wiki serves", async () => {
      const kael = await entity("CHARACTER", "Kael");
      await entity("CHARACTER", "Ilsa", {
        summary: "s [[Kael]]",
        description: "d [[Kael]]",
        backstory: "b [[Kael]]",
        notes: "n [[Kael]]",
      });
      await call("post", "/lore", {
        title: "Forge",
        content: "[[Kael]]",
      }).expect(201);
      await call("post", "/timeline", {
        name: "Night",
        date: "Year 1",
        sortOrder: 1,
        description: "[[Kael]]",
      }).expect(201);
      await call("post", "/storyboard/plotlines", {
        name: "Sea",
        description: "[[Kael]]",
        thematicStatement: "[[Kael]]",
      }).expect(201);
      await call("post", "/storyboard/plotlines/sea/points", {
        title: "Beat",
        sequenceNumber: 1,
        description: "[[Kael]]",
      }).expect(201);
      const work = await call("post", "/storyboard/works", {
        title: "Book One",
        chronologicalOrder: 1,
        releaseOrder: 1,
        synopsis: "[[Kael]]",
      }).expect(201);
      const chapter = await call(
        "post",
        `/storyboard/works/${work.body.slug}/chapters`,
        { title: "Arrival", sequenceNumber: 1 },
      ).expect(201);
      await call("post", "/storyboard/scenes", {
        chapterId: chapter.body.id,
        sequenceNumber: 1,
        title: "Dock",
        description: "[[Kael]] waits.",
        content: "[[Kael]] waited by the water.",
        styleNotes: "Close on [[Kael]].",
      }).expect(201);
      await call("patch", "", { visibility: "PUBLIC" }).expect(200);

      const shown = (await publicBacklinks(kael.id))
        .flatMap((b) => b.mentions.map((m) => `${b.source.model}.${m.field}`))
        .sort();
      expect(shown).toEqual([
        "Entity.backstory",
        "Entity.description",
        "Entity.summary",
        "LoreArticle.content",
        "PlotPoint.description",
        "Plotline.description",
        "Plotline.thematicStatement",
        "Scene.description",
        "TimelineEvent.description",
        "Work.synopsis",
      ]);
    });
  });

  describe("names", () => {
    it.each([["A [[B]]"], ["A]]"], ["A|B"], ["Line\nbreak"]])(
      "rejects the entity name %j because it would break references",
      async (name) => {
        const res = await call("post", "/entities", {
          type: "CHARACTER",
          name,
        }).expect(400);
        expect(res.body.message).toEqual([
          "name can't contain [[, ]], |, or line breaks, because references to it would break.",
        ]);
      },
    );

    it("rejects such names for lore, events, custom types, and renames", async () => {
      const kael = await entity("CHARACTER", "Kael");
      await call("patch", `/entities/${kael.slug}`, { name: "K|ael" }).expect(
        400,
      );
      await call("post", "/lore", { title: "A]]", content: "x" }).expect(400);
      await call("post", "/timeline", {
        name: "A[[",
        date: "Year 1",
        sortOrder: 1,
      }).expect(400);
      await call("post", "/entity-types", { name: "Sp|ell" }).expect(400);
    });

    it("rejects a colon in a custom type name, on create and rename", async () => {
      const message = [
        "name can't contain a colon, because custom type names are used as reference prefixes, as in [[Spell:Fireball]].",
      ];
      const created = await call("post", "/entity-types", {
        name: "Spell: Fire",
      }).expect(400);
      expect(created.body.message).toEqual(message);

      await call("post", "/entity-types", { name: "Spell" }).expect(201);
      const renamed = await call("patch", "/entity-types/spell", {
        name: "Spell:Fire",
      }).expect(400);
      expect(renamed.body.message).toEqual(message[0]);
    });

    it("keeps an existing custom type with a colon editable, but not renamable to another colon", async () => {
      await prisma.itemType.create({
        data: { projectId, name: "Old:Type", slug: "old-type" },
      });
      await call("patch", "/entity-types/old-type", {
        description: "Still here",
      }).expect(200);
      await call("patch", "/entity-types/old-type", {
        name: "New:Type",
      }).expect(400);
      await call("patch", "/entity-types/old-type", {
        name: "New Type",
      }).expect(200);
    });

    it("saves legacy records whose unchanged name breaks the current rules", async () => {
      await prisma.entity.create({
        data: { projectId, type: "CHARACTER", name: "A|B", slug: "a-b" },
      });
      await prisma.loreArticle.create({
        data: {
          projectId,
          title: "Old [[Saga]]",
          slug: "old-saga",
          content: "x",
        },
      });
      await prisma.itemType.create({
        data: { projectId, name: "Old:Type", slug: "old-type" },
      });

      const saved = await call("patch", "/entities/a-b", {
        name: "A|B",
        summary: "Resent as the form does",
      }).expect(200);
      await call("patch", "/lore/old-saga", {
        title: "Old [[Saga]]",
        content: "y",
      }).expect(200);
      await call("patch", "/entity-types/old-type", {
        name: "Old:Type",
        description: "z",
      }).expect(200);
      await call("patch", `/entities/${saved.body.slug}`, {
        name: "A|C",
      }).expect(400);
    });

    it("leaves an existing record with such a name editable", async () => {
      await prisma.entity.create({
        data: {
          projectId,
          type: "CHARACTER",
          name: "Odd|Name",
          slug: "odd-name",
        },
      });
      await call("patch", "/entities/odd-name", {
        summary: "Still here",
      }).expect(200);
    });

    it("adds an explicit prefix when the new name would read as prefixed", async () => {
      const old = await entity("CHARACTER", "Old");
      const ilsa = await entity("CHARACTER", "Ilsa", {
        description: "Meet [[Old]].",
      });

      await call("patch", `/entities/${old.slug}`, {
        name: "Location: Deep",
      }).expect(200);

      expect(await text(ilsa.slug)).toBe("Meet [[Character:Location: Deep]].");
    });

    it("keeps a colon that names no type as part of the name", async () => {
      const old = await entity("CHARACTER", "Old");
      const ilsa = await entity("CHARACTER", "Ilsa", {
        description: "Meet [[Old]].",
      });

      await call("patch", `/entities/${old.slug}`, {
        name: "Saga: Part One",
      }).expect(200);

      expect(await text(ilsa.slug)).toBe("Meet [[Saga: Part One]].");
      const resolved = await call(
        "get",
        `/references/resolve?target=${encodeURIComponent("Saga: Part One")}`,
      ).expect(200);
      expect(resolved.body["Saga: Part One"]).toMatchObject({
        status: "resolved",
        target: { id: old.id },
      });
    });

    it("changes only the target text, keeping padding and an empty label", async () => {
      const old = await entity("CHARACTER", "Old");
      const ilsa = await entity("CHARACTER", "Ilsa", {
        description: "[[ Old ]] and [[Old |]] and `[[Old]]`",
      });

      await call("patch", `/entities/${old.slug}`, { name: "New" }).expect(200);

      expect(await text(ilsa.slug)).toBe(
        "[[ New ]] and [[New |]] and `[[Old]]`",
      );
    });

    it("resolves and renames a name stored in decomposed Unicode", async () => {
      const aera = await entity("CHARACTER", "Aéra");
      const ilsa = await entity("CHARACTER", "Ilsa", {
        description: "Ask [[Aéra]].",
      });

      expect(
        (await ownerBacklinks(aera.id)).map((b) => b.source.title),
      ).toEqual(["Ilsa"]);

      await call("patch", `/entities/${aera.slug}`, {
        name: "Aera Vane",
      }).expect(200);
      expect(await text(ilsa.slug)).toBe("Ask [[Aera Vane]].");
    });
  });

  describe("concurrency", () => {
    function holdAfterPlanning(ms: number) {
      const ledger = module.get(AuditLedgerService);
      const plan = ledger.planReferenceRewrites.bind(ledger);
      vi.spyOn(ledger, "planReferenceRewrites").mockImplementationOnce(
        async (...args) => {
          const result = await plan(...args);
          await sleep(ms);
          return result;
        },
      );
    }

    it("doesn't make an edit that resends the same name wait behind a rename", async () => {
      const old = await entity("CHARACTER", "Old", { description: "[[Ilsa]]" });
      const ilsa = await entity("CHARACTER", "Ilsa");

      holdAfterPlanning(1500);
      let renameDone = false;
      const rename = call("patch", `/entities/${old.slug}`, {
        name: "New",
      }).then((r) => {
        renameDone = true;
        return r;
      });
      await sleep(150);
      await call("patch", `/entities/${ilsa.slug}`, {
        name: "Ilsa",
        summary: "Edited while a rename runs",
      }).expect(200);

      expect(renameDone).toBe(false);
      expect((await rename).status).toBe(200);
    });

    it("refuses an edit whose name was changed by a rename that committed while it waited", async () => {
      const ilsa = await entity("CHARACTER", "Ilsa");

      // The rename holds Ilsa's record lock while it plans its rewrites. The
      // edit reads "Ilsa" without a lock (so plans no rename), then waits for
      // the record lock and finds the stored name changed underneath it.
      holdAfterPlanning(800);
      const rename = call("patch", `/entities/${ilsa.slug}`, {
        name: "Ilsa Two",
      }).then((r) => r);
      await sleep(150);
      const edit = await call("patch", `/entities/${ilsa.slug}`, {
        name: "Ilsa",
        summary: "Edited while a rename committed",
      });

      const stored = await prisma.entity.findUniqueOrThrow({
        where: { id: ilsa.id },
      });
      expect({
        rename: (await rename).status,
        edit: edit.status,
        message: edit.body.message,
        name: stored.name,
        summary: stored.summary,
      }).toEqual({
        rename: 200,
        edit: 409,
        message:
          "This item was renamed by someone else just now. Reload it and try again.",
        name: "Ilsa Two",
        summary: null,
      });
    });

    it("still queues a real rename behind another rename", async () => {
      const a = await entity("CHARACTER", "Alpha", {
        description: "[[Gamma]]",
      });
      const b = await entity("CHARACTER", "Beta");
      await entity("CHARACTER", "Gamma");

      holdAfterPlanning(800);
      let firstDone = false;
      const first = call("patch", `/entities/${a.slug}`, {
        name: "Alpha Two",
      }).then((r) => {
        firstDone = true;
        return r;
      });
      await sleep(150);
      await call("patch", `/entities/${b.slug}`, { name: "Beta Two" }).expect(
        200,
      );

      expect(firstDone).toBe(true);
      expect((await first).status).toBe(200);
    });

    it("doesn't rewrite a reference that an edit changed while the rename was planning", async () => {
      const old = await entity("CHARACTER", "Old");
      await entity("CHARACTER", "Kael");
      const ilsa = await entity("CHARACTER", "Ilsa", {
        description: "[[Old]]",
      });

      holdAfterPlanning(600);
      const rename = call("patch", `/entities/${old.slug}`, {
        name: "New",
      }).then((r) => r);
      await sleep(150);
      await call("patch", `/entities/${ilsa.slug}`, {
        description: "[[Kael]]",
      }).expect(200);
      expect((await rename).status).toBe(200);

      expect(await text(ilsa.slug)).toBe("[[Kael]]");
    });

    it("lets two renames that reference each other both finish", async () => {
      const a = await entity("CHARACTER", "Alpha", {
        description: "Knows [[Beta]].",
      });
      const b = await entity("CHARACTER", "Beta", {
        description: "Knows [[Alpha]].",
      });

      holdAfterPlanning(600);
      const first = call("patch", `/entities/${a.slug}`, {
        name: "Alpha Two",
      }).then((r) => r);
      await sleep(150);
      const second = await call("patch", `/entities/${b.slug}`, {
        name: "Beta Two",
      });

      expect({ first: (await first).status, second: second.status }).toEqual({
        first: 200,
        second: 200,
      });
      const alpha = await prisma.entity.findUniqueOrThrow({
        where: { id: a.id },
      });
      const beta = await prisma.entity.findUniqueOrThrow({
        where: { id: b.id },
      });
      expect({ alpha: alpha.description, beta: beta.description }).toEqual({
        alpha: "Knows [[Beta Two]].",
        beta: "Knows [[Alpha Two]].",
      });
    });
  });

  it("groups a rename and its rewrites into one operation, and undo restores text and index exactly", async () => {
    const kael = await entity("CHARACTER", "Kael");
    const ilsa = await entity("CHARACTER", "Ilsa", {
      description: "Apprenticed to [[Kael]].",
    });
    const lore = await call("post", "/lore", {
      title: "Forge",
      content: "Run by [[Kael|the smith]].",
    }).expect(201);
    await call("patch", `/entities/${kael.slug}`, {
      name: "Kael Ashborn",
    }).expect(200);

    const rename = await prisma.ledgerEntry.findFirstOrThrow({
      where: { projectId, targetId: kael.id, operation: "UPDATE" },
      orderBy: { createdAt: "desc" },
    });
    const group = await prisma.ledgerEntry.findMany({
      where: { operationId: rename.id },
      select: { id: true, targetModel: true, targetId: true, operation: true },
      orderBy: { targetModel: "asc" },
    });
    expect(group).toEqual(
      [
        {
          id: rename.id,
          targetModel: "Entity",
          targetId: kael.id,
          operation: "UPDATE",
        },
        {
          id: expect.any(String),
          targetModel: "Entity",
          targetId: ilsa.id,
          operation: "UPDATE",
        },
        {
          id: expect.any(String),
          targetModel: "LoreArticle",
          targetId: lore.body.id,
          operation: "UPDATE",
        },
      ].sort((x, y) => x.targetModel.localeCompare(y.targetModel)),
    );

    await call("post", `/history/${rename.id}/undo`).expect(200);

    expect(await text(ilsa.slug)).toBe("Apprenticed to [[Kael]].");
    const article = await call("get", "/lore/forge").expect(200);
    expect(article.body.content).toBe("Run by [[Kael|the smith]].");
    const index = await prisma.contentReference.findMany({
      where: { projectId },
      select: {
        sourceModel: true,
        sourceId: true,
        field: true,
        position: true,
        target: true,
        label: true,
      },
      orderBy: { sourceModel: "asc" },
    });
    expect(index).toEqual([
      {
        sourceModel: "Entity",
        sourceId: ilsa.id,
        field: "description",
        position: 15,
        target: "Kael",
        label: null,
      },
      {
        sourceModel: "LoreArticle",
        sourceId: lore.body.id,
        field: "content",
        position: 7,
        target: "Kael",
        label: "the smith",
      },
    ]);
  });
});
