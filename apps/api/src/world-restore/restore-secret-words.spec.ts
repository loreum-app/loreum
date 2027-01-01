import type { INestApplication } from "@nestjs/common";
import type { TestingModule } from "@nestjs/testing";
import type { WorldRestore } from "@loreum/types";
import {
  afterAll,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest";
import { recordedTables } from "../audit/record-snapshot";
import {
  AUTHORS_TEXTS,
  OPEN_NAMES,
  OPEN_TEXTS,
} from "../audit/words-now-secret";
import { PrismaService } from "../prisma/prisma.service";
import { cleanDatabase, createTestApp } from "../test/helpers";
import { InMemoryImageStorage } from "../test/in-memory-image-storage";
import { questWorld, type QuestWorld } from "../test/quest-world";
import { latestChange, restoresOf } from "../test/restores";
import { worldMembersFixture } from "../test/world-members";

const WORDS = "The king murdered his brother.";
const FLAGS = [
  "MAP_LAYERS_ENABLED",
  "QUESTS_ENABLED",
  "COLLABORATION_ENABLED",
  "SECRET_SECTIONS_ENABLED",
  "WORLD_RESTORE_ENABLED",
];
const section = "king".padEnd(24, "0");
/** What readers can open and search doesn't find. */
const NOT_INDEXED = {
  tables: [
    "project",
    "entityImage",
    "treeLevel",
    "itemType",
    "entityFieldSchema",
    "loreCategory",
    "sceneCharacter",
    "timelineEventEntity",
  ],
  columns: [
    "entity.kind",
    "character.status",
    "character.age",
    "character.gender",
    "character.pronouns",
    "organization.status",
    "relationship.metadata",
  ],
};

describe("Words that were moved into a secret since the moment (integration)", () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let module: TestingModule;
  let world: QuestWorld;
  const { previewBefore, confirm, settled } = restoresOf((...request) =>
    world.call(...request),
  );

  beforeAll(async () => {
    for (const flag of FLAGS) vi.stubEnv(flag, "true");
    ({ app, prisma, module } = await createTestApp({
      imageStorage: new InMemoryImageStorage(),
    }));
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

  const save = async (
    method: "post" | "patch" | "put" | "delete",
    path: string,
    body?: object,
  ) => {
    const res = await world.call(method, path, body);
    if (res.status >= 300) {
      throw new Error(`${path}: ${res.status} ${res.text}`);
    }
    return latestChange(prisma, world.projectId);
  };
  const choose = async (
    { id, preview }: WorldRestore,
    choice: "keep" | "restore",
  ) => {
    const texts = Object.fromEntries(
      preview!.exposures.map(({ key }) => [key, choice]),
    );
    const { body } = await world
      .call("patch", `/restores/${id}`, { texts })
      .expect(200);
    return confirm(await settled(body.id as string));
  };
  const asked = ({ preview }: WorldRestore) =>
    preview!.exposures.map(({ record, passages, comesBack }) => ({
      name: record.name,
      passages,
      comesBack,
    }));

  /** Where an author can put words that readers must not find. */
  const PLACES: [string, () => Promise<unknown>][] = [
    ["its own notes", () => save("patch", "/entities/mira", { notes: WORDS })],
    [
      "its own secrets",
      () => save("patch", "/entities/mira", { secrets: `Sh. ${WORDS}` }),
    ],
    [
      "another record that is secret",
      () =>
        save("post", "/lore", { title: "Plans", content: WORDS, secret: true }),
    ],
    [
      "a secret section of another record",
      () =>
        save("post", "/lore", {
          title: "Plans",
          content: `Open.\n\n<!-- loreum:section ${section} -->`,
          sections: [{ id: section, field: "content", body: WORDS }],
        }),
    ],
    [
      "the notes of a quest",
      () => save("post", "/quests", { name: "Relay", notes: WORDS }),
    ],
    [
      "a secret status change",
      async () => {
        const { body } = await world
          .call("post", "/timeline", { name: "Landing", date: "1200-04-02" })
          .expect(201);
        await save("patch", "/entities/mira", {
          statuses: [{ status: WORDS, eventId: body.id, secret: true }],
        });
      },
    ],
  ];

  it.each(PLACES)("asks when they are in %s", async (_place, move) => {
    await world.entity("CHARACTER", "Mira", { description: WORDS });
    const from = await save("patch", "/entities/mira", {
      description: "Dives.",
    });
    await move();

    const preview = await previewBefore(from);

    expect(asked(preview)).toEqual([
      { name: "Mira", passages: [WORDS], comesBack: false },
    ]);
    await world
      .call("post", `/restores/${preview.id}/apply`, {
        seen: preview.preview!.seen,
      })
      .expect(400);
  });

  it("asks when the secret record that got them was deleted again", async () => {
    await world.entity("CHARACTER", "Mira", { description: WORDS });
    const from = await save("patch", "/entities/mira", { description: "" });
    await save("post", "/lore", {
      title: "Plans",
      content: WORDS,
      secret: true,
    });
    await save("delete", "/lore/plans");

    expect(asked(await previewBefore(from))).toMatchObject([
      { passages: [WORDS] },
    ]);
  });

  it("doesn't ask about words that readers can still read in the record", async () => {
    await world.entity("CHARACTER", "Mira", { description: WORDS });
    const from = await save("patch", "/entities/mira", {
      description: `${WORDS} He fled.`,
    });
    await save("patch", "/entities/mira", { notes: WORDS });

    expect(asked(await previewBefore(from))).toEqual([]);
  });

  it("doesn't ask about a text that only authors read", async () => {
    await world.entity("CHARACTER", "Mira", { notes: WORDS });
    const from = await save("patch", "/entities/mira", { notes: "Nothing." });
    await save("patch", "/entities/mira", { secrets: WORDS });

    expect(asked(await previewBefore(from))).toEqual([]);
  });

  it("doesn't ask about a record that is secret now", async () => {
    await world.entity("CHARACTER", "Mira", { description: WORDS });
    const from = await save("patch", "/entities/mira", {
      description: "Dives.",
      notes: WORDS,
      secret: true,
    });

    expect(asked(await previewBefore(from))).toEqual([]);
  });

  it("asks about a sentence of two words when a secret of the record has it alone", async () => {
    await world.entity("CHARACTER", "Mira", {
      description: "She lies. She dives.",
    });
    await world.entity("CHARACTER", "Kael", { notes: "She dives." });
    const from = await save("patch", "/entities/mira", {
      description: "Nothing.",
      notes: "She lies.",
    });

    expect(asked(await previewBefore(from))).toMatchObject([
      { passages: ["She lies."] },
    ]);
  });

  it("asks about a name that is the name of a secret now", async () => {
    await world.entity("CHARACTER", "The Gull");
    const from = await save("patch", "/entities/the-gull", { name: "Mira" });
    await world.entity("CHARACTER", "The Gull", { secret: true });

    const preview = await previewBefore(from);
    expect(asked(preview)).toMatchObject([
      { name: "The Gull", passages: ["The Gull"] },
    ]);
    await choose(preview, "keep");

    expect(
      await prisma.entity.findMany({ select: { name: true, slug: true } }),
    ).toEqual([{ name: "Mira", slug: "mira" }]);
  });

  it("keeps today's other name when the earlier one is the name of a secret now", async () => {
    const event = await world
      .call("post", "/timeline", { name: "Landing", date: "1200-04-02" })
      .expect(201);
    const start = { eventId: event.body.id as string };
    await world.entity("CHARACTER", "Mira", {
      names: [{ name: "The Gull", start }],
    });
    const { id } = await prisma.entityName.findFirstOrThrow();
    const from = await save("patch", "/entities/mira", {
      names: [{ id, name: "The Diver", start }],
    });
    await world.entity("CHARACTER", "The Gull", { secret: true });

    const preview = await previewBefore(from);
    expect(asked(preview)).toMatchObject([
      { name: "Mira", passages: ["The Gull"] },
    ]);
    await choose(preview, "keep");

    expect(
      await prisma.entityName.findMany({ select: { name: true, slug: true } }),
    ).toEqual([{ name: "The Diver", slug: "the-diver" }]);
  });

  describe("that name a level line of a skill tree", () => {
    const tree = { type: "skill", link: null };
    let spark = "";
    const lines = () =>
      prisma.treeLevel.findMany({
        orderBy: { forward: "asc" },
        select: { forward: true, level: true, name: true },
      });
    const addLine = (line: object) =>
      save("post", "/relationships/tree/levels", {
        ...tree,
        ...line,
        others: [{ entityId: spark, forward: 0, side: 0 }],
      });
    const moveSpark = (side: number) =>
      save("put", "/relationships/tree/places", {
        ...tree,
        moved: [{ entityId: spark, forward: 0, side }],
        others: [],
      });

    beforeEach(async () => {
      const { body } = await world
        .call("post", "/entity-types", { name: "Skill" })
        .expect(201);
      ({ id: spark } = await world.entity("ITEM", "Spark", {
        item: { itemTypeId: body.id },
      }));
      await addLine({ level: 5, forward: 100 });
      await addLine({ name: "The Gull", forward: 200 });
    });

    /** Gives the line another name, and its first name to a secret record. */
    const renameLine = async () => {
      const { id } = await prisma.treeLevel.findFirstOrThrow({
        where: { name: "The Gull" },
      });
      const from = await save("patch", `/relationships/tree/levels/${id}`, {
        ...tree,
        name: "Bronze Age",
      });
      await world.entity("CHARACTER", "The Gull", { secret: true });
      return from;
    };

    it("leaves the tree as it is now when the author keeps them from readers", async () => {
      const from = await renameLine();
      await addLine({ name: "Iron Age", forward: 300 });
      await moveSpark(40);

      const preview = await previewBefore(from);
      expect(asked(preview)).toEqual([
        { name: "Skill", passages: ["The Gull"], comesBack: false },
      ]);
      await choose(preview, "keep");

      expect(await lines()).toEqual([
        { forward: 100, level: 5, name: null },
        { forward: 200, level: null, name: "Bronze Age" },
        { forward: 300, level: null, name: "Iron Age" },
      ]);
      expect((await prisma.treePlace.findFirstOrThrow()).side).toBe(40);
    });

    it("takes a card out of the kept tree when its record goes away", async () => {
      const from = await renameLine();
      const { itemTypeId } = await prisma.item.findFirstOrThrow();
      const ember = await world.entity("ITEM", "Ember", {
        item: { itemTypeId },
      });
      await save("put", "/relationships/tree/places", {
        ...tree,
        moved: [{ entityId: ember.id, forward: 150, side: 0 }],
        others: [],
      });

      await choose(await previewBefore(from), "keep");

      expect(
        await prisma.treePlace.findMany({ select: { entityId: true } }),
      ).toEqual([{ entityId: spark }]);
    });

    it("shows them again when the author says so", async () => {
      const from = await renameLine();

      await choose(await previewBefore(from), "restore");

      expect((await lines()).map(({ name }) => name)).toEqual([
        null,
        "The Gull",
      ]);
    });

    it("brings a deleted tree back without them when the author keeps them from readers", async () => {
      const from = await save("delete", "/entity-types/skill?entities=delete");
      await world.entity("CHARACTER", "The Gull", { secret: true });

      const preview = await previewBefore(from);
      expect(asked(preview)).toEqual([
        { name: "Skill", passages: ["The Gull"], comesBack: true },
      ]);
      await choose(preview, "keep");

      expect(await lines()).toEqual([{ forward: 100, level: 5, name: null }]);
      expect(await prisma.treePlace.count()).toBe(1);
    });
  });

  describe("that name or label something else readers see", () => {
    const create = async (path: string, body: object) =>
      (await world.call("post", path, body).expect(201)).body as {
        id: string;
        slug: string;
      };
    const work = (title: string) =>
      create("/storyboard/works", {
        title,
        chronologicalOrder: 1,
        releaseOrder: 1,
      });
    const chapter = async (title: string) => {
      const { slug } = await work("Season One");
      return create(`/storyboard/works/${slug}/chapters`, {
        title,
        sequenceNumber: 1,
      });
    };
    const scene = async (title: string) =>
      create("/storyboard/scenes", {
        chapterId: (await chapter("Landfall")).id,
        sequenceNumber: 1,
        title,
      });
    const point = async (title: string) => {
      const { slug } = await create("/storyboard/plotlines", { name: "Vote" });
      return create(`/storyboard/plotlines/${slug}/points`, { title });
    };
    const map = async (name: string) =>
      create("/maps", { name, imageId: await world.picture() });
    const layer = async (name: string) => {
      await map("Coast");
      await save("post", "/maps/coast/layers", { name });
    };
    const region = async (name: string) => {
      await map("Coast");
      const points = [
        { x: 0.1, y: 0.1 },
        { x: 0.4, y: 0.1 },
        { x: 0.4, y: 0.4 },
      ];
      await save("patch", "/maps/coast/regions", {
        regions: [{ name, color: "red", shapes: [{ points }] }],
      });
    };
    const route = async (name: string) => {
      await map("Coast");
      for (const [at, place] of ["Harbor", "Reef"].entries()) {
        const { slug } = await world.entity("LOCATION", place);
        await save("put", `/maps/coast/pins/${slug}`, {
          x: 0.2 + at / 2,
          y: 0.5,
        });
      }
      await save("post", "/maps/coast/routes", {
        fromSlug: "harbor",
        toSlug: "reef",
        waypoints: [],
        name,
      });
    };
    const layerId = async (name: string) =>
      (await prisma.mapLayer.findFirstOrThrow({ where: { name } })).id;
    const theRoute = async () =>
      `/maps/coast/routes/${(await prisma.mapRoute.findFirstOrThrow()).id}`;
    const type = (more: object) =>
      create("/entity-types", { name: "Skill", ...more });
    const field = (label: string) => ({
      fieldSchema: [{ key: "origin", label, type: "text" }],
    });
    const id = async (rows: Promise<{ id: string }>) => (await rows).id;

    interface Case {
      what: string;
      /** The record that the author is asked about. */
      record: string | null;
      make: (name: string) => Promise<unknown>;
      rename: (name: string) => Promise<string>;
      remove?: () => Promise<string>;
      /** What it is called, and its address when it has one. */
      stored: () => Promise<unknown>;
      kept: unknown;
      /** What it is when it comes back without the words. */
      back?: unknown;
    }
    const CASES: Case[] = [
      {
        what: "a work",
        record: "The Gull",
        make: work,
        rename: (title) =>
          save("patch", "/storyboard/works/the-gull", { title }),
        remove: () => save("delete", "/storyboard/works/the-gull"),
        stored: () =>
          prisma.work.findFirst({ select: { title: true, slug: true } }),
        kept: { title: "Mira", slug: "mira" },
        back: { title: "Work", slug: "work" },
      },
      {
        what: "a chapter",
        record: "The Gull",
        make: chapter,
        rename: async (title) =>
          save(
            "patch",
            `/storyboard/chapters/${await id(prisma.chapter.findFirstOrThrow())}`,
            { title },
          ),
        remove: async () =>
          save(
            "delete",
            `/storyboard/chapters/${await id(prisma.chapter.findFirstOrThrow())}`,
          ),
        stored: () => prisma.chapter.findFirst({ select: { title: true } }),
        kept: { title: "Mira" },
        back: { title: "Chapter" },
      },
      {
        what: "a scene",
        record: "The Gull",
        make: scene,
        rename: async (title) =>
          save(
            "patch",
            `/storyboard/scenes/${await id(prisma.scene.findFirstOrThrow())}`,
            { title },
          ),
        remove: async () =>
          save(
            "delete",
            `/storyboard/scenes/${await id(prisma.scene.findFirstOrThrow())}`,
          ),
        stored: () => prisma.scene.findFirst({ select: { title: true } }),
        kept: { title: "Mira" },
        back: { title: null },
      },
      {
        what: "a plotline",
        record: "The Gull",
        make: (name) => create("/storyboard/plotlines", { name }),
        rename: (name) =>
          save("patch", "/storyboard/plotlines/the-gull", { name }),
        remove: () => save("delete", "/storyboard/plotlines/the-gull"),
        stored: () =>
          prisma.plotline.findFirst({ select: { name: true, slug: true } }),
        kept: { name: "Mira", slug: "mira" },
        back: { name: "Plotline", slug: "plotline" },
      },
      {
        what: "a plot point",
        record: "The Gull",
        make: point,
        rename: async (title) =>
          save(
            "patch",
            `/storyboard/points/${await id(prisma.plotPoint.findFirstOrThrow())}`,
            { title },
          ),
        remove: async () =>
          save(
            "delete",
            `/storyboard/points/${await id(prisma.plotPoint.findFirstOrThrow())}`,
          ),
        stored: () => prisma.plotPoint.findFirst({ select: { title: true } }),
        kept: { title: "Mira" },
        back: { title: "Plot point" },
      },
      {
        what: "a map",
        record: "The Gull",
        make: map,
        rename: (name) => save("patch", "/maps/the-gull", { name }),
        remove: () => save("delete", "/maps/the-gull"),
        stored: () =>
          prisma.map.findFirst({ select: { name: true, slug: true } }),
        kept: { name: "Mira", slug: "mira" },
        back: { name: "Map", slug: "map" },
      },
      {
        what: "a layer of a map",
        record: "Coast",
        make: layer,
        rename: async (name) =>
          save("patch", `/maps/coast/layers/${await layerId("The Gull")}`, {
            name,
          }),
        remove: async () =>
          save("delete", `/maps/coast/layers/${await layerId("The Gull")}`),
        stored: () =>
          prisma.mapLayer.findFirst({
            where: { name: { in: ["The Gull", "Mira"] } },
            select: { name: true, secret: true },
          }),
        kept: { name: "Mira", secret: false },
        back: { name: "The Gull", secret: true },
      },
      {
        what: "a region of a map",
        record: "Coast",
        make: region,
        rename: async (name) =>
          save("patch", "/maps/coast/regions", {
            regions: [
              { id: await id(prisma.mapRegion.findFirstOrThrow()), name },
            ],
          }),
        remove: async () =>
          save(
            "delete",
            `/maps/coast/regions/${await id(prisma.mapRegion.findFirstOrThrow())}`,
          ),
        stored: () => prisma.mapRegion.findFirst({ select: { name: true } }),
        kept: { name: "Mira" },
        back: { name: "Map region" },
      },
      {
        what: "a route of a map",
        record: "Coast",
        make: route,
        rename: async (name) => save("patch", await theRoute(), { name }),
        remove: async () => save("delete", await theRoute()),
        stored: () => prisma.mapRoute.findFirst({ select: { name: true } }),
        kept: { name: "Mira" },
        back: { name: null },
      },
      {
        what: "a tag",
        record: "The Gull",
        make: (name) => create("/tags", { name }),
        rename: (name) => save("patch", "/tags/The%20Gull", { name }),
        remove: () => save("delete", "/tags/The%20Gull"),
        stored: () => prisma.tag.findFirst({ select: { name: true } }),
        kept: { name: "Mira" },
        back: { name: "Tag" },
      },
      {
        what: "a lore category",
        record: "The Gull",
        make: (name) => create("/lore-categories", { name }),
        rename: async (name) =>
          save(
            "patch",
            `/lore-categories/${await id(prisma.loreCategory.findFirstOrThrow({ where: { name: "The Gull" } }))}`,
            { name },
          ),
        remove: async () =>
          save(
            "delete",
            `/lore-categories/${await id(prisma.loreCategory.findFirstOrThrow({ where: { name: "The Gull" } }))}`,
          ),
        stored: () =>
          prisma.loreCategory.findFirst({
            where: { name: { in: ["The Gull", "Mira", "Lore category"] } },
            select: { name: true },
          }),
        kept: { name: "Mira" },
        back: { name: "Lore category" },
      },
      {
        what: "a type of item",
        record: "The Gull",
        make: (name) => type({ name }),
        rename: (name) => save("patch", "/entity-types/the-gull", { name }),
        remove: () => save("delete", "/entity-types/the-gull"),
        stored: () =>
          prisma.itemType.findFirst({ select: { name: true, slug: true } }),
        kept: { name: "Mira", slug: "mira" },
        back: { name: "Entity type", slug: "entity-type" },
      },
      {
        what: "the description of a type",
        record: "Skill",
        make: () => type({ description: WORDS }),
        rename: (description) =>
          save("patch", "/entity-types/skill", { description }),
        remove: () => save("delete", "/entity-types/skill"),
        stored: () =>
          prisma.itemType.findFirst({
            select: { name: true, description: true },
          }),
        kept: { name: "Skill", description: "Mira" },
        back: { name: "Skill", description: null },
      },
      {
        what: "a field of a type",
        record: "Skill",
        make: (label) => type(field(label)),
        rename: (label) => save("patch", "/entity-types/skill", field(label)),
        remove: () => save("delete", "/entity-types/skill"),
        stored: async () =>
          (
            (await prisma.itemType.findFirstOrThrow()).fieldSchema as {
              label: string;
            }[]
          ).map(({ label }) => label),
        kept: ["Mira"],
        back: [],
      },
      {
        what: "a field of characters",
        record: null,
        make: (label) => save("put", "/entity-schemas/character", field(label)),
        rename: (label) =>
          save("put", "/entity-schemas/character", field(label)),
        stored: async () =>
          (
            (await prisma.entityFieldSchema.findFirstOrThrow()).fieldSchema as {
              label: string;
            }[]
          ).map(({ label }) => label),
        kept: ["Mira"],
      },
      {
        what: "the age of a character",
        record: "Kael",
        make: () =>
          world.entity("CHARACTER", "Kael", { character: { age: WORDS } }),
        rename: (age) =>
          save("patch", "/entities/kael", { character: { age } }),
        stored: () => prisma.character.findFirst({ select: { age: true } }),
        kept: { age: "Mira" },
      },
    ];
    /** Puts the words, and the name, where only authors read them. */
    const hide = async () => {
      await world.entity("CHARACTER", "The Gull", {
        secret: true,
        summary: WORDS,
      });
    };

    it.each(CASES)(
      "asks about $what and leaves it as it is now when the author keeps the words from readers",
      async ({ record, make, rename, stored, kept }) => {
        await make("The Gull");
        const from = await rename("Mira");
        await hide();

        const preview = await previewBefore(from);
        expect(asked(preview)).toEqual([
          {
            name: record,
            passages: [expect.stringMatching(/^(The Gull|The king .*)$/)],
            comesBack: false,
          },
        ]);
        await choose(preview, "keep");

        expect(await stored()).toEqual(kept);
      },
    );

    it.each(CASES.filter(({ remove }) => remove))(
      "brings $what back without the words when the author keeps them from readers",
      async ({ make, remove, stored, back }) => {
        await make("The Gull");
        const from = await remove!();
        await hide();

        const preview = await previewBefore(from);
        expect(asked(preview)).toHaveLength(1);
        await choose(preview, "keep");

        expect(await stored()).toEqual(back);
      },
    );

    it("asks about the world and leaves its name as it is now when the author keeps the words from readers", async () => {
      // A new name gives the world a new address.
      let address = world.slug;
      const members = worldMembersFixture(app, prisma, module);
      const call = (method: "get" | "post" | "patch", path: string) =>
        members.as(world.owner, method, `/v1/projects/${address}${path}`);
      const rename = async (name: string) => {
        const { body } = await call("patch", "").send({ name }).expect(200);
        address = body.slug as string;
        return latestChange(prisma, world.projectId);
      };
      await rename("The Gull");
      const from = await rename("Mira");
      await call("post", "/entities")
        .send({ type: "CHARACTER", name: "The Gull", secret: true })
        .expect(201);
      const restores = restoresOf((method, path, body) =>
        body ? call(method, path).send(body) : call(method, path),
      );

      const preview = await restores.previewBefore(from);
      expect(asked(preview)).toMatchObject([
        { name: "The Gull", passages: ["The Gull"] },
      ]);
      const { body } = await call("patch", `/restores/${preview.id}`)
        .send({ texts: { [preview.preview!.exposures[0]!.key]: "keep" } })
        .expect(200);
      await restores.confirm(await restores.settled(body.id as string));

      expect(
        await prisma.project.findFirst({ select: { name: true, slug: true } }),
      ).toEqual({ name: "Mira", slug: "mira" });
    });

    it("gives a tag that stays another name when its own goes back to a tag that had it", async () => {
      await create("/tags", { name: "The Gull" });
      await create("/tags", { name: "Mira" });
      const from = await save("patch", "/tags/Mira", { name: "Harbor" });
      await save("patch", "/tags/The%20Gull", { name: "Mira" });
      await hide();

      await choose(await previewBefore(from), "keep");

      expect(
        (await prisma.tag.findMany({ orderBy: { name: "asc" } })).map(
          ({ name }) => name,
        ),
      ).toEqual(["Mira", "Mira 2"]);
    });

    it("gives each of two types that come back a name of its own", async () => {
      await type({ name: "The Gull" });
      await type({ name: "Saltmere" });
      const from = await save("delete", "/entity-types/the-gull");
      await save("delete", "/entity-types/saltmere");
      await hide();
      await world.entity("LOCATION", "Saltmere", { secret: true });

      await choose(await previewBefore(from), "keep");

      expect(
        await prisma.itemType.findMany({
          orderBy: { slug: "asc" },
          select: { name: true, slug: true },
        }),
      ).toEqual([
        { name: "Entity type", slug: "entity-type" },
        { name: "Entity type 2", slug: "entity-type-2" },
      ]);
    });

    it("opens the tree of a link field that its type comes back without", async () => {
      const { id: itemTypeId } = await type({
        fieldSchema: [
          { key: "school", label: "The Gull", type: "entity_ref" },
          { key: "cost", label: "Cost", type: "number" },
        ],
      });
      const fire = await world.entity("LOCATION", "Fire");
      const spark = await world.entity("ITEM", "Spark", {
        item: { itemTypeId, fields: { school: fire.id, cost: 3 } },
      });
      const moved = [{ entityId: spark.id, forward: 40, side: 20 }];
      for (const link of [null, { field: "school", entityId: fire.id }]) {
        await save("put", "/relationships/tree/places", {
          type: "skill",
          link,
          moved,
          others: [],
        });
      }
      const from = await save("delete", "/entity-types/skill?entities=delete");
      await hide();

      const restored = await choose(await previewBefore(from), "keep");

      const query = `/relationships/tree?type=skill`;
      for (const path of [
        query,
        `${query}&linkField=school&linkEntityId=${fire.id}`,
      ]) {
        const { body } = await world.call("get", path).expect(200);
        expect(body.places).toEqual(moved);
      }
      const { body } = await world.call("get", "/entity-types/skill");
      expect(
        body.fieldSchema.map(({ label }: { label: string }) => label),
      ).toEqual(["Cost"]);
      await world.call("get", "/entities/spark").expect(200);
      expect(restored.status).toBe("done");
      await confirm(
        await previewBefore(await latestChange(prisma, world.projectId)),
      );
      expect(await prisma.itemType.count()).toBe(0);
    });

    it("leaves a region on the layer that is secret now", async () => {
      await region("The Gull");
      await save("post", "/maps/coast/layers", { name: "Plans" });
      const plans = await layerId("Plans");
      await save("patch", `/maps/coast/layers/${plans}`, { secret: true });
      const { id: regionId } = await prisma.mapRegion.findFirstOrThrow();
      const from = await save("patch", "/maps/coast/regions", {
        regions: [{ id: regionId, layerId: plans, color: "blue" }],
      });

      const preview = await previewBefore(from);
      expect(asked(preview)).toEqual([]);
      await confirm(preview);

      expect(
        await prisma.mapRegion.findFirst({
          select: { color: true, layerId: true },
        }),
      ).toEqual({ color: "red", layerId: plans });
    });

    /** Puts an open region at a secret place. */
    const regionAtVault = async () => {
      await region("The Gull");
      const { slug } = await world.entity("LOCATION", "The Vault", {
        secret: true,
      });
      const { id: regionId } = await prisma.mapRegion.findFirstOrThrow();
      const from = await save("patch", "/maps/coast/regions", {
        regions: [{ id: regionId, entitySlug: slug }],
      });
      return { from, regionId };
    };

    it("gives a region a plain name when it is no longer at a secret place and the author keeps its name from readers", async () => {
      const { from } = await regionAtVault();

      const preview = await previewBefore(from);
      expect(asked(preview)).toEqual([
        { name: "Coast", passages: ["The Gull"], comesBack: false },
      ]);
      await choose(preview, "keep");

      expect(
        await prisma.mapRegion.findFirst({
          select: { name: true, entityId: true },
        }),
      ).toEqual({ name: "Map region", entityId: null });
    });

    it("asks about a region that was deleted from a secret place", async () => {
      const { from, regionId } = await regionAtVault();
      await save("delete", `/maps/coast/regions/${regionId}`);

      expect(asked(await previewBefore(from))).toEqual([
        { name: "Coast", passages: ["The Gull"], comesBack: false },
      ]);
    });

    it("asks about a name that only a region on a secret layer has now", async () => {
      await region(WORDS);
      await save("post", "/maps/coast/layers", { name: "Plans" });
      const plans = await layerId("Plans");
      await save("patch", `/maps/coast/layers/${plans}`, { secret: true });
      await create("/tags", { name: WORDS });
      const { id: regionId } = await prisma.mapRegion.findFirstOrThrow();
      await save("patch", "/maps/coast/regions", {
        regions: [{ id: regionId, layerId: plans }],
      });
      const from = await save("patch", `/tags/${encodeURIComponent(WORDS)}`, {
        name: "Mira",
      });

      expect(asked(await previewBefore(from))).toEqual([
        { name: WORDS, passages: [WORDS], comesBack: false },
      ]);
    });

    it("asks about the name of a region on a secret layer of a map that was made and deleted since", async () => {
      await create("/tags", { name: WORDS });
      const from = await save("patch", `/tags/${encodeURIComponent(WORDS)}`, {
        name: "Mira",
      });
      await region(WORDS);
      await save("post", "/maps/coast/layers", { name: "Plans" });
      const plans = await layerId("Plans");
      await save("patch", `/maps/coast/layers/${plans}`, { secret: true });
      const { id: regionId } = await prisma.mapRegion.findFirstOrThrow();
      await save("patch", "/maps/coast/regions", {
        regions: [{ id: regionId, layerId: plans }],
      });
      await save("delete", "/maps/coast");

      expect(asked(await previewBefore(from))).toEqual([
        { name: WORDS, passages: [WORDS], comesBack: false },
      ]);
    });

    it("restores a status with the changes of status when the author keeps other words from readers", async () => {
      const at = async (name: string, date: string) =>
        (await create("/timeline", { name, date })).id;
      const [birth, death] = [
        await at("Birth", "2100-01-01"),
        await at("Death", "2150-01-01"),
      ];
      await world.entity("CHARACTER", "Kael", {
        summary: WORDS,
        character: { status: "alive" },
        statuses: [{ status: "Alive", eventId: birth }],
      });
      const { id: statusId } = await prisma.entityStatus.findFirstOrThrow();
      const from = await save("patch", "/entities/kael", {
        summary: "Dives.",
        character: { status: "deceased" },
        statuses: [{ id: statusId, status: "Deceased", eventId: death }],
      });
      await hide();

      await choose(await previewBefore(from), "keep");

      const { body } = await world.call("get", "/entities/kael").expect(200);
      expect(body).toMatchObject({
        summary: "Dives.",
        character: { status: "alive" },
        statuses: [{ status: "Alive", eventId: birth, secret: false }],
      });
    });

    it("makes a status secret that goes back to secret words", async () => {
      const { id: eventId } = await create("/timeline", {
        name: "Raid",
        date: "2150-01-01",
      });
      await world.entity("CHARACTER", "Kael", {
        statuses: [{ status: WORDS, eventId }],
      });
      const { id: statusId } = await prisma.entityStatus.findFirstOrThrow();
      const from = await save("patch", "/entities/kael", {
        statuses: [{ id: statusId, status: "Alive", eventId }],
      });
      await hide();

      await choose(await previewBefore(from), "keep");

      expect(
        await prisma.entityStatus.findMany({
          select: { status: true, secret: true },
        }),
      ).toEqual([{ status: WORDS, secret: true }]);
    });

    it("leaves a character without a kind that the restored world doesn't have", async () => {
      const kinds = (names: string[]) =>
        save("put", "/entity-schemas/character/kinds", { kinds: names });
      await kinds(["Gull folk", "Sailor"]);
      await world.entity("CHARACTER", "Kael", {
        kind: "Gull folk",
        summary: WORDS,
      });
      const from = await save("patch", "/entities/kael", {
        kind: "Sailor",
        summary: "Dives.",
      });
      await kinds(["Gull folk", "Sailor", "Diver"]);
      await save("patch", "/entities/kael", { kind: "Diver" });
      await hide();

      await choose(await previewBefore(from), "keep");

      expect(
        await prisma.entity.findFirst({
          where: { name: "Kael" },
          select: { kind: true, summary: true },
        }),
      ).toEqual({ kind: null, summary: "Dives." });
    });

    it("doesn't ask about what readers can't see because a place or a layer is secret", async () => {
      await map("Coast");
      const vault = await world.entity("LOCATION", "The Vault", {
        secret: true,
      });
      await save("post", "/maps/coast/layers", { name: "Plans" });
      const plans = await layerId("Plans");
      await save("patch", `/maps/coast/layers/${plans}`, { secret: true });
      const border = (x: number) => [
        {
          points: [
            { x, y: 0.1 },
            { x: x + 0.1, y: 0.1 },
            { x: x + 0.1, y: 0.4 },
          ],
        },
      ];
      await save("patch", "/maps/coast/regions", {
        regions: [
          {
            name: "The Vault",
            color: "red",
            entitySlug: vault.slug,
            shapes: border(0.1),
          },
          {
            name: "The Vault",
            color: "red",
            layerId: plans,
            shapes: border(0.5),
          },
        ],
      });
      const regions = await prisma.mapRegion.findMany();
      const from = await save("patch", "/maps/coast/regions", {
        regions: regions.map((one) => ({ id: one.id, name: "Hall" })),
      });

      expect(asked(await previewBefore(from))).toEqual([]);
    });
  });

  it("leaves the texts as they are now when the author says so", async () => {
    await world.entity("CHARACTER", "Mira", {
      summary: WORDS,
      description: "Then.",
    });
    const from = await save("patch", "/entities/mira", {
      summary: "Dives.",
      description: "Now.",
      notes: WORDS,
    });

    await choose(await previewBefore(from), "keep");

    expect(await prisma.entity.findFirstOrThrow()).toMatchObject({
      summary: "Dives.",
      description: "Now.",
    });
  });

  it("shows them again when the author says so", async () => {
    await world.entity("CHARACTER", "Mira", { summary: WORDS });
    const from = await save("patch", "/entities/mira", {
      summary: "Dives.",
      notes: WORDS,
    });

    await choose(await previewBefore(from), "restore");

    expect(await prisma.entity.findFirstOrThrow()).toMatchObject({
      summary: WORDS,
    });
  });

  it("brings a deleted record back secret when the author keeps its words from readers", async () => {
    await save("patch", "", { visibility: "PUBLIC" });
    await save("post", "/lore", { title: "Tides", content: WORDS });
    const from = await save("delete", "/lore/tides");
    await save("post", "/lore", {
      title: "Plans",
      content: WORDS,
      secret: true,
    });

    const preview = await previewBefore(from);
    expect(asked(preview)).toEqual([
      { name: "Tides", passages: [WORDS], comesBack: true },
    ]);
    await choose(preview, "keep");

    expect(
      await prisma.loreArticle.findMany({
        select: { title: true, content: true, secret: true },
      }),
    ).toEqual([{ title: "Tides", content: WORDS, secret: true }]);
  });

  it("points restored links at a name that stays", async () => {
    await world.entity("CHARACTER", "The Gull");
    await save("post", "/lore", {
      title: "Tides",
      content: "[[The Gull]] dives.",
    });
    const from = await save("patch", "/entities/the-gull", { name: "Mira" });
    await world.entity("CHARACTER", "The Gull", { secret: true });
    await save("patch", "/lore/tides", { content: "Nothing." });

    await choose(await previewBefore(from), "keep");

    expect((await prisma.loreArticle.findFirstOrThrow()).content).toBe(
      "[[Mira]] dives.",
    );
  });

  it("never quotes a member's private note", async () => {
    await world.entity("CHARACTER", "Mira", { description: WORDS });
    const from = await save("patch", "/entities/mira", { description: "" });
    const vela = await world.join("PLAYER", "Vela");
    await prisma.memberNote.create({
      data: {
        projectId: world.projectId,
        authorUserId: vela.userId,
        title: "Mine",
        body: WORDS,
      },
    });

    expect(asked(await previewBefore(from))).toEqual([]);
  });

  it("gives no preview while the search index lacks secrets", async () => {
    await world.entity("CHARACTER", "Mira", { description: WORDS });
    const from = await save("patch", "/entities/mira", { description: "" });
    const source = "entities";
    await prisma.searchFill.create({ data: { source } });
    try {
      const { body } = await world
        .call("post", "/restores", { beforeEntryId: from })
        .expect(201);

      const ended = await settled(body.id as string);
      expect(ended.status).toBe("failed");
      expect(ended.message).toMatch(/still preparing the search index/);
    } finally {
      await prisma.searchFill.deleteMany({ where: { source } });
    }
  });

  it("knows of each text whether the search index lets readers find it", async () => {
    const databaseName = new Map(
      recordedTables().map(({ table, name }) => [table, name]),
    );
    for (const [table, columns] of [
      ...Object.entries(OPEN_TEXTS),
      ...Object.entries(AUTHORS_TEXTS),
      ...Object.entries(OPEN_NAMES).map(([each, name]) => [each, [name]]),
    ] as [keyof typeof OPEN_TEXTS, string[]][]) {
      if (NOT_INDEXED.tables.includes(table)) continue;
      const indexed = columns.filter(
        (column) => !NOT_INDEXED.columns.includes(`${table}.${column}`),
      );
      const row = Object.fromEntries(
        indexed.map((column) => [
          column,
          ["customFields", "fields", "infobox", "beats"].includes(column)
            ? { some: `${column} words` }
            : `${column} words`,
        ]),
      );
      const parts = await prisma.$queryRaw<
        { txt: string; authors_only: boolean }[]
      >`SELECT "txt", "authors_only" FROM search_parts(
          ${databaseName.get(table)}, ${JSON.stringify({ id: "a", ...row })}::jsonb)
        WHERE "txt" IS NOT NULL`;
      const isAuthors = columns === AUTHORS_TEXTS[table];
      for (const column of indexed) {
        expect(
          parts.filter(({ txt }) => txt === `${column} words`),
          `${table}.${column}`,
        ).toEqual([{ txt: `${column} words`, authors_only: isAuthors }]);
      }
    }
  });
});
