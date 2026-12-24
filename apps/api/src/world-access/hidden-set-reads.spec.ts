import { readFileSync } from "fs";
import path from "path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { INestApplication } from "@nestjs/common";
import { TestingModule } from "@nestjs/testing";
import request from "supertest";
import type { Tx } from "../audit/record-snapshot";
import { PrismaService } from "../prisma/prisma.service";
import {
  cleanDatabase,
  createAuthenticatedUser,
  createTestApp,
} from "../test/helpers";
import { HIDDEN_SET_READS } from "./hidden-set-reads";
import { loadHiddenForReader, Visibility } from "./visibility";
import { visiblePictureIds } from "../images/image-visibility";
import { PICTURE_USE_READS } from "../images/picture-uses";

/*
 * The write-cost gate (changesWhatIsHidden) skips the before-and-after
 * comparison of what the public may not see when a change touches nothing
 * the hidden set is read from. That is only sound while HIDDEN_SET_READS
 * lists every model and field the loader reads, so this test records the
 * loader's queries and checks each one against it.
 */

/** Each model's fields, and the model each relation field points to. */
function schemaModels(): Map<string, Map<string, string | null>> {
  const schema = readFileSync(
    path.resolve(__dirname, "../../prisma/schema.prisma"),
    "utf8",
  );
  const models = new Map<string, Map<string, string | null>>();
  for (const block of schema.matchAll(/^model (\w+) \{([\s\S]*?)^\}/gm)) {
    const fields = new Map<string, string | null>();
    for (const line of block[2]!.split("\n")) {
      const match = /^\s+(\w+)\s+(\w+)(\[\])?\??/.exec(line);
      if (
        !match ||
        line.trim().startsWith("//") ||
        line.trim().startsWith("@@")
      )
        continue;
      fields.set(match[1]!, match[2]!);
    }
    models.set(block[1]!, fields);
  }
  // A field whose type is a model is a relation to that model.
  for (const fields of models.values()) {
    for (const [name, type] of fields) {
      fields.set(name, type && models.has(type) ? type : null);
    }
  }
  return models;
}

/**
 * A client that records each model field its queries read, as
 * `Model.field`; a read without `select` reads every stored field.
 */
function recordReads(prisma: PrismaService) {
  const models = schemaModels();
  const read = new Set<string>();
  /** A read without `select` reads every stored field of the model. */
  const everyField = (model: string) => {
    for (const [field, related] of models.get(model) ?? []) {
      if (!related) read.add(`${model}.${field}`);
    }
  };
  const note = (model: string, args: unknown) => {
    const fields = models.get(model);
    if (!fields || args === null || typeof args !== "object") return;
    for (const [key, value] of Object.entries(args)) {
      if (key === "include" && value && typeof value === "object") {
        for (const [relation, inner] of Object.entries(value)) {
          const related = fields.get(relation);
          if (!related) continue;
          read.add(`${model}.${relation}`);
          const selects =
            inner && typeof inner === "object" && "select" in inner;
          if (!selects) everyField(related);
          note(related, inner);
        }
      } else if (fields.has(key)) {
        read.add(`${model}.${key}`);
        const related = fields.get(key);
        if (related && value && typeof value === "object") {
          note(related, value);
          for (const inner of Object.values(value)) note(related, inner);
        }
      } else if (Array.isArray(value)) {
        // AND/OR lists.
        value.forEach((item) => note(model, item));
      } else {
        // where/select/orderBy, NOT, some/is, and filter operators.
        note(model, value);
      }
    }
  };
  const spied = prisma.$extends({
    query: {
      $allModels: {
        async $allOperations({ model, args, query }) {
          const select = (args as { select?: unknown } | undefined)?.select;
          if (!select) everyField(model);
          note(model, args);
          return query(args);
        },
      },
    },
  }) as unknown as Tx;

  return { spied, read };
}

describe("What the public hidden set is read from (integration)", () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let module: TestingModule;

  beforeAll(async () => {
    process.env.COLLABORATION_ENABLED = "true";
    ({ app, prisma, module } = await createTestApp());
    await cleanDatabase(prisma);
  });

  afterAll(async () => {
    delete process.env.COLLABORATION_ENABLED;
    await app.close();
  });

  it("reads only the models and fields HIDDEN_SET_READS declares", async () => {
    const owner = await createAuthenticatedUser(prisma, module);
    const created = await request(app.getHttpServer())
      .post("/v1/projects")
      .set("Cookie", owner.cookie)
      .set("x-csrf-token", owner.csrfToken)
      .send({ name: "Saltmere" })
      .expect(201);
    const projectId = created.body.id as string;
    // A world with something of every kind, so every query runs.
    const entity = await prisma.entity.create({
      data: {
        projectId,
        type: "CHARACTER",
        name: "Kael",
        slug: "kael",
        secret: true,
      },
    });
    const other = await prisma.entity.create({
      data: { projectId, type: "CHARACTER", name: "Vela", slug: "vela" },
    });
    const event = await prisma.timelineEvent.create({
      data: {
        projectId,
        name: "Feast",
        date: "1600-01-01",
        sortOrder: 0,
        secret: true,
      },
    });
    await prisma.era.create({
      data: {
        projectId,
        name: "Age",
        slug: "age",
        startDate: 1700,
        endDate: 1800,
      },
    });
    await prisma.entityName.create({
      data: {
        entityId: other.id,
        name: "Later",
        position: 0,
        startEventId: event.id,
      },
    });
    await prisma.entityStatus.create({
      data: {
        entityId: other.id,
        status: "Born",
        position: 0,
        date: "1000-01-01",
      },
    });
    await prisma.relationship.create({
      data: {
        projectId,
        sourceEntityId: entity.id,
        targetEntityId: other.id,
        label: "Knows",
        startEventId: event.id,
      },
    });
    await prisma.loreArticle.create({
      data: {
        projectId,
        title: "Lore",
        slug: "lore",
        content: "x",
        timelineEventId: event.id,
      },
    });
    await prisma.quest.createMany({
      data: [
        { projectId, name: "Relay", slug: "relay", shownToPlayers: true },
        { projectId, name: "Betrayal", slug: "betrayal" },
      ],
    });
    await prisma.conversation.create({
      data: { projectId, name: "Meeting", slug: "meeting" },
    });
    await prisma.project.update({
      where: { id: projectId },
      data: { publicUntilDate: "1500-01-01" },
    });

    const { spied, read } = recordReads(prisma);

    for (const audience of ["public", "player"] as const) {
      await loadHiddenForReader(
        spied,
        projectId,
        { audience, ownCharacterIds: [entity.id] },
        { uncached: true },
      );
    }

    const declared = new Set(
      Object.entries(HIDDEN_SET_READS).flatMap(([model, fields]) =>
        (fields as readonly string[]).map((field) => `${model}.${field}`),
      ),
    );
    expect([...read].filter((field) => !declared.has(field)).sort()).toEqual(
      [],
    );
    expect(read.size).toBeGreaterThan(20);
  });

  it("decides which pictures a reader may open from only what PICTURE_USES and HIDDEN_SET_READS declare", async () => {
    const owner = await createAuthenticatedUser(prisma, module, {
      email: "pictures@example.com",
    });
    const created = await request(app.getHttpServer())
      .post("/v1/projects")
      .set("Cookie", owner.cookie)
      .set("x-csrf-token", owner.csrfToken)
      .send({ name: "Pictured" })
      .expect(201);
    const projectId = created.body.id as string;
    const image = await prisma.image.create({
      data: {
        projectId,
        storageKey: `test/${projectId}.png`,
        contentType: "image/png",
        byteSize: 1,
        width: 1,
        height: 1,
      },
    });
    const mention = `![x](image:${image.id})`;
    // A use of every kind, so every query runs and finds a row.
    const place = await prisma.entity.create({
      data: {
        projectId,
        type: "LOCATION",
        name: "Bay",
        slug: "bay",
        summary: mention,
      },
    });
    await prisma.entityImage.create({
      data: { projectId, entityId: place.id, imageId: image.id, position: 0 },
    });
    await prisma.map.create({
      data: {
        projectId,
        name: "Bay Map",
        slug: "bay-map",
        imageId: image.id,
        locationId: place.id,
        width: 1,
        height: 1,
      },
    });
    await prisma.loreArticle.create({
      data: { projectId, title: "Lore", slug: "lore", content: mention },
    });
    await prisma.timelineEvent.create({
      data: {
        projectId,
        name: "Feast",
        date: "1000-01-01",
        sortOrder: 0,
        description: mention,
      },
    });
    await prisma.era.create({
      data: {
        projectId,
        name: "Age",
        slug: "age",
        startDate: 0,
        endDate: 10,
        description: mention,
      },
    });
    const work = await prisma.work.create({
      data: {
        projectId,
        title: "Book",
        slug: "book",
        chronologicalOrder: 1,
        releaseOrder: 1,
        synopsis: mention,
        publishManuscript: true,
      },
    });
    const chapter = await prisma.chapter.create({
      data: { projectId, workId: work.id, title: "One", sequenceNumber: 1 },
    });
    await prisma.scene.create({
      data: {
        projectId,
        chapterId: chapter.id,
        sequenceNumber: 1,
        description: mention,
        content: mention,
      },
    });
    const plotline = await prisma.plotline.create({
      data: { projectId, name: "Arc", slug: "arc", description: mention },
    });
    await prisma.plotPoint.create({
      data: {
        projectId,
        plotlineId: plotline.id,
        sequenceNumber: 1,
        title: "Turn",
        description: mention,
      },
    });
    await prisma.quest.create({
      data: {
        projectId,
        name: "Relay",
        slug: "relay",
        summary: mention,
        shownToPlayers: true,
      },
    });
    const { spied, read } = recordReads(prisma);

    const opened = [];
    for (const audience of ["public", "player"] as const) {
      const hidden = await loadHiddenForReader(
        prisma,
        projectId,
        { audience },
        { uncached: true },
      );
      opened.push(
        await visiblePictureIds(
          spied,
          projectId,
          Visibility.of(audience, hidden),
          [image.id],
        ),
      );
    }

    const declared = new Set(
      [HIDDEN_SET_READS, PICTURE_USE_READS].flatMap((reads) =>
        Object.entries(reads).flatMap(([model, fields]) =>
          (fields as readonly string[]).map((field) => `${model}.${field}`),
        ),
      ),
    );
    expect(opened).toEqual([new Set([image.id]), new Set([image.id])]);
    expect([...read].filter((field) => !declared.has(field)).sort()).toEqual(
      [],
    );
  });
});
