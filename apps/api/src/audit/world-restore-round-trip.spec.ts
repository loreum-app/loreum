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
import { batchSizes } from "../prisma/batches";
import { omit } from "../common/utils/omit";
import { PrismaService } from "../prisma/prisma.service";
import { cleanDatabase, createTestApp } from "../test/helpers";
import {
  differences,
  placeOf,
  type StoredWorld,
} from "../test/history-coverage";
import { InMemoryImageStorage } from "../test/in-memory-image-storage";
import { clientId, questWorld, type QuestWorld } from "../test/quest-world";
import { AuditLedgerService } from "./audit-ledger.service";
import { recordedTables } from "./record-snapshot";
import { historyMark, planRestore } from "./restore-plan";

const TRIANGLE = [
  { x: 0.1, y: 0.1 },
  { x: 0.4, y: 0.1 },
  { x: 0.4, y: 0.4 },
];

interface State {
  label: string;
  rows: StoredWorld;
  /** The newest history entry then. */
  after: bigint;
}

/*
 * That a restore gives the world exactly as it was at a moment: every row of
 * every recorded table. The world has no secrets and nothing shared; what a
 * restore does about those on purpose is tested in world-restore.spec.ts.
 */
describe("A world restored to an earlier moment (integration)", () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let module: TestingModule;
  let ledger: AuditLedgerService;
  let world: QuestWorld;
  let states: State[];
  const usual = { ...batchSizes };

  beforeAll(async () => {
    for (const name of [
      "QUESTS_ENABLED",
      "COLLABORATION_ENABLED",
      "SECRET_SECTIONS_ENABLED",
      "MAP_LAYERS_ENABLED",
    ]) {
      vi.stubEnv(name, "true");
    }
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
    states = [];
  });

  afterEach(() => {
    Object.assign(batchSizes, usual);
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

  const newest = () =>
    prisma.ledgerEntry.findFirstOrThrow({
      where: { projectId: world.projectId },
      orderBy: { sequence: "desc" },
      omit: { sequence: false },
    });

  const undoLast = async () => {
    const { id, operationId } = await newest();
    return save("post", `/history/${operationId ?? id}/undo`);
  };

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

  /** Makes a change and keeps what the world is after it. */
  async function step(label: string, change: () => Promise<unknown>) {
    await change();
    states.push({
      label,
      rows: await storedWorld(),
      after: (await newest()).sequence,
    });
  }

  const planOf = (after: bigint) =>
    prisma.$transaction(
      async (tx) => ({
        mark: await historyMark(tx, world.projectId),
        plan: await planRestore(
          tx,
          world.projectId,
          { after },
          { beforeSittings: [], keepTexts: new Set() },
        ),
      }),
      { timeout: 60_000 },
    );

  async function restoreTo({ after }: State) {
    const { mark, plan } = await planOf(after);
    expect(plan.unexplained).toEqual([]);
    const { id } = await prisma.worldRestore.create({
      data: {
        projectId: world.projectId,
        at: new Date(),
        afterSequence: after,
        status: "DONE",
        expiresAt: new Date(),
      },
    });
    await ledger.restoreWorld({
      projectId: world.projectId,
      restoreId: id,
      actor: { type: "user", id: world.owner.userId },
      plan,
      mark,
      accepted: new Set(),
      finish: async () => {},
    });
  }

  /** Conditions in other texts can still use the later names of a fact. */
  const withoutFormerNames = (rows: StoredWorld): StoredWorld =>
    new Map(
      [...rows].map(([place, row]) => [
        place,
        omit(row ?? {}, "formerNameKeys"),
      ]),
    );

  async function expectState(state: State) {
    expect(
      differences(
        withoutFormerNames(state.rows),
        withoutFormerNames(await storedWorld()),
      ),
      state.label,
    ).toEqual([]);
  }

  /**
   * Goes to each moment from the one before it in the list, so that a restore
   * starts from every kind of state, earlier restores included.
   */
  async function expectAllCanReturn() {
    const last = states.at(-1)!;
    for (const state of [...states].reverse()) {
      await restoreTo(state);
      await expectState(state);
    }
    // From the first state straight to the last.
    await restoreTo(last);
    await expectState(last);
  }

  /** Changes to people, dates, lore, types and maps. */
  async function changeTheWorld() {
    let flood = "";
    let mira = { id: "", slug: "" };
    let kael = { id: "", slug: "" };
    let tides = "";
    await step("an event and a tag", async () => {
      flood = (
        await save("post", "/timeline", { name: "Flood", date: "1200-04-02" })
      ).body.id;
      await save("post", "/tags", { name: "Harbour folk" });
    });
    await step("two characters", async () => {
      mira = await world.entity("CHARACTER", "Mira", {
        names: [{ name: "The Diver", start: { eventId: flood } }],
        statuses: [{ status: "Drowned", eventId: flood }],
      });
      kael = await world.entity("CHARACTER", "Kael");
    });
    await step("an article that links to them", async () => {
      tides = (
        await save("post", "/lore", {
          title: "Tides",
          content: "[[Mira]] and [[Kael]] know the tide.",
          entitySlugs: [mira.slug],
        })
      ).body.id;
      await save("post", "/relationships", {
        sourceEntitySlug: mira.slug,
        targetEntitySlug: kael.slug,
        label: "sister",
        targetLabel: "brother",
        start: { eventId: flood },
      });
    });
    await step("a rename that rewrites links", () =>
      save("patch", `/entities/${mira.slug}`, {
        name: "Mirabel",
        tags: ["Harbour folk"],
      }),
    );
    await step("names exchanged between two characters", async () => {
      const { slug } = await prisma.entity.findUniqueOrThrow({
        where: { id: mira.id },
      });
      await save("patch", `/entities/${slug}`, { name: "Someone" });
      await save("patch", `/entities/${kael.slug}`, { name: "Mirabel" });
      await save("patch", "/entities/someone", { name: "Kael" });
    });
    await step("a type of item with one item", async () => {
      await save("post", "/entity-types", {
        name: "Weapon",
        fieldSchema: [{ key: "damage", label: "Damage", type: "number" }],
      });
    });
    await step(
      "ready-made types, with the species of a character linked",
      async () => {
        const { slug } = await prisma.entity.findUniqueOrThrow({
          where: { id: kael.id },
        });
        await save("patch", `/entities/${slug}`, {
          character: { species: "Selkie" },
        });
        await save("post", "/ready-made-types", {
          types: ["species", "technology"],
          linkSpecies: true,
        });
      },
    );
    await step("a relationship that means something", async () => {
      const types = await world.call("get", "/ready-made-types");
      const type = types.body.types.find(
        ({ key }: { key: string }) => key === "technology",
      ).added.id;
      for (const name of ["Forge", "Kiln"]) {
        await world.entity("ITEM", name, { item: { itemTypeId: type } });
      }
      await save("post", "/relationships", {
        sourceEntitySlug: "forge",
        targetEntitySlug: "kiln",
        label: "needs",
        targetLabel: "is needed by",
        meaning: "needs",
      });
    });
    await step("a map with a layer, pins and a region", async () => {
      await save("post", "/maps", {
        name: "Coast",
        imageId: await world.picture(),
      });
      await world.entity("LOCATION", "Harbor");
      const layers = await save("post", "/maps/coast/layers", {
        name: "Trade",
      });
      const layerId = layers.body.find(
        (layer: { name: string }) => layer.name === "Trade",
      ).id;
      await save("put", "/maps/coast/pins/harbor", { x: 0.5, y: 0.5, layerId });
      await save("patch", "/maps/coast/regions", {
        regions: [
          { name: "Reach", color: "red", shapes: [{ points: TRIANGLE }] },
        ],
      });
    });
    await step("a deleted event", () => save("delete", `/timeline/${flood}`));
    await step("the undo of that", undoLast);
    await step("a deleted character", async () => {
      const { slug } = await prisma.entity.findUniqueOrThrow({
        where: { id: mira.id },
      });
      await save("delete", `/entities/${slug}`);
    });
    await step("a deleted article and map", async () => {
      const { slug } = await prisma.loreArticle.findUniqueOrThrow({
        where: { id: tides },
      });
      await save("delete", `/lore/${slug}`);
      await save("delete", "/maps/coast");
    });
    await step("another character with the freed name", () =>
      world.entity("CHARACTER", "Kael"),
    );
  }

  /** Changes to works, quests, conversations, story facts and scripts. */
  async function changeTheStory() {
    const [ARRIVE, LEAVE] = [clientId("cardarrive"), clientId("cardleave")];
    const [HELLO, AGREE] = [clientId("linehello"), clientId("lineagree")];
    let chapters: string[] = [];
    let factId = "";
    await step("a work with chapters and scenes", async () => {
      const work = await save("post", "/storyboard/works", {
        title: "Season One",
        chronologicalOrder: 1,
        releaseOrder: 1,
      });
      chapters = [];
      for (const [index, title] of ["Landfall", "The Vote", "Home"].entries()) {
        const { body } = await save(
          "post",
          `/storyboard/works/${work.body.slug}/chapters`,
          { title, sequenceNumber: index + 1 },
        );
        chapters.push(body.id);
        await save("post", "/storyboard/scenes", {
          chapterId: body.id,
          sequenceNumber: 1,
          title: `Scene of ${title}`,
        });
      }
    });
    await step("chapters in another order", () =>
      save("put", "/storyboard/works/season-one/chapters/order", {
        chapterIds: [...chapters].reverse(),
      }),
    );
    await step("a plotline with a ready-made structure", () =>
      save("post", "/storyboard/plotlines", {
        name: "The Harbor Vote",
        builtInStructure: "HEROS_JOURNEY",
      }),
    );
    await step("a conversation and a quest that share a fact", async () => {
      const talk = await save("post", "/conversations", { name: "The Keeper" });
      await save("patch", "/conversations/the-keeper/lines", {
        lines: [
          { id: HELLO, kind: "LINE", text: "Hello.", onlyIf: ["Has the key"] },
          { id: AGREE, kind: "REPLY", parentId: HELLO, text: "Agreed." },
        ],
      });
      await save("post", "/quests", { name: "Relay" });
      await save("patch", "/quests/relay/flow", {
        nodes: [
          {
            id: ARRIVE,
            kind: "CONVERSATION",
            conversationId: talk.body.id,
            makesTrue: ["Has the key"],
          },
          { id: LEAVE, kind: "ENDING", title: "Leave", y: 200 },
        ],
        paths: [
          { id: clientId("pathout"), fromNodeId: ARRIVE, toNodeId: LEAVE },
        ],
      });
      factId = (await prisma.storyFact.findFirstOrThrow()).id;
    });
    await step("lines marked as recorded", async () => {
      const { body } = await world.call("get", "/script-sheets").expect(200);
      await save("post", "/script-sheets/marks", { version: body.version });
    });
    await step("a renamed fact", () =>
      save("patch", `/story-facts/${factId}`, { name: "Carries the key" }),
    );
    await step("another text for a marked line", () =>
      save("patch", "/conversations/the-keeper/lines", {
        lines: [{ id: HELLO, text: "Halt." }],
      }),
    );
    await step("the marks forgotten", () =>
      save("delete", "/script-sheets/recorded"),
    );
    await step("a deleted conversation and quest", async () => {
      await save("delete", "/quests/relay");
      await save("delete", "/conversations/the-keeper");
    });
    await step("a deleted chapter", () =>
      save("delete", `/storyboard/chapters/${chapters[0]}`),
    );
  }

  it("has every row of its people, dates, lore, types and maps", async () => {
    await changeTheWorld();
    await expectAllCanReturn();
  }, 180_000);

  it("has every row of its works, quests, conversations, facts and scripts", async () => {
    await changeTheStory();
    await expectAllCanReturn();
  }, 180_000);

  it("is the same when its rows are read and written a few at a time", async () => {
    Object.assign(batchSizes, { query: 2, rewrite: 2, lock: 2 });
    await changeTheWorld();
    const [first, last] = [states[2]!, states.at(-1)!];

    await restoreTo(first);
    await expectState(first);
    await restoreTo(last);
    await expectState(last);
  }, 180_000);

  it("keeps the words of conditions that follow the restored name of a fact", async () => {
    await changeTheStory();
    const before = states.find(
      ({ label }) => label === "lines marked as recorded",
    )!;

    await restoreTo(before);

    const line = await prisma.conversationLine.findUniqueOrThrow({
      where: { id: clientId("linehello") },
    });
    expect(line.onlyIf).toEqual(["Has the key"]);
    const fact = await prisma.storyFact.findFirstOrThrow();
    expect(fact.name).toBe("Has the key");
    expect(fact.formerNameKeys).toEqual(["carries the key"]);
  }, 120_000);

  it("still finds a character by the address it had before the restore", async () => {
    await step("a character", () => world.entity("CHARACTER", "Mira"));
    await step("renamed", () =>
      save("patch", "/entities/mira", { name: "Mirabel" }),
    );

    await restoreTo(states[0]!);

    const formers = await prisma.entityFormerSlug.findMany({
      select: { slug: true, entity: { select: { slug: true } } },
    });
    expect(formers).toEqual([{ slug: "mirabel", entity: { slug: "mira" } }]);
    const { body } = await world.call("get", "/entities/mirabel").expect(200);
    expect(body.name).toBe("Mira");
  });

  it("has nothing of a character that was made, renamed and deleted since", async () => {
    await step("a tag", () => save("post", "/tags", { name: "Harbor folk" }));
    await step("a character", () => world.entity("CHARACTER", "Mira"));
    await step("renamed", () =>
      save("patch", "/entities/mira", { name: "Mirabel" }),
    );
    await step("deleted", () => save("delete", "/entities/mirabel"));

    await restoreTo(states[0]!);

    await expectState(states[0]!);
    expect(await prisma.entityFormerSlug.count()).toBe(0);
  });

  it("can't be worked out while a record was changed without the history knowing", async () => {
    let mira = { id: "", slug: "" };
    await step("a character", async () => {
      mira = await world.entity("CHARACTER", "Mira");
    });
    await step("a summary", () =>
      save("patch", "/entities/mira", { summary: "Dives." }),
    );
    await prisma.entity.update({
      where: { id: mira.id },
      data: { backstory: "Written past the history." },
    });

    const { plan } = await planOf(states[0]!.after);

    expect(plan.unexplained).toEqual([{ model: "Entity", targetId: mira.id }]);
  });

  it("isn't stopped by what a world changes without an entry", async () => {
    await step("a place", () => world.entity("LOCATION", "Harbor"));
    await step("a description", () =>
      save("patch", "", { description: "By the sea." }),
    );
    await step("a secret", () =>
      world.entity("CHARACTER", "Mira", { secret: true }),
    );
    await save("patch", "", { usePronouns: true });
    await prisma.project.update({
      where: { id: world.projectId },
      data: { grandfathered: true, readOnlySince: new Date() },
    });

    const { plan } = await planOf(states[0]!.after);

    expect(plan.unexplained).toEqual([]);
  });

  describe("when only a part of a record was changed without the history knowing", () => {
    let mira = "";

    beforeEach(async () => {
      await world.entity("LOCATION", "Harbor");
      await step("a character with parts", async () => {
        ({ id: mira } = await world.entity("CHARACTER", "Mira", {
          names: [{ name: "The Gull" }],
          tags: ["Diver"],
          summary: "Lives in [[Harbor]].",
        }));
      });
      await step("a summary", () =>
        save("patch", "/entities/mira", { summary: "Left [[Harbor]]." }),
      );
    });

    it.each<[string, () => Promise<unknown>]>([
      [
        "another name was changed",
        () => prisma.entityName.updateMany({ data: { name: "The Tern" } }),
      ],
      ["another name was deleted", () => prisma.entityName.deleteMany()],
      [
        "another name was added",
        () =>
          prisma.entityName.create({
            data: { entityId: mira, name: "Tern", slug: "tern", position: 1 },
          }),
      ],
      ["its tag was taken off", () => prisma.entityTag.deleteMany()],
      [
        "a column of its kind was changed",
        () => prisma.character.updateMany({ data: { species: "Selkie" } }),
      ],
    ])("names the record when %s", async (_what, change) => {
      await change();

      const { plan } = await planOf(states[0]!.after);

      expect(plan.unexplained).toEqual([{ model: "Entity", targetId: mira }]);
    });

    it("doesn't name it when a change of another record took the part away", async () => {
      const tag = await prisma.tag.findFirstOrThrow();
      await step("a deleted tag", () => save("delete", `/tags/${tag.name}`));
      expect(await prisma.entityTag.count()).toBe(0);

      const { plan } = await planOf(states[0]!.after);

      expect(plan.unexplained).toEqual([]);
      await restoreTo(states[0]!);
      await expectState(states[0]!);
    });
  });
});
