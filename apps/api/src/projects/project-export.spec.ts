import { INestApplication, Logger } from "@nestjs/common";
import { TestingModule } from "@nestjs/testing";
import sharp from "sharp";
import request from "supertest";
import { EventEmitter } from "events";
import type { Response } from "express";
import {
  afterAll,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest";
import * as Y from "yjs";
import { COLLAB_FRAGMENT, COLLAB_SCHEMA_VERSION } from "@loreum/types";
import { STANDARD_CALENDAR } from "@loreum/references";
import type { Prisma } from "../../generated/prisma/client";
import { PrismaService } from "../prisma/prisma.service";
import { SharedRedis } from "../redis/shared-redis";
import {
  MAX_CONCURRENT_EXPORTS,
  MAX_FULL_EXPORT_STARTS,
  ProjectExportService,
} from "./project-export.service";
import {
  cleanDatabase,
  createAuthenticatedUser,
  createTestApp,
  giveSubscription,
} from "../test/helpers";
import { allowIncompleteEntries } from "../test/history-coverage";
import { blocksOf, paragraph, section } from "../test/shared-text";

interface Session {
  userId: string;
  cookie: string;
  csrfToken: string;
}

describe("Project export (integration)", () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let module: TestingModule;
  let owner: Session;
  let projectId: string;
  let imageId: string;

  beforeAll(async () => {
    ({ app, prisma, module } = await createTestApp());
  });

  afterAll(async () => {
    await cleanDatabase(prisma);
    await app.close();
  });

  async function signIn(email: string): Promise<Session> {
    const auth = await createAuthenticatedUser(prisma, module, { email });
    return {
      userId: auth.user.id,
      cookie: auth.cookie,
      csrfToken: auth.csrfToken,
    };
  }

  async function createProject(session: Session, name: string) {
    const res = await request(app.getHttpServer())
      .post("/v1/projects")
      .set("Cookie", session.cookie)
      .set("x-csrf-token", session.csrfToken)
      .send({ name })
      .expect(201);
    return res.body as { id: string; slug: string };
  }

  const COMPLETED_TODAY =
    "One completed full export of a project is allowed per day, and this project has had one. Pass the cursor from your last export as since to get what changed; incremental exports are not limited this way.";

  /**
   * Waits until a full export's completion is recorded. The API records it
   * once the response has gone out, which a client can see first.
   */
  async function completionRecorded(id = projectId) {
    const redis = app.get(SharedRedis);
    await vi.waitFor(async () =>
      expect(await redis.exists(`export:full:${id}`)).toBe(1),
    );
  }

  /**
   * Clears a project's full export limits, as the next day would, after its
   * last full export completed.
   */
  async function nextDay(id = projectId) {
    await completionRecorded(id);
    await app
      .get(SharedRedis)
      .del(`export:full:${id}`, `export:full-starts:${id}`);
  }

  function exportOf(slug: string, headers: Record<string, string> = {}) {
    return request(app.getHttpServer())
      .get(`/v1/projects/${slug}/export`)
      .set("Cookie", owner.cookie)
      .set(headers);
  }

  /**
   * A write that records its history entry, stamped ten minutes ago, and
   * stays open until `commit` is called: Leia and Luke's relationship
   * becomes "sibling".
   */
  async function holdRelationshipEdit() {
    allowIncompleteEntries();
    let commit!: () => void;
    const held = new Promise<void>((resolve) => (commit = resolve));
    let written!: () => void;
    const ready = new Promise<void>((resolve) => (written = resolve));
    const transaction = prisma.$transaction(
      async (tx) => {
        const relationship = await tx.relationship.findFirstOrThrow({
          where: { projectId },
        });
        await tx.relationship.update({
          where: { id: relationship.id },
          data: { label: "sibling" },
        });
        await tx.ledgerEntry.create({
          data: {
            projectId,
            operation: "UPDATE",
            targetModel: "Relationship",
            targetId: relationship.id,
            actorType: "user",
            actorId: owner.userId,
            createdAt: new Date(Date.now() - 10 * 60_000),
          },
        });
        written();
        await held;
        return relationship;
      },
      { timeout: 30_000 },
    );
    await ready;
    return { commit: () => (commit(), transaction) };
  }

  beforeEach(async () => {
    await cleanDatabase(prisma);
    owner = await signIn("owner@example.com");
    const project = await createProject(owner, "Yavin World");
    projectId = project.id;

    const png = await sharp({
      create: { width: 8, height: 8, channels: 3, background: "#3366cc" },
    })
      .png()
      .toBuffer();
    const upload = await request(app.getHttpServer())
      .post("/v1/projects/yavin-world/images")
      .set("Cookie", owner.cookie)
      .set("x-csrf-token", owner.csrfToken)
      .attach("file", png, {
        filename: "luke.png",
        contentType: "application/octet-stream",
      })
      .expect(201);
    imageId = upload.body.id;

    const luke = await prisma.entity.create({
      data: {
        projectId,
        type: "CHARACTER",
        name: "Luke Skywalker",
        slug: "luke-skywalker",
        secrets: "Vader's son",
        character: { create: {} },
        names: { create: { name: "Farm Boy", position: 0 } },
        statuses: { create: { status: "Alive", position: 0 } },
        gallery: { create: { imageId, position: 0, isProfile: true } },
      },
    });
    const leia = await prisma.entity.create({
      data: {
        projectId,
        type: "CHARACTER",
        name: "Leia Organa",
        slug: "leia-organa",
        character: { create: {} },
      },
    });
    await prisma.relationship.create({
      data: {
        projectId,
        sourceEntityId: luke.id,
        targetEntityId: leia.id,
        label: "twin",
      },
    });
    await prisma.era.create({
      data: {
        projectId,
        name: "Imperial Era",
        slug: "imperial-era",
        startDate: 0,
        endDate: 10,
      },
    });
    await prisma.timelineEvent.create({
      data: {
        projectId,
        name: "Battle of Yavin",
        date: "0",
        sortOrder: 0,
      },
    });
    await prisma.loreArticle.create({
      data: {
        projectId,
        title: "The Force",
        slug: "the-force",
        content: "An energy field.",
      },
    });
    await prisma.tag.create({ data: { projectId, name: "jedi" } });
    const work = await prisma.work.create({
      data: {
        projectId,
        title: "A New Hope",
        slug: "a-new-hope",
        format: "FILM",
        chronologicalOrder: 1,
        releaseOrder: 1,
      },
    });
    const chapter = await prisma.chapter.create({
      data: {
        projectId,
        workId: work.id,
        title: "Tatooine",
        sequenceNumber: 1,
      },
    });
    await prisma.scene.create({
      data: {
        projectId,
        chapterId: chapter.id,
        sequenceNumber: 1,
        title: "Droids",
      },
    });
  });

  it("returns every kind of record in the project, including secrets and the image list", async () => {
    const { storageKey } = await prisma.image.findUniqueOrThrow({
      where: { id: imageId },
    });
    const res = await exportOf("yavin-world").expect(200);

    expect(Object.keys(res.body).sort()).toEqual(
      [
        "format",
        "version",
        "containsSecrets",
        "exportedAt",
        "since",
        "cursor",
        "project",
        "entities",
        "itemTypes",
        "fieldExportNames",
        "entityFieldSchemas",
        "builtInTypeAppearances",
        "relationships",
        "treeLayouts",
        "eras",
        "timelineEvents",
        "loreCategories",
        "loreArticles",
        "tags",
        "plotlines",
        "plotStructures",
        "plotPoints",
        "works",
        "chapters",
        "scenes",
        "scriptTracks",
        "storyFacts",
        "storyFactUses",
        "quests",
        "conversations",
        "maps",
        "comments",
        "knowledgeGrants",
        "memberNotes",
        "unsavedTexts",
        "images",
        "imageLinksExpireAt",
      ].sort(),
    );
    expect(res.body).toMatchObject({
      format: "loreum-export",
      version: 1,
      project: { id: projectId, slug: "yavin-world" },
    });
    expect(
      res.body.entities.map((e: { name: string }) => e.name).sort(),
    ).toEqual(["Leia Organa", "Luke Skywalker"]);

    const luke = res.body.entities.find(
      (e: { slug: string }) => e.slug === "luke-skywalker",
    );
    expect(luke).toMatchObject({
      secrets: "Vader's son",
      names: [{ name: "Farm Boy" }],
      statuses: [{ status: "Alive" }],
      gallery: [{ projectId, imageId, isProfile: true }],
    });
    expect(luke.character).toBeTruthy();

    expect(res.body.relationships).toMatchObject([{ label: "twin" }]);
    expect(res.body.eras).toMatchObject([{ slug: "imperial-era" }]);
    expect(res.body.timelineEvents).toMatchObject([
      { name: "Battle of Yavin" },
    ]);
    expect(res.body.loreArticles).toMatchObject([{ slug: "the-force" }]);
    expect(res.body.tags).toMatchObject([{ name: "jedi" }]);
    expect(res.body.works).toMatchObject([
      { slug: "a-new-hope", format: "FILM" },
    ]);
    // Exported as stored, with the world copy that API responses leave out.
    expect(res.body.chapters).toMatchObject([{ projectId, title: "Tatooine" }]);
    expect(res.body.scenes).toMatchObject([{ projectId, title: "Droids" }]);
    expect(res.body.images).toEqual([
      {
        id: imageId,
        contentType: "image/png",
        byteSize: expect.any(Number),
        width: 8,
        height: 8,
        createdAt: expect.any(String),
        url: expect.stringMatching(new RegExp(`/v1/images/${imageId}$`)),
        files: [
          {
            variant: "original",
            contentType: "image/png",
            byteSize: expect.any(Number),
            width: 8,
            height: 8,
            etag: `"${imageId}"`,
            // Its value is checked in image-sha256.spec.ts.
            sha256: expect.stringMatching(/^[0-9a-f]{64}$/),
            downloadUrl: `https://storage.test/${storageKey}?X-Amz-Expires=3600&X-Amz-Signature=test`,
          },
        ],
      },
    ]);
  });

  describe("of texts that are written together", () => {
    const stateOf = (...blocks: Y.XmlElement[]) => {
      const document = new Y.Doc();
      document.getXmlFragment(COLLAB_FRAGMENT).insert(0, blocks);
      return new Uint8Array(Y.encodeStateAsUpdate(document));
    };

    const leia = () =>
      prisma.entity.findFirstOrThrow({
        where: { projectId, slug: "leia-organa" },
      });

    const storeText = async (
      field: string,
      data: Partial<Prisma.TextDocumentUncheckedCreateInput> = {},
    ) =>
      prisma.textDocument.create({
        data: {
          projectId,
          model: "Entity",
          targetId: (await leia()).id,
          field,
          epoch: "one",
          schemaVersion: COLLAB_SCHEMA_VERSION,
          tables: true,
          state: stateOf(paragraph("Saved.")),
          syncedText: "Saved.",
          syncedSections: [],
          ...data,
        },
      });

    it("sends the words that authors were told are kept but not saved, with the shared document", async () => {
      const kept = await storeText("notes", {
        state: stateOf(),
        unsavedState: stateOf(
          paragraph("Kept words."),
          section("heir".padEnd(24, "0"), "There is an heir."),
        ),
        unsavedReason: "too_long",
        unsavedMessage: "A text can have at most 100,000 characters.",
      });
      await storeText("backstory");

      const { body } = await exportOf("yavin-world").expect(200);

      expect(body.unsavedTexts).toEqual([
        {
          id: kept.id,
          model: "Entity",
          recordId: kept.targetId,
          field: "notes",
          reason: "too_long",
          message: "A text can have at most 100,000 characters.",
          text: "Kept words.\n\nThere is an heir.",
          state: expect.any(String),
        },
      ]);
      const document = new Y.Doc();
      Y.applyUpdate(
        document,
        Buffer.from(body.unsavedTexts[0].state as string, "base64"),
      );
      expect(blocksOf(document)).toEqual(["Kept words.", "There is an heir."]);
    });

    it("answers with a new ETag once other words are kept", async () => {
      const kept = await storeText("notes", {
        unsavedState: stateOf(paragraph("One.")),
      });
      const { etag } = (await exportOf("yavin-world").expect(200)).headers;
      await nextDay();
      await prisma.textDocument.update({
        where: { id: kept.id },
        data: { unsavedState: stateOf(paragraph("Two.")) },
      });

      await exportOf("yavin-world", { "If-None-Match": etag! }).expect(200);
    });

    it("leaves out a removed section whose readers are still remembered", async () => {
      await prisma.removedSection.create({
        data: {
          id: "heir".padEnd(24, "0"),
          projectId,
          model: "Entity",
          recordId: (await leia()).id,
          body: "There is an heir.",
          grants: [],
        },
      });

      const { text } = await exportOf("yavin-world").expect(200);

      expect(text).not.toContain("There is an heir.");
    });
  });

  it("leaves out other projects, including the owner's own", async () => {
    const other = await createProject(owner, "Other World");
    await prisma.entity.create({
      data: {
        projectId: other.id,
        type: "CHARACTER",
        name: "Stranger",
        slug: "stranger",
        character: { create: {} },
      },
    });

    const res = await exportOf("yavin-world").expect(200);

    expect(
      res.body.entities.map((e: { name: string }) => e.name).sort(),
    ).toEqual(["Leia Organa", "Luke Skywalker"]);
  });

  it("answers 304 to an unchanged export and a new ETag after an edit", async () => {
    const first = await exportOf("yavin-world").expect(200);
    const etag = first.headers.etag as string;
    expect(etag).toBeTruthy();

    const again = await exportOf("yavin-world", {
      "If-None-Match": etag,
    }).expect(304);
    expect(again.text).toBe("");

    await prisma.entity.update({
      where: { projectId_slug: { projectId, slug: "leia-organa" } },
      data: { summary: "Princess of Alderaan" },
    });
    await nextDay();
    const changed = await exportOf("yavin-world", {
      "If-None-Match": etag,
    }).expect(200);
    expect(changed.headers.etag).not.toBe(etag);
  });

  it("answers a conditional export with 200 once a condition was read from words", async () => {
    const { id: conversationId } = await prisma.conversation.create({
      data: { projectId, name: "Talk", slug: "talk" },
    });
    const line = await prisma.conversationLine.create({
      data: {
        id: "talkline0000000000000",
        projectId,
        conversationId,
        kind: "LINE",
        text: "Hello.",
        sortOrder: 0,
      },
    });
    const fact = await prisma.storyFact.create({
      data: {
        projectId,
        name: "Has the key",
        nameKey: "has the key",
        exportKey: "has the key",
      },
    });
    const first = await exportOf("yavin-world").expect(200);
    // As the database does for the previous release, without a history entry.
    await prisma.storyFactUse.create({
      data: {
        projectId,
        factId: fact.id,
        operator: "EQUALS",
        value: "true",
        lineId: line.id,
      },
    });
    await nextDay();

    const again = await exportOf("yavin-world", {
      "If-None-Match": first.headers.etag as string,
    }).expect(200);

    expect(again.body.storyFactUses).toMatchObject([{ factId: fact.id }]);
  });

  it("answers a conditional export with 200 once resized copies of an image are stored", async () => {
    const first = await exportOf("yavin-world").expect(200);
    // As the variant backfill stores a copy, without a history entry.
    await prisma.imageVariant.create({
      data: {
        imageId,
        width: 160,
        storageKey: `variants/${imageId}/w160.webp`,
        byteSize: 42,
      },
    });
    await nextDay();

    const again = await exportOf("yavin-world", {
      "If-None-Match": first.headers.etag as string,
    }).expect(200);

    expect(
      again.body.images[0].files.map((f: { variant: string }) => f.variant),
    ).toEqual(["original", "w160"]);
  });

  it("answers a conditional full export with 200 after a change that committed late", async () => {
    const edit = await holdRelationshipEdit();
    const first = await exportOf("yavin-world").expect(200);
    const relationship = await edit.commit();
    await nextDay();

    const again = await exportOf("yavin-world", {
      "If-None-Match": first.headers.etag as string,
    }).expect(200);

    expect(first.body.relationships).toMatchObject([
      { id: relationship.id, label: "twin" },
    ]);
    expect(again.body.relationships).toMatchObject([
      { id: relationship.id, label: "sibling" },
    ]);
  });

  describe("incremental export", () => {
    const entities = `/v1/projects/yavin-world/entities`;
    const send = (
      method: "post" | "patch" | "delete",
      path: string,
      body?: object,
    ) =>
      request(app.getHttpServer())
        [method](path)
        .set("Cookie", owner.cookie)
        .set("x-csrf-token", owner.csrfToken)
        .send(body);
    const ids = (rows: { id: string }[]) => rows.map((row) => row.id);

    it("sends only the records changed since the cursor, and lists the deleted ones", async () => {
      const wedge = (
        await send("post", entities, {
          type: "CHARACTER",
          name: "Wedge",
        }).expect(201)
      ).body;
      const full = await exportOf("yavin-world").expect(200);
      expect(full.body.since).toBeNull();
      const leia = full.body.entities.find(
        (e: { slug: string }) => e.slug === "leia-organa",
      );

      await send("patch", `${entities}/leia-organa`, {
        summary: "Princess of Alderaan",
      }).expect(200);
      const han = (
        await send("post", entities, {
          type: "CHARACTER",
          name: "Han Solo",
        }).expect(201)
      ).body;
      await send("delete", `${entities}/wedge`).expect(204);

      const changes = await request(app.getHttpServer())
        .get(`/v1/projects/yavin-world/export`)
        .query({ since: full.body.cursor })
        .set("Cookie", owner.cookie)
        .expect(200);

      expect(changes.body.since).toBe(full.body.cursor);
      expect(ids(changes.body.entities)).toEqual([leia.id, han.id].sort());
      expect(
        changes.body.entities.find((e: { id: string }) => e.id === leia.id)
          .summary,
      ).toBe("Princess of Alderaan");
      expect(changes.body.deleted).toEqual([
        { type: "entities", id: wedge.id },
      ]);
      for (const key of [
        "relationships",
        "eras",
        "timelineEvents",
        "loreArticles",
        "tags",
        "works",
        "chapters",
        "scenes",
      ]) {
        expect(changes.body[key]).toEqual([]);
      }
      // Small tables and the image list are always whole.
      expect(changes.body.project.id).toBe(projectId);
      expect(ids(changes.body.images)).toEqual([imageId]);
      expect(changes.body.cursor).not.toBe(full.body.cursor);
    });

    describe("applied by a client to its last full export", () => {
      // The arrays an incremental export trims to changes; the rest come whole.
      const CHANGING = [
        "entities",
        "relationships",
        "eras",
        "timelineEvents",
        "loreCategories",
        "loreArticles",
        "tags",
        "plotlines",
        "plotStructures",
        "plotPoints",
        "works",
        "chapters",
        "scenes",
        "quests",
        "conversations",
        "scriptTracks",
      ];
      const WHOLE = [
        "project",
        "itemTypes",
        "fieldExportNames",
        "entityFieldSchemas",
        "builtInTypeAppearances",
        "storyFacts",
        "storyFactUses",
        "maps",
        "comments",
        "memberNotes",
        "unsavedTexts",
        "images",
      ];
      type Body = Record<string, unknown>;
      type Row = { id: string };

      /** What a backup job does: upsert changed records, drop deleted ones. */
      function apply(base: Body, changes: Body): Body {
        const result: Body = {};
        const deleted = changes.deleted as { type: string; id: string }[];
        for (const key of CHANGING) {
          const rows = new Map(
            (base[key] as Row[]).map((row) => [row.id, row]),
          );
          for (const row of changes[key] as Row[]) rows.set(row.id, row);
          for (const gone of deleted.filter((d) => d.type === key)) {
            rows.delete(gone.id);
          }
          result[key] = [...rows.values()].sort((a, b) =>
            a.id < b.id ? -1 : 1,
          );
        }
        for (const key of WHOLE) result[key] = changes[key];
        return result;
      }

      function content(body: Body): Body {
        return Object.fromEntries(
          [...CHANGING, ...WHOLE].map((key) => [key, body[key]]),
        );
      }

      async function syncAfter(change: () => Promise<void>) {
        const before = await exportOf("yavin-world").expect(200);
        await change();
        const changes = await exportOf("yavin-world")
          .query({ since: before.body.cursor })
          .expect(200);
        await nextDay();
        const now = await exportOf("yavin-world").expect(200);
        return { applied: apply(before.body, changes.body), now: now.body };
      }

      async function linkLuke() {
        const luke = await prisma.entity.findUniqueOrThrow({
          where: { projectId_slug: { projectId, slug: "luke-skywalker" } },
        });
        const event = await prisma.timelineEvent.findFirstOrThrow({
          where: { projectId },
        });
        const article = await prisma.loreArticle.findFirstOrThrow({
          where: { projectId },
        });
        const tag = await prisma.tag.findFirstOrThrow({ where: { projectId } });
        const scene = await prisma.scene.findFirstOrThrow({
          where: { chapter: { work: { projectId } } },
        });
        const plotline = await prisma.plotline.create({
          data: { projectId, name: "Rebellion", slug: "rebellion" },
        });
        const point = await prisma.plotPoint.create({
          data: {
            projectId,
            plotlineId: plotline.id,
            sequenceNumber: 1,
            title: "Trench run",
          },
        });
        await prisma.timelineEventEntity.create({
          data: { projectId, timelineEventId: event.id, entityId: luke.id },
        });
        await prisma.loreArticleEntity.create({
          data: { projectId, loreArticleId: article.id, entityId: luke.id },
        });
        await prisma.loreArticleTag.create({
          data: { projectId, loreArticleId: article.id, tagId: tag.id },
        });
        await prisma.entityTag.create({
          data: { projectId, entityId: luke.id, tagId: tag.id },
        });
        await prisma.sceneCharacter.create({
          data: { projectId, sceneId: scene.id, entityId: luke.id },
        });
        await prisma.plotPointEntity.create({
          data: { projectId, plotPointId: point.id, entityId: luke.id },
        });
        await prisma.relationship.updateMany({
          where: { projectId },
          data: { startEventId: event.id, endEventId: event.id },
        });
        return { event };
      }

      it("matches a fresh export after an entity with links is deleted", async () => {
        await linkLuke();

        const { applied, now } = await syncAfter(async () => {
          await send("delete", `${entities}/luke-skywalker`).expect(204);
        });

        expect(applied).toEqual(content(now));
      });

      it("exports a map's layers and regions, and matches a fresh export after a region's place is deleted and after the delete is undone", async () => {
        const map = await prisma.map.create({
          data: {
            projectId,
            name: "Moons",
            slug: "moons",
            imageId,
            width: 3,
            height: 2,
          },
        });
        const layer = await prisma.mapLayer.create({
          data: {
            projectId,
            mapId: map.id,
            name: "Bases",
            sortOrder: 0,
            secret: true,
          },
        });
        const base = (
          await send("post", entities, {
            type: "LOCATION",
            name: "Great Temple",
          }).expect(201)
        ).body;
        const region = await prisma.mapRegion.create({
          data: {
            projectId,
            mapId: map.id,
            layerId: layer.id,
            entityId: base.id,
            name: "Temple grounds",
            color: "green",
          },
        });
        const event = await prisma.timelineEvent.findFirstOrThrow({
          where: { projectId },
        });
        const points = [
          { x: 0, y: 0 },
          { x: 0.1 + 0.2, y: 0 },
          { x: 1, y: 1 / 3 },
        ];
        await prisma.mapRegionShape.createMany({
          data: [
            { position: 0, points, fromTimelineStart: true },
            { position: 1, points: [], startEventId: event.id },
          ].map((shape) => ({
            ...shape,
            projectId,
            mapId: map.id,
            regionId: region.id,
          })),
        });
        const mapOf = (body: Body) =>
          (body.maps as { id: string }[]).find(({ id }) => id === map.id);

        const deleted = await syncAfter(async () => {
          await send("delete", `${entities}/great-temple`).expect(204);
        });
        expect(deleted.applied).toEqual(content(deleted.now));
        expect(mapOf(deleted.now)).toMatchObject({
          layers: [{ id: layer.id, name: "Bases", secret: true }],
          regions: [
            {
              name: "Temple grounds",
              layerId: layer.id,
              entityId: null,
              shapes: [
                { points, fromTimelineStart: true, startEventId: null },
                {
                  points: [],
                  fromTimelineStart: false,
                  startEventId: event.id,
                },
              ],
            },
          ],
        });
        await nextDay();
        const entry = await prisma.ledgerEntry.findFirstOrThrow({
          where: { projectId, operation: "DELETE" },
        });

        const undone = await syncAfter(async () => {
          await send(
            "post",
            `/v1/projects/yavin-world/history/${entry.id}/undo`,
          ).expect(200);
        });

        expect(undone.applied).toEqual(content(undone.now));
        expect(mapOf(undone.now)).toMatchObject({
          regions: [{ layerId: layer.id, entityId: base.id }],
        });
        await nextDay();

        const eventDeleted = await syncAfter(async () => {
          await send(
            "delete",
            `/v1/projects/yavin-world/timeline/${event.id}`,
          ).expect(204);
        });

        expect(eventDeleted.applied).toEqual(content(eventDeleted.now));
        expect(mapOf(eventDeleted.now)).toMatchObject({
          regions: [
            {
              shapes: [
                { points },
                { startEventId: null, startDetachedEventId: event.id },
              ],
            },
          ],
        });
      });

      it("matches a fresh export after a tag is deleted", async () => {
        await linkLuke();

        const { applied, now } = await syncAfter(async () => {
          await send("delete", `/v1/projects/yavin-world/tags/jedi`).expect(
            204,
          );
        });

        expect(applied).toEqual(content(now));
      });

      it("matches a fresh export after an event that relationships start and end at is deleted", async () => {
        const { event } = await linkLuke();

        const { applied, now } = await syncAfter(async () => {
          await send(
            "delete",
            `/v1/projects/yavin-world/timeline/${event.id}`,
          ).expect(204);
        });

        expect(applied).toEqual(content(now));
      });

      it("matches a fresh export after the event and era a lore article is about are deleted", async () => {
        const event = await prisma.timelineEvent.findFirstOrThrow({
          where: { projectId },
        });
        const era = await prisma.era.findFirstOrThrow({ where: { projectId } });
        const article = await prisma.loreArticle.update({
          where: { projectId_slug: { projectId, slug: "the-force" } },
          data: { timelineEventId: event.id, eraId: era.id },
        });

        const { applied, now } = await syncAfter(async () => {
          await send(
            "delete",
            `/v1/projects/yavin-world/timeline/${event.id}`,
          ).expect(204);
          await send(
            "delete",
            "/v1/projects/yavin-world/timeline/eras/imperial-era",
          ).expect(204);
        });

        expect(applied).toEqual(content(now));
        expect(now.loreArticles).toMatchObject([
          { id: article.id, timelineEventId: null, eraId: null },
        ]);
      });

      it("matches a fresh export after a plotline that a scene lists besides its main one is deleted", async () => {
        const scene = await prisma.scene.findFirstOrThrow({
          where: { chapter: { work: { projectId } } },
        });
        const [main, other] = await Promise.all(
          ["Rebellion", "Empire"].map((name) =>
            prisma.plotline.create({
              data: { projectId, name, slug: name.toLowerCase() },
            }),
          ),
        );
        const [tatooine, dagobah] = await Promise.all(
          ["Tatooine", "Dagobah"].map((name) =>
            prisma.entity.create({
              data: {
                projectId,
                type: "LOCATION",
                name,
                slug: name.toLowerCase(),
                location: { create: {} },
              },
            }),
          ),
        );
        await prisma.scene.update({
          where: { id: scene.id },
          data: {
            plotlineId: main!.id,
            locationId: tatooine!.id,
            arcs: { create: { plotlineId: other!.id, position: 0 } },
            settings: { create: { entityId: dagobah!.id, position: 0 } },
          },
        });

        const { applied, now } = await syncAfter(async () => {
          await send(
            "delete",
            "/v1/projects/yavin-world/storyboard/plotlines/empire",
          ).expect(204);
        });

        expect(applied).toEqual(content(now));
        expect(now.scenes).toMatchObject([
          {
            id: scene.id,
            plotlineId: main!.id,
            locationId: tatooine!.id,
            arcs: [],
            settings: [{ entityId: dagobah!.id, position: 0 }],
          },
        ]);
      });

      describe("in a world with plot structures", () => {
        const STORYBOARD = "/v1/projects/yavin-world/storyboard";
        let structureId: string;

        beforeEach(async () => {
          await send("post", `${STORYBOARD}/plotlines`, {
            name: "Rebellion",
            builtInStructure: "HEROS_JOURNEY",
          }).expect(201);
          const saved = await send("post", `${STORYBOARD}/structures`, {
            name: "Rescue",
            plotlineSlug: "rebellion",
          }).expect(201);
          structureId = saved.body.id;
        });

        it("exports the structure's beats, and what a plotline copied from one", async () => {
          const { body } = await exportOf("yavin-world").expect(200);

          expect(body.plotStructures).toEqual([
            {
              id: structureId,
              projectId,
              name: "Rescue",
              description: null,
              beats: expect.any(Array),
              createdAt: expect.any(String),
              updatedAt: expect.any(String),
            },
          ]);
          expect(body.plotStructures[0].beats).toHaveLength(12);
          expect(body.plotlines).toMatchObject([
            { name: "Rebellion", structureName: "Hero's Journey" },
          ]);
          expect(body.plotPoints).toHaveLength(12);
          expect(body.plotPoints).toContainEqual(
            expect.objectContaining({
              title: "Ordeal",
              label: "Ordeal",
              guidance: expect.stringContaining("greatest fear"),
              targetPosition: null,
            }),
          );
        });

        it("matches a fresh export after a structure is edited and another plotline starts from it", async () => {
          const { applied, now } = await syncAfter(async () => {
            await send("patch", `${STORYBOARD}/structures/${structureId}`, {
              beats: [{ name: "Capture", targetPosition: 0.25 }],
            }).expect(200);
            await send("post", `${STORYBOARD}/plotlines`, {
              name: "Escape",
              structureId,
            }).expect(201);
          });

          expect(applied).toEqual(content(now));
          expect(now.plotPoints).toHaveLength(13);
        });

        it("matches a fresh export after a structure is deleted, and after the delete is undone", async () => {
          const deleted = await syncAfter(async () => {
            await send(
              "delete",
              `${STORYBOARD}/structures/${structureId}`,
            ).expect(204);
          });
          expect(deleted.applied).toEqual(content(deleted.now));
          expect(deleted.now.plotStructures).toEqual([]);
          await nextDay();
          const entry = await prisma.ledgerEntry.findFirstOrThrow({
            where: { projectId, operation: "DELETE" },
          });

          const undone = await syncAfter(async () => {
            await send(
              "post",
              `/v1/projects/yavin-world/history/${entry.id}/undo`,
            ).expect(200);
          });

          expect(undone.applied).toEqual(content(undone.now));
          expect(undone.now.plotStructures).toMatchObject([
            { id: structureId, name: "Rescue" },
          ]);
        });
      });

      it("matches a fresh export after an entity delete is undone", async () => {
        await linkLuke();
        await send("delete", `${entities}/luke-skywalker`).expect(204);
        const deletion = await prisma.ledgerEntry.findFirstOrThrow({
          where: { projectId, operation: "DELETE", targetModel: "Entity" },
        });

        const { applied, now } = await syncAfter(async () => {
          await send(
            "post",
            `/v1/projects/yavin-world/history/${deletion.id}/undo`,
          ).expect(200);
        });

        expect(applied).toEqual(content(now));
        expect(now.relationships).toHaveLength(1);
      });

      describe("in a world with a quest and a conversation", () => {
        let luke: { id: string };
        let leia: { id: string };

        /** Luke gives the quest and speaks; Leia is only on a card. */
        beforeEach(async () => {
          const bySlug = (slug: string) =>
            prisma.entity.findUniqueOrThrow({
              where: { projectId_slug: { projectId, slug } },
            });
          luke = await bySlug("luke-skywalker");
          leia = await bySlug("leia-organa");
          const chapter = await prisma.chapter.findFirstOrThrow({
            where: { projectId },
          });
          const event = await prisma.timelineEvent.findFirstOrThrow({
            where: { projectId },
          });
          const conversation = await prisma.conversation.create({
            data: { projectId, name: "Briefing", slug: "briefing" },
          });
          await prisma.conversationLine.create({
            data: {
              id: "linebriefing00000000",
              projectId,
              conversationId: conversation.id,
              kind: "LINE",
              text: "Ready?",
              speakerId: luke.id,
            },
          });
          const quest = await prisma.quest.create({
            data: {
              projectId,
              name: "Trench Run",
              slug: "trench-run",
              giverId: luke.id,
              chapterId: chapter.id,
            },
          });
          await prisma.questNode.createMany({
            data: [
              {
                id: "cardlaunch0000000000",
                projectId,
                questId: quest.id,
                kind: "STEP",
                title: "Launch",
                x: 0,
                y: 0,
                timelineEventId: event.id,
              },
              {
                id: "cardbriefing00000000",
                projectId,
                questId: quest.id,
                kind: "CONVERSATION",
                conversationId: conversation.id,
                x: 0,
                y: 200,
              },
            ],
          });
          await prisma.questNodeCharacter.create({
            data: {
              projectId,
              nodeId: "cardlaunch0000000000",
              entityId: leia.id,
            },
          });
          await prisma.questPath.create({
            data: {
              id: "pathlaunch0000000000",
              projectId,
              questId: quest.id,
              fromNodeId: "cardlaunch0000000000",
              toNodeId: "cardbriefing00000000",
              points: [{ x: 120, y: 40 }],
            },
          });
        });

        it("exports the quest with its flowchart and the conversation with its lines", async () => {
          const res = await exportOf("yavin-world").expect(200);

          expect(res.body.quests).toMatchObject([
            {
              projectId,
              slug: "trench-run",
              giverId: luke.id,
              nodes: [
                { kind: "CONVERSATION" },
                { title: "Launch", characters: [{ entityId: leia.id }] },
              ],
              paths: [
                { id: "pathlaunch0000000000", points: [{ x: 120, y: 40 }] },
              ],
            },
          ]);
          expect(res.body.conversations).toMatchObject([
            { slug: "briefing", lines: [{ text: "Ready?" }] },
          ]);
        });

        it.each([
          ["a quest giver and speaker", "/entities/luke-skywalker"],
          ["a character on a card", "/entities/leia-organa"],
          ["the work a quest is a part of", "/storyboard/works/a-new-hope"],
        ])(
          "matches a fresh export after %s is deleted, and after the delete is undone",
          async (_what, path) => {
            const deleted = await syncAfter(async () => {
              await send("delete", `/v1/projects/yavin-world${path}`).expect(
                204,
              );
            });
            expect(deleted.applied).toEqual(content(deleted.now));
            await nextDay();
            const entry = await prisma.ledgerEntry.findFirstOrThrow({
              where: { projectId, operation: "DELETE" },
            });

            const undone = await syncAfter(async () => {
              await send(
                "post",
                `/v1/projects/yavin-world/history/${entry.id}/undo`,
              ).expect(200);
            });

            expect(undone.applied).toEqual(content(undone.now));
          },
        );
      });

      const tagNames = (body: Body) =>
        (body.tags as { name: string }[]).map((tag) => tag.name).sort();

      it("matches a fresh export after an entity edit adds a tag that did not exist yet", async () => {
        const { applied, now } = await syncAfter(async () => {
          await send("patch", `${entities}/leia-organa`, {
            tags: ["rebel"],
          }).expect(200);
        });

        expect(applied).toEqual(content(now));
        expect(tagNames(now)).toEqual(["jedi", "rebel"]);
      });

      it("matches a fresh export after a lore article edit adds a tag that did not exist yet", async () => {
        const { applied, now } = await syncAfter(async () => {
          await send("patch", "/v1/projects/yavin-world/lore/the-force", {
            tags: ["mysticism"],
          }).expect(200);
        });

        expect(applied).toEqual(content(now));
        expect(tagNames(now)).toEqual(["jedi", "mysticism"]);
      });

      it("matches a fresh export after a story cutoff is saved in a world with other names stored without an address", async () => {
        // The fixture's "Farm Boy" name was written without a slug, as names
        // saved before names had slugs were.
        const { applied, now } = await syncAfter(async () => {
          await request(app.getHttpServer())
            .put("/v1/projects/yavin-world/timeline-config")
            .set("Cookie", owner.cookie)
            .set("x-csrf-token", owner.csrfToken)
            .send({ publicUntil: { date: "0020-01-01" } })
            .expect(200);
        });

        expect(applied).toEqual(content(now));
      });
    });

    it("answers a repeated conditional incremental export with a change that committed late, not 304", async () => {
      const full = await exportOf("yavin-world").expect(200);
      const edit = await holdRelationshipEdit();
      await send("post", entities, {
        type: "CHARACTER",
        name: "Han Solo",
      }).expect(201);
      const first = await exportOf("yavin-world")
        .query({ since: full.body.cursor })
        .expect(200);
      const relationship = await edit.commit();

      const repeated = await exportOf("yavin-world", {
        "If-None-Match": first.headers.etag as string,
      })
        .query({ since: full.body.cursor })
        .expect(200);

      expect(first.body.relationships).toEqual([]);
      expect(repeated.body.relationships).toMatchObject([
        { id: relationship.id, label: "sibling" },
      ]);
    });

    it("includes a change whose transaction was still open during the previous export, however old its timestamp", async () => {
      allowIncompleteEntries();
      let commit!: () => void;
      const held = new Promise<void>((resolve) => (commit = resolve));
      let written!: () => void;
      const ready = new Promise<void>((resolve) => (written = resolve));
      // A long write: it records its history entry, stamped ten minutes
      // ago, and stays open while an export reads.
      const transaction = prisma.$transaction(
        async (tx) => {
          const wedge = await tx.entity.create({
            data: {
              projectId,
              type: "CHARACTER",
              name: "Wedge Antilles",
              slug: "wedge-antilles",
              character: { create: {} },
            },
          });
          await tx.ledgerEntry.create({
            data: {
              projectId,
              operation: "CREATE",
              targetModel: "Entity",
              targetId: wedge.id,
              actorType: "user",
              actorId: owner.userId,
              createdAt: new Date(Date.now() - 10 * 60_000),
            },
          });
          written();
          await held;
          return wedge;
        },
        { timeout: 30_000 },
      );
      await ready;

      const during = await exportOf("yavin-world").expect(200);
      commit();
      const wedge = await transaction;
      const after = await exportOf("yavin-world")
        .query({ since: during.body.cursor })
        .expect(200);

      expect(ids(during.body.entities)).not.toContain(wedge.id);
      expect(ids(after.body.entities)).toEqual([wedge.id]);
    });

    it("finds changes however the API's clock differs from the database's", async () => {
      // History entries take their time from the API process; a cursor taken
      // from the database would be ten minutes past them here.
      vi.useFakeTimers({
        now: Date.now() - 10 * 60_000,
        toFake: ["Date"],
      });
      try {
        // A project of its own, so all of its history uses the API's clock.
        await createProject(owner, "Bespin World");
        const full = await exportOf("bespin-world").expect(200);
        const han = (
          await send("post", "/v1/projects/bespin-world/entities", {
            type: "CHARACTER",
            name: "Han Solo",
          }).expect(201)
        ).body;

        const changes = await exportOf("bespin-world")
          .query({ since: full.body.cursor })
          .expect(200);

        expect(ids(changes.body.entities)).toEqual([han.id]);
      } finally {
        vi.useRealTimers();
      }
    });

    describe("of a database that was loaded from a dump since", () => {
      /** Gives entries a transaction id, as one in the new database has. */
      const inTransaction = (where: object, xactId: number) =>
        prisma.ledgerEntry.updateMany({
          where: { projectId, ...where },
          data: { xactId: BigInt(xactId), rowsXactId: BigInt(xactId) },
        });
      const changesSince = async (cursor: string) =>
        (await exportOf("yavin-world").query({ since: cursor }).expect(200))
          .body;

      it("sends what was changed afterwards, though its transactions have lower ids", async () => {
        const full = await exportOf("yavin-world").expect(200);
        const { body: han } = await send("post", entities, {
          type: "CHARACTER",
          name: "Han Solo",
        }).expect(201);
        allowIncompleteEntries();
        await inTransaction({ targetId: han.id }, 3);

        const changes = await changesSince(full.body.cursor);

        expect(ids(changes.entities)).toEqual([han.id]);
      });

      it("doesn't send again what was changed long before, though its transactions have higher ids", async () => {
        await send("post", entities, {
          type: "CHARACTER",
          name: "Wedge",
        }).expect(201);
        allowIncompleteEntries();
        await prisma.ledgerEntry.updateMany({
          where: { projectId },
          data: {
            xactId: BigInt("9000000000000000000"),
            xactStartedAt: new Date(Date.now() - 3 * 24 * 60 * 60_000),
          },
        });
        // Retention has removed the project's creation; older entries are left.
        await prisma.ledgerEntry.deleteMany({
          where: { projectId, targetModel: "Project" },
        });
        const full = await exportOf("yavin-world").expect(200);
        const { body: han } = await send("post", entities, {
          type: "CHARACTER",
          name: "Han Solo",
        }).expect(201);

        const changes = await changesSince(full.body.cursor);

        expect(ids(changes.entities)).toEqual([han.id]);
      });
    });

    const TOO_OLD =
      "This cursor is too old to export changes from. Run a full export (without since) and use its cursor; a project can have one completed full export a day.";
    const NOT_A_CURSOR =
      "since must be the cursor of an earlier export of this project.";

    it("refuses a cursor older than the history the project keeps", async () => {
      const full = await exportOf("yavin-world").expect(200);
      // As after retention: the project's creation and everything written
      // before the cursor have been deleted.
      await prisma.ledgerEntry.deleteMany({ where: { projectId } });
      await send("post", entities, {
        type: "CHARACTER",
        name: "Wedge",
      }).expect(201);
      await prisma.ledgerEntry.updateMany({
        where: { projectId },
        data: { xactId: BigInt("9000000000000000000") },
      });

      const res = await exportOf("yavin-world")
        .query({ since: full.body.cursor })
        .expect(410);

      expect(res.body).toEqual({
        statusCode: 410,
        error: "cursor_too_old",
        message: TOO_OLD,
      });
    });

    it("refuses a cursor whose history is pruned after the request arrives and before the export reads it", async () => {
      const full = await exportOf("yavin-world").expect(200);
      await send("post", entities, {
        type: "CHARACTER",
        name: "Wedge",
      }).expect(201);
      await send("post", entities, {
        type: "CHARACTER",
        name: "Han Solo",
      }).expect(201);
      const newest = await prisma.ledgerEntry.findFirstOrThrow({
        where: { projectId },
        orderBy: { sequence: "desc" },
      });
      // Retention deletes the oldest entries, here every one but Han's,
      // just as the export opens its snapshot.
      const original = prisma.$transaction.bind(prisma);
      vi.spyOn(prisma, "$transaction").mockImplementationOnce(
        async (...args: unknown[]) => {
          await prisma.ledgerEntry.deleteMany({
            where: { projectId, id: { not: newest.id } },
          });
          return (original as (...a: unknown[]) => Promise<unknown>)(...args);
        },
      );

      const res = await exportOf("yavin-world")
        .query({ since: full.body.cursor })
        .expect(410);

      expect(res.body).toEqual({
        statusCode: 410,
        error: "cursor_too_old",
        message: TOO_OLD,
      });
    });

    it("refuses a cursor issued more than a week ago", async () => {
      const full = await exportOf("yavin-world").expect(200);
      vi.useFakeTimers({
        now: Date.now() + 8 * 24 * 60 * 60_000,
        toFake: ["Date"],
      });
      try {
        const res = await exportOf("yavin-world")
          .query({ since: full.body.cursor })
          .expect(410);

        expect(res.body).toEqual({
          statusCode: 410,
          error: "cursor_too_old",
          message: TOO_OLD,
        });
      } finally {
        vi.useRealTimers();
      }
    });

    it("sends every dated record once the world's calendar changed, and only then", async () => {
      const config = "/v1/projects/yavin-world/timeline-config";
      const saveConfig = (body: object) =>
        request(app.getHttpServer())
          .put(config)
          .set("Cookie", owner.cookie)
          .set("x-csrf-token", owner.csrfToken)
          .send(body)
          .expect(200);
      const month = (id: string, name: string, days: number) => ({
        id,
        kind: "month",
        name,
        days,
        inWeek: true,
      });
      const calendar = (thaw: number) => ({
        version: 1,
        nextId: 20,
        parts: [month("m13", "Thaw", thaw), month("m14", "Frostfall", 30)],
        leap: [],
        week: null,
        seasons: [],
        moons: [],
      });
      const { calendarVersion } = (
        await saveConfig({
          timelineMode: "custom",
          timelineCalendar: calendar(30),
        })
      ).body;
      const siege = (
        await send("post", "/v1/projects/yavin-world/timeline", {
          name: "The siege",
          dateWritten: "1182/m14/1",
        }).expect(201)
      ).body;
      // Exports repeat what changed since the oldest transaction still running
      // on the database server began, which other test runs can hold back.
      await prisma.ledgerEntry.updateMany({ data: { xactId: 1n } });
      const full = await exportOf("yavin-world").expect(200);
      const changesSince = async (since: string) =>
        (await exportOf("yavin-world").query({ since }).expect(200)).body;

      await saveConfig({ timelineLabelSuffix: " AR" });
      expect((await changesSince(full.body.cursor)).timelineEvents).toEqual([]);

      await saveConfig({ timelineCalendar: calendar(10), calendarVersion });
      const changes = await changesSince(full.body.cursor);
      // Ten of forty days have passed, where it was thirty of sixty.
      expect(
        changes.timelineEvents.find(
          (event: { id: string }) => event.id === siege.id,
        ),
      ).toMatchObject({ dateWritten: "1182/m14/1", dateValue: 1182.25 });
      expect(changes.tags).toEqual([]);
    });

    it("sends every dated record once an undo brings the standard calendar back", async () => {
      const world = "/v1/projects/yavin-world";
      const create = async (path: string, body: object) =>
        (await send("post", `${world}${path}`, body).expect(201)).body;
      const date = { date: "2040-03-05" };
      const siege = await create("/timeline", { name: "Siege", ...date });
      const ambush = await create("/timeline", { name: "Ambush", ...date });
      const mira = await create("/entities", {
        type: "CHARACTER",
        name: "Mira",
        names: [{ name: "Captain Mira", start: date }],
      });
      const orrin = await create("/entities", {
        type: "CHARACTER",
        name: "Orrin",
        statuses: [{ status: "Wounded", eventId: ambush.id }],
      });
      // A status keeps the date of an event that was deleted.
      await send("delete", `${world}/timeline/${ambush.id}`).expect(204);
      const alliance = await create("/relationships", {
        sourceEntitySlug: mira.slug,
        targetEntitySlug: orrin.slug,
        label: "Ally of",
        targetLabel: "Ally of",
        start: date,
      });
      await request(app.getHttpServer())
        .put(`${world}/timeline-config`)
        .set("Cookie", owner.cookie)
        .set("x-csrf-token", owner.csrfToken)
        .send({ timelineMode: "custom", timelineCalendar: STANDARD_CALENDAR })
        .expect(200);
      // As above, so that only the undo is newer than the full export.
      await prisma.ledgerEntry.updateMany({ data: { xactId: 1n } });
      const full = await exportOf("yavin-world").expect(200);
      const { entries } = (
        await request(app.getHttpServer())
          .get(`${world}/history`)
          .set("Cookie", owner.cookie)
          .expect(200)
      ).body;
      await send("post", `${world}/history/${entries[0].id}/undo`, {}).expect(
        200,
      );

      const changes = (
        await exportOf("yavin-world")
          .query({ since: full.body.cursor })
          .expect(200)
      ).body;

      expect(ids(changes.timelineEvents)).toContain(siege.id);
      expect(ids(changes.entities)).toEqual(
        expect.arrayContaining([mira.id, orrin.id]),
      );
      expect(ids(changes.relationships)).toContain(alliance.id);
    });

    it("answers the documented backup loop with 304 and a renewed cursor while nothing changes, then 200 with the change", async () => {
      const full = await exportOf("yavin-world").expect(200);
      const etag = full.headers.etag as string;

      const first = await exportOf("yavin-world", { "If-None-Match": etag })
        .query({ since: full.body.cursor })
        .expect(304);
      const firstCursor = first.headers["loreum-export-cursor"] as string;
      const second = await exportOf("yavin-world", { "If-None-Match": etag })
        .query({ since: firstCursor })
        .expect(304);
      const secondCursor = second.headers["loreum-export-cursor"] as string;
      const han = (
        await send("post", entities, {
          type: "CHARACTER",
          name: "Han Solo",
        }).expect(201)
      ).body;
      const changed = await exportOf("yavin-world", { "If-None-Match": etag })
        .query({ since: secondCursor })
        .expect(200);

      expect(first.headers.etag).toBe(etag);
      expect(firstCursor).toEqual(expect.any(String));
      expect(secondCursor).toEqual(expect.any(String));
      expect(ids(changed.body.entities)).toEqual([han.id]);
      expect(changed.headers.etag).not.toBe(etag);
    });

    it("keeps a backup of a world that does not change going past the cursor's one-week lifetime", async () => {
      const full = await exportOf("yavin-world").expect(200);
      const later = (days: number) =>
        vi.useFakeTimers({
          now: Date.now() + days * 24 * 60 * 60_000,
          toFake: ["Date"],
        });
      let renewed: string;
      later(6);
      try {
        const unchanged = await exportOf("yavin-world", {
          "If-None-Match": full.headers.etag as string,
        })
          .query({ since: full.body.cursor })
          .expect(304);
        renewed = unchanged.headers["loreum-export-cursor"] as string;
        // Six days on, the session token is past its rotation age, so this
        // response replaced it. Sending the replaced token later would end
        // the session, so keep the new one as a browser does.
        const rotated = (unchanged.headers["set-cookie"] as unknown as string[])
          .find((line) => line.startsWith("auth_token="))!
          .split(";")[0]!;
        owner = {
          ...owner,
          cookie: owner.cookie.replace(/auth_token=[^;]*/, rotated),
        };
      } finally {
        vi.useRealTimers();
      }
      later(12);
      try {
        await exportOf("yavin-world", {
          "If-None-Match": full.headers.etag as string,
        })
          .query({ since: renewed })
          .expect(304);
        await exportOf("yavin-world")
          .query({ since: full.body.cursor })
          .expect(410);
      } finally {
        vi.useRealTimers();
      }
    });

    it("refuses a cursor whose contents were edited", async () => {
      const full = await exportOf("yavin-world").expect(200);
      const [payload, signature] = (full.body.cursor as string).split(".");
      const body = JSON.parse(Buffer.from(payload!, "base64url").toString());
      const edited = Buffer.from(JSON.stringify({ ...body, x: "1" })).toString(
        "base64url",
      );

      const res = await exportOf("yavin-world")
        .query({ since: `${edited}.${signature}` })
        .expect(400);

      expect(res.body).toEqual({
        statusCode: 400,
        error: "cursor_invalid",
        message: NOT_A_CURSOR,
      });
    });

    it("refuses another project's cursor", async () => {
      await createProject(owner, "Hoth World");
      const other = await exportOf("hoth-world").expect(200);

      const res = await exportOf("yavin-world")
        .query({ since: other.body.cursor })
        .expect(400);

      expect(res.body).toEqual({
        statusCode: 400,
        error: "cursor_invalid",
        message: NOT_A_CURSOR,
      });
    });

    it("refuses a since value that is not an export cursor", async () => {
      const res = await exportOf("yavin-world")
        .query({ since: "yesterday" })
        .expect(400);

      expect(res.body).toEqual({
        statusCode: 400,
        error: "cursor_invalid",
        message: NOT_A_CURSOR,
      });
    });
  });

  describe("running exports", () => {
    /**
     * A response that accepts the headers and then never drains, standing
     * in for a client that stops reading.
     */
    function stalledResponse() {
      const res = Object.assign(new EventEmitter(), {
        destroyed: false,
        headersSent: false,
        writableFinished: false,
        statusCode: 200,
        setHeader: () => res,
        setTimeout: () => res,
        status: () => res,
        write: () => {
          res.headersSent = true;
          return false;
        },
        end: () => res,
        destroy: () => {
          if (res.destroyed) return;
          res.destroyed = true;
          res.emit("close");
        },
      });
      return res;
    }

    function startStalled(
      project: string,
      caller: string,
      deadlineMs?: number,
    ) {
      const res = stalledResponse();
      const done = app
        .get(ProjectExportService)
        .write(project, { caller, deadlineMs }, res as unknown as Response);
      return { res, done };
    }

    it("refuses an export while a process already runs as many as it allows, then accepts one", async () => {
      const others = [
        await createProject(owner, "Hoth World"),
        await createProject(owner, "Endor World"),
      ];
      const stalled = others
        .slice(0, MAX_CONCURRENT_EXPORTS)
        .map((project, i) => startStalled(project.id, `caller-${i}`));
      await vi.waitFor(() =>
        expect(stalled.every(({ res }) => res.headersSent)).toBe(true),
      );

      const refused = await exportOf("yavin-world").expect(503);
      expect(refused.body).toEqual({
        statusCode: 503,
        error: "server_busy",
        message:
          "Too many exports are running on this server. Try again in a minute.",
      });
      expect(refused.headers["retry-after"]).toBe("30");

      stalled.forEach(({ res }) => res.destroy());
      await Promise.all(stalled.map(({ done }) => done));
      await exportOf("yavin-world").expect(200);
    });

    it("closes an export whose client stops reading once its time limit passes, and frees its slot", async () => {
      const others = [
        await createProject(owner, "Hoth World"),
        await createProject(owner, "Endor World"),
      ];
      const stalled = others
        .slice(0, MAX_CONCURRENT_EXPORTS)
        .map((project, i) => startStalled(project.id, `caller-${i}`, 300));
      const started = Date.now();

      await Promise.all(stalled.map(({ done }) => done));

      expect(Date.now() - started).toBeLessThan(5000);
      expect(stalled.map(({ res }) => res.destroyed)).toEqual(
        stalled.map(() => true),
      );
      await exportOf("yavin-world").expect(200);
    });

    /**
     * A response whose client reads everything at once; `finish` decides
     * whether the last bytes go out when it ends.
     */
    function keptUpResponse({
      finish,
      onEnd,
    }: {
      finish: boolean;
      /** Runs as the response ends: what a client does once it has it all. */
      onEnd?: () => void;
    }) {
      const res = Object.assign(stalledResponse(), {
        ended: false,
        write: () => {
          res.headersSent = true;
          return true;
        },
        end: () => {
          res.ended = true;
          onEnd?.();
          if (finish) {
            res.writableFinished = true;
            res.emit("finish");
          }
          return res;
        },
      });
      return res;
    }

    it("does not use the day's full export when a slow reader makes it hit its time limit", async () => {
      const stalled = startStalled(projectId, "caller-1", 300);
      await stalled.done;
      expect(stalled.res.destroyed).toBe(true);

      await exportOf("yavin-world").expect(200);
    });

    it("does not use the day's full export when the database fails mid-stream", async () => {
      const service = app.get(ProjectExportService);
      vi.spyOn(
        service as unknown as { writeImages: () => Promise<void> },
        "writeImages",
      ).mockRejectedValueOnce(new Error("connection to the database lost"));
      vi.spyOn(Logger.prototype, "error").mockImplementation(() => undefined);

      await exportOf("yavin-world").catch(() => undefined);

      await exportOf("yavin-world").expect(200);
    });

    it("does not use the day's full export when the client goes away mid-stream", async () => {
      const stalled = startStalled(projectId, "caller-1");
      await vi.waitFor(() => expect(stalled.res.headersSent).toBe(true));

      stalled.res.destroy();
      await stalled.done;

      await exportOf("yavin-world").expect(200);
    });

    it("does not use the day's full export when the connection closes before the last bytes are sent", async () => {
      const res = keptUpResponse({ finish: false });
      const done = app
        .get(ProjectExportService)
        .write(projectId, { caller: "caller-1" }, res as unknown as Response);
      await vi.waitFor(() => expect(res.ended).toBe(true));

      res.destroy();
      await done;

      await exportOf("yavin-world").expect(200);
    });

    it("uses the day's full export once the whole body is sent", async () => {
      const res = keptUpResponse({ finish: true });

      await app
        .get(ProjectExportService)
        .write(projectId, { caller: "caller-1" }, res as unknown as Response);

      const refused = await exportOf("yavin-world").expect(429);
      expect(refused.body).toEqual({
        statusCode: 429,
        error: "full_export_used",
        message: COMPLETED_TODAY,
      });
    });

    it("refuses a second export from the same caller while one is running", async () => {
      const other = await createProject(owner, "Hoth World");
      const first = startStalled(other.id, owner.userId);
      await vi.waitFor(() => expect(first.res.headersSent).toBe(true));

      const refused = await exportOf("yavin-world").expect(429);

      expect(refused.body).toEqual({
        statusCode: 429,
        error: "export_running",
        message:
          "One of your exports is still running. Wait for it to finish, then try again.",
      });
      expect(refused.headers["retry-after"]).toBe("30");
      first.res.destroy();
      await first.done;
      await exportOf("yavin-world").expect(200);
    });

    it("refuses an export of a project that another API process is exporting", async () => {
      // What another process's running export of the project leaves in Redis.
      await app
        .get(SharedRedis)
        .set(
          `export:running:project:${projectId}`,
          "other-process",
          "PX",
          60_000,
        );

      const refused = await exportOf("yavin-world").expect(429);

      expect(refused.body).toEqual({
        statusCode: 429,
        error: "export_running",
        message:
          "An export of this project is still running. Wait for it to finish, then try again.",
      });
      expect(refused.headers["retry-after"]).toBe("30");
    });

    it("lets the caller start another export as soon as it has the whole body of one", async () => {
      const other = await createProject(owner, "Hoth World");
      const service = app.get(ProjectExportService);
      let next!: Promise<unknown>;
      const res = keptUpResponse({
        finish: true,
        onEnd: () => {
          next = service
            .write(
              other.id,
              { caller: "caller-1" },
              keptUpResponse({ finish: true }) as unknown as Response,
            )
            .then(
              () => "exported",
              (error: Error) => error.message,
            );
        },
      });

      await service.write(
        projectId,
        { caller: "caller-1" },
        res as unknown as Response,
      );

      expect(await next).toBe("exported");
    });

    it("frees the caller and the project when Redis took the lease but its answer timed out", async () => {
      const redis = app.get(SharedRedis);
      const original = redis.eval.bind(redis) as (
        ...args: unknown[]
      ) => Promise<unknown>;
      vi.spyOn(redis, "eval").mockImplementationOnce(
        async (...args: unknown[]) => {
          await original(...args);
          throw new Error("Command timed out");
        },
      );
      vi.spyOn(Logger.prototype, "warn").mockImplementation(() => undefined);

      // Conditional, so taking the lease is the export's first Redis call.
      await exportOf("yavin-world", { "If-None-Match": '"stale"' }).expect(200);

      expect(
        await redis.exists(
          `export:running:caller:${owner.userId}`,
          `export:running:project:${projectId}`,
        ),
      ).toBe(0);
    });

    it("still runs one export per caller at a time while Redis is down", async () => {
      const redis = app.get(SharedRedis);
      vi.spyOn(redis, "ready", "get").mockReturnValue(false);
      const other = await createProject(owner, "Hoth World");
      const first = startStalled(other.id, owner.userId);
      try {
        await vi.waitFor(() => expect(first.res.headersSent).toBe(true));

        const refused = await exportOf("yavin-world").expect(429);

        expect(refused.body).toEqual({
          statusCode: 429,
          error: "export_running",
          message:
            "One of your exports is still running. Wait for it to finish, then try again.",
        });
      } finally {
        first.res.destroy();
        await first.done;
        vi.restoreAllMocks();
      }
    });

    it("releases only its own lease, never one another export holds", async () => {
      const redis = app.get(SharedRedis);
      const keys = [
        `export:running:caller:${owner.userId}`,
        `export:running:project:${projectId}`,
      ];
      for (const key of keys) {
        await redis.set(key, "another-export", "PX", 60_000);
      }
      const service = app.get(ProjectExportService) as unknown as {
        releaseLease(
          projectId: string,
          caller: string,
          token: string,
          prefix: string,
        ): Promise<void>;
      };

      await service.releaseLease(
        projectId,
        owner.userId,
        "this-export",
        "export:running",
      );

      expect(await redis.mget(...keys)).toEqual([
        "another-export",
        "another-export",
      ]);
    });
  });

  describe("full export limits", () => {
    it("refuses a second full export of a project the same day once one completed, saying when the next is allowed", async () => {
      await exportOf("yavin-world").expect(200);
      await completionRecorded();

      const refused = await exportOf("yavin-world").expect(429);

      expect(refused.body).toEqual({
        statusCode: 429,
        error: "full_export_used",
        message: COMPLETED_TODAY,
      });
      const retryAfter = Number(refused.headers["retry-after"]);
      expect(retryAfter).toBeGreaterThan(24 * 60 * 60 - 60);
      expect(retryAfter).toBeLessThanOrEqual(24 * 60 * 60);
    });

    it("refuses a fourth full export started in a day when none completed, saying the start limit was hit", async () => {
      const service = app.get(ProjectExportService);
      vi.spyOn(Logger.prototype, "error").mockImplementation(() => undefined);
      for (let i = 0; i < MAX_FULL_EXPORT_STARTS; i++) {
        vi.spyOn(
          service as unknown as { writeImages: () => Promise<void> },
          "writeImages",
        ).mockRejectedValueOnce(new Error("connection to the database lost"));
        await exportOf("yavin-world").catch(() => undefined);
      }

      const refused = await exportOf("yavin-world").expect(429);

      expect(MAX_FULL_EXPORT_STARTS).toBe(3);
      expect(refused.body).toEqual({
        statusCode: 429,
        error: "full_export_starts_used",
        message:
          "A project's full export can be started 3 times a day, completed or not, and this project has used them. Pass the cursor from your last export as since to get what changed; incremental exports are not limited this way.",
      });
      const retryAfter = Number(refused.headers["retry-after"]);
      expect(retryAfter).toBeGreaterThan(24 * 60 * 60 - 60);
      expect(retryAfter).toBeLessThanOrEqual(24 * 60 * 60);
    });

    it("does not count an export answered with 304", async () => {
      const first = await exportOf("yavin-world").expect(200);
      await nextDay();

      await exportOf("yavin-world", {
        "If-None-Match": first.headers.etag as string,
      }).expect(304);

      await exportOf("yavin-world").expect(200);
    });

    it("still answers incremental exports after the day's full export", async () => {
      const full = await exportOf("yavin-world").expect(200);

      const changes = await exportOf("yavin-world")
        .query({ since: full.body.cursor })
        .expect(200);

      expect(changes.body.since).toBe(full.body.cursor);
    });

    describe("allowance", () => {
      const allowanceOf = (slug: string, as = owner) =>
        request(app.getHttpServer())
          .get(`/v1/projects/${slug}/export/allowance`)
          .set("Cookie", as.cookie);

      /** Fails the next `count` full exports after they have started. */
      async function failedStarts(count: number) {
        const service = app.get(ProjectExportService);
        vi.spyOn(Logger.prototype, "error").mockImplementation(() => undefined);
        for (let i = 0; i < count; i++) {
          vi.spyOn(
            service as unknown as { writeImages: () => Promise<void> },
            "writeImages",
          ).mockRejectedValueOnce(new Error("connection to the database lost"));
          await exportOf("yavin-world").catch(() => undefined);
        }
      }

      it("reports a full export allowed, with every start left, in a project that has had none", async () => {
        const res = await allowanceOf("yavin-world").expect(200);

        expect(res.body).toEqual({
          state: "allowed",
          reason: null,
          nextAllowedAt: null,
          startsUsed: 0,
          startsRemaining: 3,
        });
      });

      it("uses nothing when read, so the full export after many reads is allowed and counts one start", async () => {
        for (let i = 0; i < 5; i++) {
          await allowanceOf("yavin-world").expect(200);
        }
        const redis = app.get(SharedRedis);
        expect(
          await redis.exists(
            `export:full:${projectId}`,
            `export:full-starts:${projectId}`,
          ),
        ).toBe(0);

        await exportOf("yavin-world").expect(200);
        await completionRecorded();

        expect(await redis.zcard(`export:full-starts:${projectId}`)).toBe(1);
      });

      it("reports when the next full export is allowed after one completed, as the refusal does", async () => {
        await exportOf("yavin-world").expect(200);
        await completionRecorded();

        const before = Date.now();
        const res = await allowanceOf("yavin-world").expect(200);
        const refused = await exportOf("yavin-world").expect(429);

        expect(res.body).toEqual({
          state: "refused",
          reason: "full_export_used",
          nextAllowedAt: expect.any(String),
          startsUsed: 1,
          startsRemaining: 2,
        });
        expect(refused.body.error).toBe(res.body.reason);
        const nextAllowedAt = new Date(res.body.nextAllowedAt).getTime();
        expect(nextAllowedAt).toBeGreaterThan(
          before + 24 * 60 * 60_000 - 60_000,
        );
        expect(nextAllowedAt).toBeLessThanOrEqual(
          Date.now() + 24 * 60 * 60_000,
        );
        // Retry-After is whole seconds, rounded up, from the refusal's own
        // reading a moment later.
        const retryAt =
          Date.now() + Number(refused.headers["retry-after"]) * 1000;
        expect(Math.abs(retryAt - nextAllowedAt)).toBeLessThan(5_000);
      });

      it("reports the start limit once a day's starts are used without a completed export", async () => {
        await failedStarts(MAX_FULL_EXPORT_STARTS);

        const res = await allowanceOf("yavin-world").expect(200);

        expect(res.body).toEqual({
          state: "refused",
          reason: "full_export_starts_used",
          nextAllowedAt: expect.any(String),
          startsUsed: 3,
          startsRemaining: 0,
        });
        const wait = new Date(res.body.nextAllowedAt).getTime() - Date.now();
        expect(wait).toBeGreaterThan(24 * 60 * 60_000 - 60_000);
        expect(wait).toBeLessThanOrEqual(24 * 60 * 60_000);
      });

      it("counts only starts from the last 24 hours", async () => {
        const redis = app.get(SharedRedis);
        const day = 24 * 60 * 60_000;
        await redis.zadd(
          `export:full-starts:${projectId}`,
          Date.now() - day - 1_000,
          "yesterday",
          Date.now() - 60_000,
          "a-minute-ago",
        );

        const res = await allowanceOf("yavin-world").expect(200);

        expect(res.body).toEqual({
          state: "allowed",
          reason: null,
          nextAllowedAt: null,
          startsUsed: 1,
          startsRemaining: 2,
        });
      });

      it("drops a start older than a day when it claims one, and allows the export", async () => {
        const redis = app.get(SharedRedis);
        const day = 24 * 60 * 60_000;
        const starts = `export:full-starts:${projectId}`;
        await redis.zadd(
          starts,
          Date.now() - day - 3_000,
          "expired-1",
          Date.now() - day - 2_000,
          "expired-2",
          Date.now() - day - 1_000,
          "expired-3",
        );

        await exportOf("yavin-world").expect(200);

        const left = await redis.zrange(starts, "0", "-1");
        expect(left).toHaveLength(1);
        expect(left[0]).not.toMatch(/^expired-/);
      });

      describe("alongside the 0.12 release during a blue/green deploy", () => {
        // The 0.12 release's full export scripts, copied from origin/main.
        // Both releases run against the same Redis keys while a deploy
        // switches slots, so each must read the starts and completion the
        // other records the same way. Keep this text as 0.12 shipped it.
        const OLD_LIMIT = `
local done = redis.call("PTTL", KEYS[1])
if done > 0 then return {1, done} end
redis.call("ZREMRANGEBYSCORE", KEYS[2], "-inf", ARGV[1] - ARGV[2])
if redis.call("ZCARD", KEYS[2]) >= tonumber(ARGV[3]) then
  local oldest = redis.call("ZRANGE", KEYS[2], 0, 0, "WITHSCORES")
  return {2, tonumber(oldest[2]) + ARGV[2] - ARGV[1]}
end`;
        const OLD_REFUSAL = `${OLD_LIMIT}
return {0, 0}`;
        const OLD_CLAIM = `${OLD_LIMIT}
redis.call("ZADD", KEYS[2], ARGV[1], ARGV[4])
redis.call("PEXPIRE", KEYS[2], ARGV[2])
return {0, 0}`;
        const day = 24 * 60 * 60_000;

        /** Runs a 0.12 script at `now`, as that release called it. */
        function runOld(script: string, now: number, id = "old") {
          return app
            .get(SharedRedis)
            .eval(
              script,
              2,
              `export:full:${projectId}`,
              `export:full-starts:${projectId}`,
              now,
              day,
              MAX_FULL_EXPORT_STARTS,
              id,
            ) as Promise<[number, number]>;
        }

        it("reads the starts the 0.12 release claimed as that release does", async () => {
          const now = Date.now();
          for (const hoursAgo of [3, 2, 1]) {
            expect(
              await runOld(
                OLD_CLAIM,
                now - hoursAgo * 3_600_000,
                `h${hoursAgo}`,
              ),
            ).toEqual([0, 0]);
          }

          const allowance = (await allowanceOf("yavin-world").expect(200)).body;
          const checked = Date.now();
          const [limit, waitMs] = await runOld(OLD_REFUSAL, checked);

          expect(allowance).toEqual({
            state: "refused",
            reason: "full_export_starts_used",
            nextAllowedAt: new Date(now - 3 * 3_600_000 + day).toISOString(),
            startsUsed: 3,
            startsRemaining: 0,
          });
          expect([limit, checked + waitMs]).toEqual([
            2,
            now - 3 * 3_600_000 + day,
          ]);
        });

        it("has the 0.12 release read a start and completion this release recorded as this release does", async () => {
          await exportOf("yavin-world").expect(200);
          await completionRecorded();

          const allowance = (await allowanceOf("yavin-world").expect(200)).body;
          const checked = Date.now();
          const [limit, waitMs] = await runOld(OLD_REFUSAL, checked);

          expect(allowance.reason).toBe("full_export_used");
          expect(limit).toBe(1);
          expect(
            Math.abs(checked + waitMs - Date.parse(allowance.nextAllowedAt)),
          ).toBeLessThan(1_000);

          // Once the day's completion has passed, both see one start used.
          await app.get(SharedRedis).del(`export:full:${projectId}`);
          expect(await runOld(OLD_REFUSAL, Date.now())).toEqual([0, 0]);
          expect((await allowanceOf("yavin-world").expect(200)).body).toEqual({
            state: "allowed",
            reason: null,
            nextAllowedAt: null,
            startsUsed: 1,
            startsRemaining: 2,
          });
        });

        it("ignores starts the 0.12 release claimed over a day ago, as that release does", async () => {
          const longAgo = Date.now() - day - 60_000;
          for (const n of [1, 2, 3]) {
            await runOld(OLD_CLAIM, longAgo - n * 1_000, `old-${n}`);
          }

          expect((await allowanceOf("yavin-world").expect(200)).body).toEqual({
            state: "allowed",
            reason: null,
            nextAllowedAt: null,
            startsUsed: 0,
            startsRemaining: 3,
          });
          expect(await runOld(OLD_REFUSAL, Date.now())).toEqual([0, 0]);
        });
      });

      it("says the allowance is unknown while Redis cannot answer, though the export itself is allowed", async () => {
        const redis = app.get(SharedRedis);
        vi.spyOn(redis, "eval").mockRejectedValue(new Error("Redis is down"));
        vi.spyOn(Logger.prototype, "warn").mockImplementation(() => undefined);
        try {
          const res = await allowanceOf("yavin-world").expect(200);

          expect(res.body).toEqual({
            state: "unknown",
            reason: null,
            nextAllowedAt: null,
            startsUsed: null,
            startsRemaining: null,
          });
          await exportOf("yavin-world").expect(200);
        } finally {
          vi.restoreAllMocks();
        }
      });

      it("refuses someone who cannot export the project", async () => {
        const stranger = await signIn("stranger@example.com");

        await allowanceOf("yavin-world", stranger).expect(404);
        await request(app.getHttpServer())
          .get("/v1/projects/yavin-world/export/allowance")
          .expect(401);
      });
    });
  });

  describe("signed image links", () => {
    async function uploadTo(slug: string): Promise<string> {
      const png = await sharp({
        create: { width: 8, height: 8, channels: 3, background: "#cc3366" },
      })
        .png()
        .toBuffer();
      const res = await request(app.getHttpServer())
        .post(`/v1/projects/${slug}/images`)
        .set("Cookie", owner.cookie)
        .set("x-csrf-token", owner.csrfToken)
        .attach("file", png, { filename: "x.png", contentType: "image/png" })
        .expect(201);
      return res.body.id as string;
    }

    const storageKeyOf = async (id: string) =>
      (await prisma.image.findUniqueOrThrow({ where: { id } })).storageKey;

    const renew = (slug: string, imageIds: string[], as = owner) =>
      request(app.getHttpServer())
        .post(`/v1/projects/${slug}/export/image-links`)
        .set("Cookie", as.cookie)
        .set("x-csrf-token", as.csrfToken)
        .send({ imageIds });

    it("links only the project's own images", async () => {
      await createProject(owner, "Hoth World");
      const otherImage = await uploadTo("hoth-world");

      const res = await exportOf("yavin-world").expect(200);

      const links = res.body.images.flatMap(
        (image: { files: { downloadUrl: string }[] }) =>
          image.files.map((file) => file.downloadUrl),
      );
      expect(links).toEqual([
        `https://storage.test/${await storageKeyOf(imageId)}?X-Amz-Expires=3600&X-Amz-Signature=test`,
      ]);
      expect(JSON.stringify(res.body)).not.toContain(otherImage);
    });

    it("signs links for as long as IMAGE_LINK_TTL_SECONDS says", async () => {
      const saved = process.env.IMAGE_LINK_TTL_SECONDS;
      process.env.IMAGE_LINK_TTL_SECONDS = "120";
      try {
        const started = Date.now();
        const res = await exportOf("yavin-world").expect(200);

        expect(res.body.images[0].files[0].downloadUrl).toContain(
          "X-Amz-Expires=120&",
        );
        const expiresAt = new Date(res.body.imageLinksExpireAt).getTime();
        expect(expiresAt).toBeGreaterThanOrEqual(started + 120_000);
        expect(expiresAt).toBeLessThan(started + 130_000);
      } finally {
        if (saved === undefined) delete process.env.IMAGE_LINK_TTL_SECONDS;
        else process.env.IMAGE_LINK_TTL_SECONDS = saved;
      }
    });

    it("renews links for the project's images and names ids that are not its images", async () => {
      await createProject(owner, "Hoth World");
      const otherImage = await uploadTo("hoth-world");

      const res = await renew("yavin-world", [imageId, otherImage]).expect(200);

      expect(res.body.images.map((i: { id: string }) => i.id)).toEqual([
        imageId,
      ]);
      expect(res.body.images[0].files[0].downloadUrl).toBe(
        `https://storage.test/${await storageKeyOf(imageId)}?X-Amz-Expires=3600&X-Amz-Signature=test`,
      );
      expect(res.body.missing).toEqual([otherImage]);
    });

    it("changes neither the export's ETag, its cursor, nor the full export allowance", async () => {
      const full = await exportOf("yavin-world").expect(200);
      await completionRecorded();
      const allowance = () =>
        request(app.getHttpServer())
          .get("/v1/projects/yavin-world/export/allowance")
          .set("Cookie", owner.cookie)
          .expect(200);
      const before = (await allowance()).body;

      await renew("yavin-world", [imageId]).expect(200);

      const after = (await allowance()).body;
      // nextAllowedAt is read from the key's remaining time, to the
      // millisecond, so two reads may differ by one.
      expect({ ...after, nextAllowedAt: undefined }).toEqual({
        ...before,
        nextAllowedAt: undefined,
      });
      expect(
        Math.abs(
          Date.parse(after.nextAllowedAt) - Date.parse(before.nextAllowedAt),
        ),
      ).toBeLessThanOrEqual(5);
      expect(before.state).toBe("refused");
      await exportOf("yavin-world", {
        "If-None-Match": full.headers.etag as string,
      })
        .query({ since: full.body.cursor })
        .expect(304);
    });

    it("refuses to renew links without authentication or for someone else's project", async () => {
      const stranger = await signIn("stranger@example.com");

      await request(app.getHttpServer())
        .post("/v1/projects/yavin-world/export/image-links")
        .send({ imageIds: [imageId] })
        .expect(401);
      await renew("yavin-world", [imageId], stranger).expect(404);
    });
  });

  it("refuses someone who does not own the project", async () => {
    const stranger = await signIn("stranger@example.com");

    await request(app.getHttpServer())
      .get("/v1/projects/yavin-world/export")
      .set("Cookie", stranger.cookie)
      .expect(404);
  });

  it("requires authentication", async () => {
    await request(app.getHttpServer())
      .get("/v1/projects/yavin-world/export")
      .expect(401);
  });

  describe("with a project API key", () => {
    async function readOnlyKey(slug: string): Promise<string> {
      const res = await request(app.getHttpServer())
        .post(`/v1/projects/${slug}/api-keys`)
        .set("Cookie", owner.cookie)
        .set("x-csrf-token", owner.csrfToken)
        .send({ name: "Preservation job", permissions: "READ_ONLY" })
        .expect(201);
      return res.body.key as string;
    }

    beforeEach(async () => {
      await giveSubscription(prisma, owner.userId, "PRO");
    });

    it("lets a read-only key for the project export it", async () => {
      const key = await readOnlyKey("yavin-world");

      const res = await request(app.getHttpServer())
        .get("/v1/projects/yavin-world/export")
        .set("Authorization", `Bearer ${key}`)
        .expect(200);

      expect(res.body.project.slug).toBe("yavin-world");
    });

    it("lets a read-only key renew image links, and still refuses it a write", async () => {
      const key = await readOnlyKey("yavin-world");

      const links = await request(app.getHttpServer())
        .post("/v1/projects/yavin-world/export/image-links")
        .set("Authorization", `Bearer ${key}`)
        .send({ imageIds: [imageId] })
        .expect(200);
      const write = await request(app.getHttpServer())
        .patch("/v1/projects/yavin-world")
        .set("Authorization", `Bearer ${key}`)
        .send({ description: "Changed by a read-only key" })
        .expect(403);

      expect(links.body.images.map((i: { id: string }) => i.id)).toEqual([
        imageId,
      ]);
      expect(write.body.message).toBe("This API key is read-only");
    });

    it("lets a read-only key read the full export allowance", async () => {
      const key = await readOnlyKey("yavin-world");

      const res = await request(app.getHttpServer())
        .get("/v1/projects/yavin-world/export/allowance")
        .set("Authorization", `Bearer ${key}`)
        .expect(200);

      expect(res.body.state).toBe("allowed");
    });

    it("refuses a key that belongs to another project", async () => {
      await createProject(owner, "Other World");
      const key = await readOnlyKey("other-world");

      await request(app.getHttpServer())
        .get("/v1/projects/yavin-world/export")
        .set("Authorization", `Bearer ${key}`)
        .expect(403);
    });

    it("rate limits exports far below the default limit", async () => {
      const key = await readOnlyKey("yavin-world");
      const throttleSetting = process.env.THROTTLE_DISABLED;
      process.env.THROTTLE_DISABLED = "false";
      try {
        const statuses = await Promise.all(
          Array.from({ length: 8 }, () =>
            request(app.getHttpServer())
              .get("/v1/projects/yavin-world/export")
              .set("Authorization", `Bearer ${key}`)
              .then((res) => res.status),
          ),
        );

        // 2 a second; a window boundary during the burst can allow 2 more.
        const allowed = statuses.filter((s) => s === 200).length;
        expect(allowed).toBeGreaterThanOrEqual(1);
        expect(allowed).toBeLessThanOrEqual(4);
        expect(statuses.filter((s) => s === 429)).toHaveLength(8 - allowed);
      } finally {
        process.env.THROTTLE_DISABLED = throttleSetting;
      }
    });
  });
});
