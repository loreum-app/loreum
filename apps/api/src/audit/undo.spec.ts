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
import { AuditLedgerService } from "./audit-ledger.service";
import {
  createTestApp,
  createAuthenticatedUser,
  cleanDatabase,
} from "../test/helpers";

type Method = "get" | "post" | "patch" | "put" | "delete";

describe("Undo from the change history (integration)", () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let module: TestingModule;
  let authCookie: string;
  let csrfToken: string;
  let projectSlug: string;
  let projectId: string;

  beforeAll(async () => {
    // Records can be marked secret only while collaboration is on.
    process.env.COLLABORATION_ENABLED = "true";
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
      .send({ name: "Undo World" });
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

  async function latestEntry(targetModel: string, targetId: string) {
    const res = await call(
      "get",
      `/history?targetModel=${targetModel}&targetId=${targetId}`,
    ).expect(200);
    return res.body.entries[0] as {
      id: string;
      operation: string;
      reversible: boolean;
    };
  }

  function undo(entryId: string) {
    return call("post", `/history/${entryId}/undo`);
  }

  async function createCharacter(name: string, extra: object = {}) {
    const res = await call("post", "/entities", {
      type: "CHARACTER",
      name,
      ...extra,
    }).expect(201);
    return res.body as { id: string; slug: string };
  }

  async function createEntity(type: string, name: string) {
    const res = await call("post", "/entities", { type, name }).expect(201);
    return res.body as { id: string; slug: string };
  }

  async function createScene(chapterTitle: string, scene: object) {
    const work = await call("post", "/storyboard/works", {
      title: `${chapterTitle} Book`,
      chronologicalOrder: 1,
      releaseOrder: 1,
    }).expect(201);
    const chapter = await call(
      "post",
      `/storyboard/works/${work.body.slug}/chapters`,
      { title: chapterTitle, sequenceNumber: 1 },
    ).expect(201);
    const res = await call("post", "/storyboard/scenes", {
      chapterId: chapter.body.id,
      sequenceNumber: 1,
      ...scene,
    }).expect(201);
    return {
      workSlug: work.body.slug as string,
      chapterId: chapter.body.id as string,
      sceneId: res.body.id as string,
    };
  }

  // ── Entities ────────────────────────────────────────────────────────────

  describe("entities", () => {
    it("deletes a character when its creation is undone", async () => {
      const mira = await createCharacter("Mira");
      const entry = await latestEntry("Entity", mira.id);

      await undo(entry.id).expect(200);

      await call("get", `/entities/${mira.slug}`).expect(404);
    });

    it("restores earlier field values, tags and custom fields when an update is undone", async () => {
      await call("put", "/entity-schemas/character", {
        fieldSchema: [{ key: "eye_color", label: "Eye color", type: "text" }],
      }).expect(200);
      const mira = await createCharacter("Mira", {
        summary: "A scout",
        tags: ["rebel"],
        character: { role: "scout", customFields: { eye_color: "grey" } },
      });
      await call("patch", `/entities/${mira.slug}`, {
        summary: "A traitor",
        tags: ["turncoat"],
        character: { role: "antagonist", customFields: { eye_color: "red" } },
      }).expect(200);

      const entry = await latestEntry("Entity", mira.id);
      await undo(entry.id).expect(200);

      const res = await call("get", `/entities/${mira.slug}`).expect(200);
      expect({
        summary: res.body.summary,
        role: res.body.character.role,
        customFields: res.body.character.customFields,
        tags: res.body.entityTags.map(
          (t: { tag: { name: string } }) => t.tag.name,
        ),
      }).toEqual({
        summary: "A scout",
        role: "scout",
        customFields: { eye_color: "grey" },
        tags: ["rebel"],
      });
    });

    it("restores a deleted character with its relationships, tags, memberships and scene appearances", async () => {
      const mira = await createCharacter("Mira", { tags: ["rebel"] });
      const kael = await createCharacter("Kael");
      const guild = await createEntity("ORGANIZATION", "Guild");
      const harbor = await createEntity("LOCATION", "Harbor");
      const rel = await call("post", "/relationships", {
        sourceEntitySlug: mira.slug,
        targetEntitySlug: kael.slug,
        label: "mentor of",
        targetLabel: "mentored by",
      }).expect(201);
      const membership = await call("post", `/entities/${guild.slug}/members`, {
        characterSlug: mira.slug,
        role: "scout",
      }).expect(201);
      const { sceneId } = await createScene("Arrival", {
        locationSlug: harbor.slug,
        characterSlugs: [mira.slug, kael.slug],
      });

      await call("delete", `/entities/${mira.slug}`).expect(204);
      expect(
        await prisma.relationship.count({ where: { id: rel.body.id } }),
      ).toBe(0);

      const entry = await latestEntry("Entity", mira.id);
      await undo(entry.id).expect(200);

      const restored = await prisma.entity.findUniqueOrThrow({
        where: { id: mira.id },
        include: {
          entityTags: { include: { tag: true } },
          sourceRelationships: { orderBy: { label: "asc" } },
          sceneCharacters: true,
        },
      });
      expect({
        name: restored.name,
        tags: restored.entityTags.map((t) => t.tag.name),
        relationships: restored.sourceRelationships.map((r) => ({
          id: r.id,
          kind: r.kind,
          targetEntityId: r.targetEntityId,
          label: r.label,
        })),
        scenes: restored.sceneCharacters.map((s) => s.sceneId),
      }).toEqual({
        name: "Mira",
        tags: ["rebel"],
        relationships: [
          {
            id: rel.body.id,
            kind: "general",
            targetEntityId: kael.id,
            label: "mentor of",
          },
          {
            id: membership.body.id,
            kind: "membership",
            targetEntityId: guild.id,
            label: "scout",
          },
        ],
        scenes: [sceneId],
      });
    });

    it("puts back the scene location that deleting a location cleared", async () => {
      const harbor = await createEntity("LOCATION", "Harbor");
      const { sceneId } = await createScene("Docks", {
        locationSlug: harbor.slug,
      });
      await call("delete", `/entities/${harbor.slug}`).expect(204);

      const entry = await latestEntry("Entity", harbor.id);
      await undo(entry.id).expect(200);

      const scene = await prisma.scene.findUniqueOrThrow({
        where: { id: sceneId },
      });
      expect(scene.locationId).toBe(harbor.id);
    });

    it("refuses to restore a character whose relationship partner was deleted since, naming the partner", async () => {
      const mira = await createCharacter("Mira");
      const kael = await createCharacter("Kael");
      await call("post", "/relationships", {
        sourceEntitySlug: mira.slug,
        targetEntitySlug: kael.slug,
        label: "mentor of",
        targetLabel: "mentored by",
      }).expect(201);
      await call("delete", `/entities/${mira.slug}`).expect(204);
      const miraDeletion = await latestEntry("Entity", mira.id);
      await call("delete", `/entities/${kael.slug}`).expect(204);

      const res = await undo(miraDeletion.id).expect(409);

      expect(res.body.message).toBe(
        'This change can\'t be undone: it depends on the entity "Kael", which no longer exists. Restore it first.',
      );
      expect(await prisma.entity.count({ where: { id: mira.id } })).toBe(0);
      const after = await latestEntry("Entity", mira.id);
      expect(after.id).toBe(miraDeletion.id);
    });

    it("refuses to undo a creation once other records use the entity", async () => {
      const mira = await createCharacter("Mira");
      const kael = await createCharacter("Kael");
      await call("post", "/relationships", {
        sourceEntitySlug: kael.slug,
        targetEntitySlug: mira.slug,
        label: "rival of",
        targetLabel: "rival of",
      }).expect(201);
      const creation = (
        await call(
          "get",
          `/history?targetModel=Entity&targetId=${mira.id}`,
        ).expect(200)
      ).body.entries.find(
        (e: { operation: string }) => e.operation === "CREATE",
      );

      const res = await undo(creation.id).expect(409);

      expect(res.body.message).toBe(
        'This change can\'t be undone: the entity "Mira" is now used by 1 relationship. Remove those first.',
      );
      expect(await prisma.entity.count({ where: { id: mira.id } })).toBe(1);
    });

    it("deletes the membership when adding a member is undone", async () => {
      const mira = await createCharacter("Mira");
      const guild = await createEntity("ORGANIZATION", "Guild");
      const membership = await call("post", `/entities/${guild.slug}/members`, {
        characterSlug: mira.slug,
        role: "scout",
      }).expect(201);

      const entry = await latestEntry("Relationship", membership.body.id);
      await undo(entry.id).expect(200);

      expect(
        await prisma.relationship.count({
          where: { targetEntityId: guild.id },
        }),
      ).toBe(0);
    });
  });

  // ── Undo rules ──────────────────────────────────────────────────────────

  describe("undo rules", () => {
    it("reverses a change once when two undo requests arrive together", async () => {
      const mira = await createCharacter("Mira", { summary: "A scout" });
      await call("patch", `/entities/${mira.slug}`, {
        summary: "A traitor",
      }).expect(200);
      const entry = await latestEntry("Entity", mira.id);

      const statuses = (
        await Promise.all([undo(entry.id), undo(entry.id)])
      ).map((r) => r.status);

      expect(statuses.sort()).toEqual([200, 409]);
      const undoEntries = await prisma.ledgerEntry.findMany({
        where: { undoOfEntryId: entry.id },
      });
      expect(undoEntries).toHaveLength(1);
      const res = await call("get", `/entities/${mira.slug}`).expect(200);
      expect(res.body.summary).toBe("A scout");
    });

    it("refuses an undo when the item was changed afterwards", async () => {
      const mira = await createCharacter("Mira", { summary: "A scout" });
      await call("patch", `/entities/${mira.slug}`, {
        summary: "A spy",
      }).expect(200);
      const first = await latestEntry("Entity", mira.id);
      await call("patch", `/entities/${mira.slug}`, {
        summary: "A traitor",
      }).expect(200);

      const res = await undo(first.id).expect(409);

      expect(res.body.message).toBe(
        "This item was changed after this entry; undo the later change first.",
      );
    });

    it("refuses to undo an undo", async () => {
      const mira = await createCharacter("Mira");
      const creation = await latestEntry("Entity", mira.id);
      const undone = await undo(creation.id).expect(200);

      const res = await undo(undone.body.id).expect(400);

      expect(res.body.message).toBe("An undo can't itself be undone.");
    });

    it("refuses to undo entries recorded before undo was available", async () => {
      const legacy = await prisma.ledgerEntry.create({
        data: {
          projectId,
          operation: "UPDATE",
          targetModel: "Entity",
          targetId: "legacy-entity",
          beforeData: { summary: "old" },
          afterData: { summary: "new" },
          actorType: "user",
          actorId: "someone",
        },
      });

      const res = await undo(legacy.id).expect(400);

      expect(res.body.message).toBe(
        "This change can't be undone. It was recorded before undo was available, or it is a project creation.",
      );
    });

    it("leaves no entity behind when its history entry can't be written", async () => {
      const ledger = module.get(AuditLedgerService);
      vi.spyOn(ledger, "appendEntry").mockRejectedValueOnce(
        new Error("ledger unavailable"),
      );

      await call("post", "/entities", {
        type: "CHARACTER",
        name: "Ghost",
        tags: ["phantom"],
      }).expect(500);

      expect(await prisma.entity.count({ where: { projectId } })).toBe(0);
      expect(await prisma.character.count()).toBe(0);
      expect(await prisma.tag.count({ where: { projectId } })).toBe(0);
    });
  });

  // ── Other record types ──────────────────────────────────────────────────

  describe("other record types", () => {
    it("restores a deleted relationship", async () => {
      const mira = await createCharacter("Mira");
      const kael = await createCharacter("Kael");
      const rel = await call("post", "/relationships", {
        sourceEntitySlug: mira.slug,
        targetEntitySlug: kael.slug,
        label: "mentor of",
        targetLabel: "mentored by",
        metadata: { since: "the war" },
      }).expect(201);
      await call("delete", `/relationships/${rel.body.id}`).expect(204);

      const entry = await latestEntry("Relationship", rel.body.id);
      await undo(entry.id).expect(200);

      const restored = await call(
        "get",
        `/relationships/${rel.body.id}`,
      ).expect(200);
      expect({
        label: restored.body.label,
        targetLabel: restored.body.targetLabel,
        metadata: restored.body.metadata,
        source: restored.body.sourceEntity.slug,
        target: restored.body.targetEntity.slug,
      }).toEqual({
        label: "mentor of",
        targetLabel: "mentored by",
        metadata: { since: "the war" },
        source: "mira",
        target: "kael",
      });
    });

    it("restores a lore article's earlier content, links and tags", async () => {
      const mira = await createCharacter("Mira");
      const kael = await createCharacter("Kael");
      const article = await call("post", "/lore", {
        title: "The Fall",
        content: "It began at dawn.",
        entitySlugs: [mira.slug],
        tags: ["history"],
      }).expect(201);
      await call("patch", `/lore/${article.body.slug}`, {
        content: "It began at dusk.",
        entitySlugs: [kael.slug],
        tags: ["myth"],
      }).expect(200);

      const entry = await latestEntry("LoreArticle", article.body.id);
      await undo(entry.id).expect(200);

      const res = await call("get", `/lore/${article.body.slug}`).expect(200);
      expect({
        content: res.body.content,
        entities: res.body.entities.map(
          (e: { entity: { slug: string } }) => e.entity.slug,
        ),
        tags: res.body.loreArticleTags.map(
          (t: { tag: { name: string } }) => t.tag.name,
        ),
      }).toEqual({
        content: "It began at dawn.",
        entities: ["mira"],
        tags: ["history"],
      });
    });

    it("restores a deleted timeline event with its entity links and the scenes that pointed to it", async () => {
      const mira = await createCharacter("Mira");
      const event = await call("post", "/timeline", {
        name: "The Siege",
        date: "Year 12",
        sortOrder: 1,
        entitySlugs: [mira.slug],
      }).expect(201);
      const { sceneId } = await createScene("Siege", {
        timelineEventId: event.body.id,
      });
      await call("delete", `/timeline/${event.body.id}`).expect(204);

      const entry = await latestEntry("TimelineEvent", event.body.id);
      await undo(entry.id).expect(200);

      const res = await call("get", `/timeline/${event.body.id}`).expect(200);
      const scene = await prisma.scene.findUniqueOrThrow({
        where: { id: sceneId },
      });
      expect({
        name: res.body.name,
        entities: res.body.entities.map(
          (e: { entity: { slug: string } }) => e.entity.slug,
        ),
        sceneEvent: scene.timelineEventId,
      }).toEqual({
        name: "The Siege",
        entities: ["mira"],
        sceneEvent: event.body.id,
      });
    });

    it("reattaches timeline events to a restored era", async () => {
      const era = await call("post", "/timeline/eras", {
        name: "Age of Ash",
        startDate: 0,
        endDate: 100,
      }).expect(201);
      const event = await call("post", "/timeline", {
        name: "The Siege",
        date: "Year 12",
        sortOrder: 1,
        eraSlug: era.body.slug,
      }).expect(201);
      await call("delete", `/timeline/eras/${era.body.slug}`).expect(204);

      const entry = await latestEntry("Era", era.body.id);
      await undo(entry.id).expect(200);

      const restored = await prisma.timelineEvent.findUniqueOrThrow({
        where: { id: event.body.id },
      });
      expect(restored.eraId).toBe(era.body.id);
    });

    it("restores a deleted plotline with its plot points", async () => {
      const plotline = await call("post", "/storyboard/plotlines", {
        name: "Revenge",
      }).expect(201);
      await call("post", `/storyboard/plotlines/${plotline.body.slug}/points`, {
        title: "Betrayal",
        sequenceNumber: 1,
      }).expect(201);
      await call(
        "delete",
        `/storyboard/plotlines/${plotline.body.slug}`,
      ).expect(204);

      const entry = await latestEntry("Plotline", plotline.body.id);
      await undo(entry.id).expect(200);

      const res = await call(
        "get",
        `/storyboard/plotlines/${plotline.body.slug}`,
      ).expect(200);
      expect(
        res.body.plotPoints.map((p: { title: string }) => p.title),
      ).toEqual(["Betrayal"]);
    });

    it("restores a deleted work with its chapters, scenes and scene characters", async () => {
      const mira = await createCharacter("Mira");
      const { workSlug, sceneId } = await createScene("Opening", {
        title: "Dawn",
        content: "Mira woke.",
        povCharacterSlug: mira.slug,
      });
      const work = await call("get", `/storyboard/works/${workSlug}`).expect(
        200,
      );
      await call("delete", `/storyboard/works/${workSlug}`).expect(204);

      const entry = await latestEntry("Work", work.body.id);
      await undo(entry.id).expect(200);

      const scene = await prisma.scene.findUniqueOrThrow({
        where: { id: sceneId },
        include: { chapter: true, characters: true },
      });
      expect({
        chapter: scene.chapter.title,
        content: scene.content,
        characters: scene.characters.map((c) => ({
          entityId: c.entityId,
          isPov: c.isPov,
        })),
      }).toEqual({
        chapter: "Opening",
        content: "Mira woke.",
        characters: [{ entityId: mira.id, isPov: true }],
      });
    });

    it("removes a plot point when its creation is undone", async () => {
      const plotline = await call("post", "/storyboard/plotlines", {
        name: "Revenge",
      }).expect(201);
      const point = await call(
        "post",
        `/storyboard/plotlines/${plotline.body.slug}/points`,
        { title: "Betrayal" },
      ).expect(201);

      const entry = await latestEntry("PlotPoint", point.body.id);
      await undo(entry.id).expect(200);

      expect(
        await prisma.plotPoint.count({ where: { id: point.body.id } }),
      ).toBe(0);
    });

    it("restores the entities deleted along with an entity type", async () => {
      const type = await call("post", "/entity-types", {
        name: "Weapons",
      }).expect(201);
      const sword = await call("post", "/entities", {
        type: "ITEM",
        name: "Sunblade",
        item: { itemTypeId: type.body.id },
      }).expect(201);
      await call(
        "delete",
        `/entity-types/${type.body.slug}?entities=delete`,
      ).expect(204);

      const entry = await latestEntry("ItemType", type.body.id);
      await undo(entry.id).expect(200);

      const item = await prisma.item.findUniqueOrThrow({
        where: { entityId: sword.body.id },
        include: { entity: true },
      });
      expect({ name: item.entity.name, itemTypeId: item.itemTypeId }).toEqual({
        name: "Sunblade",
        itemTypeId: type.body.id,
      });
    });

    it("moves items back to a restored entity type that had moved them elsewhere", async () => {
      const weapons = await call("post", "/entity-types", {
        name: "Weapons",
      }).expect(201);
      const relics = await call("post", "/entity-types", {
        name: "Relics",
      }).expect(201);
      const sword = await call("post", "/entities", {
        type: "ITEM",
        name: "Sunblade",
        item: { itemTypeId: weapons.body.id },
      }).expect(201);
      await call(
        "delete",
        `/entity-types/${weapons.body.slug}?entities=move&to=${relics.body.slug}`,
      ).expect(204);

      const entry = await latestEntry("ItemType", weapons.body.id);
      await undo(entry.id).expect(200);

      const item = await prisma.item.findUniqueOrThrow({
        where: { entityId: sword.body.id },
      });
      expect(item.itemTypeId).toBe(weapons.body.id);
    });

    it("restores a deleted tag and its links", async () => {
      const mira = await createCharacter("Mira", { tags: ["rebel"] });
      await call("delete", "/tags/rebel").expect(204);
      const tag = await prisma.ledgerEntry.findFirstOrThrow({
        where: { projectId, targetModel: "Tag", operation: "DELETE" },
      });

      await undo(tag.id).expect(200);

      const res = await call("get", `/entities/${mira.slug}`).expect(200);
      expect(
        res.body.entityTags.map((t: { tag: { name: string } }) => t.tag.name),
      ).toEqual(["rebel"]);
    });

    it("restores the previous style guide", async () => {
      await call("put", "/style-guide", {
        tone: "Bleak",
        pov: "first",
      }).expect(200);
      await call("put", "/style-guide", { tone: "Hopeful" }).expect(200);
      const entry = await latestEntry("StyleGuide", projectId);

      await undo(entry.id).expect(200);

      const res = await call("get", "/style-guide").expect(200);
      expect({ tone: res.body.tone, pov: res.body.pov }).toEqual({
        tone: "Bleak",
        pov: "first",
      });
    });

    it("restores the previous custom field schema", async () => {
      await call("put", "/entity-schemas/location", {
        fieldSchema: [{ key: "climate", label: "Climate", type: "text" }],
      }).expect(200);
      await call("put", "/entity-schemas/location", {
        fieldSchema: [
          { key: "population", label: "Population", type: "number" },
        ],
      }).expect(200);
      const entry = await latestEntry("EntityFieldSchema", "LOCATION");

      await undo(entry.id).expect(200);

      const res = await call("get", "/entity-schemas/location").expect(200);
      expect(res.body).toEqual([
        { key: "climate", label: "Climate", type: "text" },
      ]);
    });

    it("restores a renamed project's name and slug", async () => {
      await call("patch", "", { name: "Renamed World" }).expect(200);
      const renamedSlug = "renamed-world";
      const res = await request(app.getHttpServer())
        .get(`/v1/projects/${renamedSlug}/history?targetModel=Project`)
        .set("Cookie", authCookie)
        .expect(200);

      await request(app.getHttpServer())
        .post(
          `/v1/projects/${renamedSlug}/history/${res.body.entries[0].id}/undo`,
        )
        .set("Cookie", authCookie)
        .set("x-csrf-token", csrfToken)
        .expect(200);

      const project = await prisma.project.findUniqueOrThrow({
        where: { id: projectId },
      });
      expect({ name: project.name, slug: project.slug }).toEqual({
        name: "Undo World",
        slug: projectSlug,
      });
    });
  });

  // ── History entries ─────────────────────────────────────────────────────

  describe("secret marks", () => {
    type SecretCase = {
      model: string;
      /** Creates the record and returns its id and the path it is patched at. */
      create: () => Promise<{ id: string; path: string }>;
      stored: (id: string) => Promise<{ secret: boolean }>;
    };
    const select = { secret: true } as const;
    const cases: SecretCase[] = [
      {
        model: "Entity",
        create: async () => {
          const mira = await createCharacter("Mira");
          return { id: mira.id, path: `/entities/${mira.slug}` };
        },
        stored: (id) =>
          prisma.entity.findUniqueOrThrow({ where: { id }, select }),
      },
      {
        model: "LoreArticle",
        create: async () => {
          const res = await call("post", "/lore", {
            title: "The Fall",
            content: "It began at dawn.",
          }).expect(201);
          return { id: res.body.id, path: `/lore/${res.body.slug}` };
        },
        stored: (id) =>
          prisma.loreArticle.findUniqueOrThrow({ where: { id }, select }),
      },
      {
        model: "TimelineEvent",
        create: async () => {
          const res = await call("post", "/timeline", {
            name: "The Siege",
            date: "Year 12",
          }).expect(201);
          return { id: res.body.id, path: `/timeline/${res.body.id}` };
        },
        stored: (id) =>
          prisma.timelineEvent.findUniqueOrThrow({ where: { id }, select }),
      },
      {
        model: "Era",
        create: async () => {
          const res = await call("post", "/timeline/eras", {
            name: "Age of Ash",
            startDate: 0,
            endDate: 100,
          }).expect(201);
          return { id: res.body.id, path: `/timeline/eras/${res.body.slug}` };
        },
        stored: (id) => prisma.era.findUniqueOrThrow({ where: { id }, select }),
      },
      {
        model: "Relationship",
        create: async () => {
          const mira = await createCharacter("Mira");
          const kael = await createCharacter("Kael");
          const res = await call("post", "/relationships", {
            sourceEntitySlug: mira.slug,
            targetEntitySlug: kael.slug,
            label: "Mentor of",
            targetLabel: "Mentored by",
          }).expect(201);
          return { id: res.body.id, path: `/relationships/${res.body.id}` };
        },
        stored: (id) =>
          prisma.relationship.findUniqueOrThrow({ where: { id }, select }),
      },
    ];

    it.each(cases)(
      "records marking a $model secret as one readable change, and undo makes it visible again",
      async ({ model, create, stored }) => {
        const record = await create();
        await call("patch", record.path, { secret: true }).expect(200);

        const res = await call(
          "get",
          `/history?targetModel=${model}&targetId=${record.id}`,
        ).expect(200);
        const entry = res.body.entries[0];
        expect({
          operation: entry.operation,
          summary: entry.summary,
          changes: entry.changes,
        }).toEqual({
          operation: "UPDATE",
          summary: "Marked as secret",
          changes: [
            {
              kind: "value",
              field: "secret",
              label: "Secret",
              summary: "Marked as secret",
              before: "No",
              after: "Yes",
            },
          ],
        });

        await undo(entry.id).expect(200);
        expect(await stored(record.id)).toEqual({ secret: false });
      },
    );
  });

  describe("history entries", () => {
    it("shows an update as readable before and after fields", async () => {
      const mira = await createCharacter("Mira", {
        summary: "A scout",
        tags: ["rebel"],
      });
      await call("patch", `/entities/${mira.slug}`, {
        summary: "A traitor",
        tags: ["turncoat"],
      }).expect(200);

      const res = await call(
        "get",
        `/history?targetModel=Entity&targetId=${mira.id}`,
      ).expect(200);
      const update = res.body.entries[0];

      expect({
        operation: update.operation,
        reversible: update.reversible,
        before: {
          summary: update.beforeData.summary,
          tags: update.beforeData.tags,
        },
        after: {
          summary: update.afterData.summary,
          tags: update.afterData.tags,
        },
        exposesRestoreData: "restoreData" in update,
      }).toEqual({
        operation: "UPDATE",
        reversible: true,
        before: { summary: "A scout", tags: ["rebel"] },
        after: { summary: "A traitor", tags: ["turncoat"] },
        exposesRestoreData: false,
      });
    });
  });
});
