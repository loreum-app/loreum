import type { INestApplication } from "@nestjs/common";
import type { TestingModule } from "@nestjs/testing";
import type { WorldImport } from "@loreum/types";
import {
  afterAll,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest";
import { ApiKeysService } from "../api-keys/api-keys.service";
import { PrismaService } from "../prisma/prisma.service";
import { writeXlsx } from "../script-sheets/xlsx";
import { cleanDatabase, createTestApp } from "../test/helpers";
import {
  differences,
  placeOf,
  type StoredWorld,
} from "../test/history-coverage";
import { InMemoryImageStorage } from "../test/in-memory-image-storage";
import { TestMcpClient } from "../test/mcp-client";
import { clientId, questWorld, type QuestWorld } from "../test/quest-world";
import { worldMembersFixture } from "../test/world-members";
import { AuditLedgerService } from "./audit-ledger.service";
import { recordedTables } from "./record-snapshot";
import { historyMark, planRestore } from "./restore-plan";

/** Each seed is a world of its own. */
const SEEDS = [1, 2, 3];
const STEPS = 70;
/** How many of the moments the world goes to and is compared at. */
const RETURNS = 12;

interface Moment {
  step: string;
  rows: StoredWorld;
  after: bigint;
}

type Method = "post" | "patch" | "put" | "delete";

/** Numbers from 0 to 1 that are the same for the same seed (mulberry32). */
function randomFrom(seed: number): () => number {
  let state = seed;
  return () => {
    state = (state + 0x6d2b79f5) | 0;
    let mixed = Math.imul(state ^ (state >>> 15), 1 | state);
    mixed = (mixed + Math.imul(mixed ^ (mixed >>> 7), 61 | mixed)) ^ mixed;
    return ((mixed ^ (mixed >>> 14)) >>> 0) / 4294967296;
  };
}

/*
 * Random changes of every kind, and restores to random moments between them.
 * Nothing in the world is secret, so a restore gives every row back.
 */
describe("A world with random changes restored to random moments (integration)", () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let module: TestingModule;
  let ledger: AuditLedgerService;
  let world: QuestWorld;
  let agent: TestMcpClient;

  beforeAll(async () => {
    for (const flag of [
      "QUESTS_ENABLED",
      "COLLABORATION_ENABLED",
      "SECRET_SECTIONS_ENABLED",
      "MAP_LAYERS_ENABLED",
    ]) {
      vi.stubEnv(flag, "true");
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
    const { key } = await module
      .get(ApiKeysService)
      .create(world.projectId, world.owner.userId, {
        name: "Agent",
        permissions: "READ_WRITE",
      });
    agent = new TestMcpClient(app, `/v1/mcp/${world.slug}`, key);
  });

  const newest = () =>
    prisma.ledgerEntry.findFirstOrThrow({
      where: { projectId: world.projectId },
      orderBy: { sequence: "desc" },
      omit: { sequence: false },
    });

  async function storedWorld(): Promise<StoredWorld> {
    const stored: StoredWorld = new Map();
    for (const { name, key } of recordedTables()) {
      const rows = await prisma.$queryRawUnsafe<
        { row: Record<string, unknown> }[]
      >(`SELECT to_jsonb(t) AS row FROM "${name}" t`);
      for (const { row } of rows) {
        // Conditions in other texts can still use the later names of a fact.
        const { formerNameKeys: _former, ...rest } = row;
        stored.set(placeOf(name, key, row), rest);
      }
    }
    return stored;
  }

  async function restoreTo({ after }: Moment) {
    const { mark, plan } = await prisma.$transaction(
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

  /** The kinds of change, each with random records of the world. */
  function changes(random: () => number) {
    let made = 0;
    const below = (count: number) => Math.floor(random() * count);
    const pick = <T>(items: readonly T[]): T | undefined =>
      items[below(items.length)];
    const fresh = (word: string) => `${word} ${++made}`;
    const where = { projectId: world.projectId };
    const orderBy = { createdAt: "asc" } as const;

    /** Whether it was saved. A change that the API refuses changes nothing. */
    const save = async (method: Method, path: string, body?: object) => {
      const res = await world.call(method, path, body);
      if (res.status >= 500) {
        throw new Error(`${method} ${path}: ${res.status} ${res.text}`);
      }
      return res.status < 300;
    };
    const entity = async (type?: "CHARACTER" | "LOCATION" | "ITEM") =>
      pick(
        await prisma.entity.findMany({ where: { ...where, type }, orderBy }),
      );
    const event = async () =>
      pick(await prisma.timelineEvent.findMany({ where, orderBy }));
    const article = async () =>
      pick(await prisma.loreArticle.findMany({ where, orderBy }));
    const map = async () => pick(await prisma.map.findMany({ where, orderBy }));
    const plotline = async () =>
      pick(await prisma.plotline.findMany({ where, orderBy }));
    const quest = async () =>
      pick(
        await prisma.quest.findMany({
          where,
          orderBy,
          include: { nodes: { orderBy: { id: "asc" } } },
        }),
      );
    const talk = async () =>
      pick(
        await prisma.conversation.findMany({
          where,
          orderBy,
          include: { lines: { orderBy: { id: "asc" } } },
        }),
      );
    const link = async () => {
      const linked = await entity();
      return linked ? `[[${linked.name}]]` : "nobody";
    };
    const factWords = () => `Fact ${below(6)}`;
    const people = worldMembersFixture(app, prisma, module);

    const kinds: Record<string, () => Promise<boolean>> = {
      "a new character": async () => {
        const at = await event();
        return save("post", "/entities", {
          type: "CHARACTER",
          name: fresh("Person"),
          summary: `Knows ${await link()}.`,
          ...(at && {
            names: [{ name: fresh("Alias"), start: { eventId: at.id } }],
            statuses: [{ status: "Drowned", eventId: at.id }],
          }),
        });
      },
      "a new place": () =>
        save("post", "/entities", {
          type: "LOCATION",
          name: fresh("Place"),
        }),
      "a renamed record": async () => {
        const one = await entity();
        return (
          !!one &&
          save("patch", `/entities/${one.slug}`, { name: fresh("Renamed") })
        );
      },
      "a changed text and tags": async () => {
        const one = await entity();
        return (
          !!one &&
          save("patch", `/entities/${one.slug}`, {
            backstory: `Met ${await link()} ${below(100)} times.`,
            tags: [`Tag ${below(4)}`],
          })
        );
      },
      "a deleted record": async () => {
        const one = await entity();
        return !!one && save("delete", `/entities/${one.slug}`);
      },
      "a relationship": async () => {
        const [one, other] = [await entity(), await entity()];
        return (
          !!one &&
          !!other &&
          save("post", "/relationships", {
            sourceEntitySlug: one.slug,
            targetEntitySlug: other.slug,
            label: fresh("bond"),
            targetLabel: "bond",
          })
        );
      },
      "a new event": () =>
        save("post", "/timeline", {
          name: fresh("Event"),
          date: `12${10 + below(80)}-01-01`,
        }),
      "a deleted event": async () => {
        const one = await event();
        return !!one && save("delete", `/timeline/${one.id}`);
      },
      "a new article": async () =>
        save("post", "/lore", {
          title: fresh("Article"),
          content: `About ${await link()} and ${await link()}.`,
        }),
      "a deleted article": async () => {
        const one = await article();
        return !!one && save("delete", `/lore/${one.slug}`);
      },
      "a sitting": async () => {
        const one = await article();
        if (!one) return false;
        // A save of its own first, so the sitting starts a new entry.
        const title = fresh("Sat with");
        if (!(await save("patch", `/lore/${one.slug}`, { title }))) {
          return false;
        }
        for (let saved = 0; saved < 3; saved++) {
          await ledger.transact(
            { type: "user", id: world.owner.userId },
            async (tx, writer) => {
              const before = await writer.capture(
                world.projectId,
                "LoreArticle",
                one.id,
                "update",
              );
              await tx.loreArticle.update({
                where: { id: one.id },
                data: { content: `Written on, part ${saved} of ${made}.` },
              });
              await writer.record({
                projectId: world.projectId,
                operation: "UPDATE",
                model: "LoreArticle",
                targetId: one.id,
                before,
                sitting: { contributorUserIds: [] },
              });
            },
          );
        }
        return true;
      },
      "many changes together": async () => {
        const one = await entity();
        const res = await agent.call("entities", {
          create: [1, 2, 3].map(() => ({
            type: "CHARACTER",
            name: fresh("Crowd"),
          })),
          ...(one && {
            update: [{ entitySlug: one.slug, name: fresh("Crowned") }],
          }),
        });
        return res.ok;
      },
      "an import": async () => {
        const one = await entity("CHARACTER");
        const { body } = await people
          .as(world.owner, "post", "/v1/me/imports")
          .field("projectSlug", world.slug)
          .attach(
            "files",
            Buffer.from(
              `Name,Summary\n${one?.name ?? fresh("Read")},From a file.\n${fresh("Read")},New.`,
            ),
            "people.csv",
          )
          .expect(201);
        const state = () =>
          vi.waitFor(
            async () => {
              const found = await people
                .as(world.owner, "get", `/v1/me/imports/${body.id}`)
                .expect(200);
              const { state, error } = found.body as WorldImport;
              if (["READING", "SAVING"].includes(state)) throw new Error(state);
              return { state, error };
            },
            { timeout: 20_000, interval: 50 },
          );
        expect((await state()).state).toBe("READY");
        await people
          .as(world.owner, "post", `/v1/me/imports/${body.id}/save`)
          .expect(202);
        expect(await state()).toEqual({ state: "DONE", error: null });
        return true;
      },
      "a picture in a gallery": async () => {
        const one = await entity();
        return (
          !!one &&
          save("post", `/entities/${one.slug}/images`, {
            imageId: await world.picture(),
            label: fresh("Portrait"),
          })
        );
      },
      "a gallery without one of its pictures": async () => {
        const shown = pick(
          await prisma.entityImage.findMany({
            include: { entity: true },
            orderBy: [{ entityId: "asc" }, { imageId: "asc" }],
          }),
        );
        return (
          !!shown &&
          save(
            "delete",
            `/entities/${shown.entity.slug}/images/${shown.imageId}`,
          )
        );
      },
      "a map with pins": async () => {
        const name = fresh("Map");
        await save("post", "/maps", { name, imageId: await world.picture() });
        const { slug } = await prisma.map.findFirstOrThrow({
          where: { ...where, name },
        });
        for (const x of [0.2, 0.8]) {
          const place = await entity("LOCATION");
          if (place) {
            await save("put", `/maps/${slug}/pins/${place.slug}`, { x, y: x });
          }
        }
        return true;
      },
      "a journey": async () => {
        const [from, person] = [
          pick(
            await prisma.mapPlacement.findMany({
              include: { map: true, entity: true },
              orderBy: [{ mapId: "asc" }, { entityId: "asc" }],
            }),
          ),
          await entity("CHARACTER"),
        ];
        return (
          !!from &&
          !!person &&
          save("post", `/maps/${from.map.slug}/journeys`, {
            travelerSlugs: [person.slug],
            fromSlug: from.entity.slug,
            to: {
              newPlace: {
                name: fresh("Camp"),
                x: 0.4,
                y: 0.6,
                waypoint: false,
              },
            },
            waypoints: [],
            date: "1203-05-01",
            endDate: "1203-05-04",
            arrivalEvent: {},
          })
        );
      },
      "a deleted map": async () => {
        const one = await map();
        return !!one && save("delete", `/maps/${one.slug}`);
      },
      "a plotline": () =>
        save("post", "/storyboard/plotlines", { name: fresh("Plot") }),
      "a plot point": async () => {
        const [line, at] = [await plotline(), await event()];
        return (
          !!line &&
          save("post", `/storyboard/plotlines/${line.slug}/points`, {
            title: fresh("Beat"),
            description: `With ${await link()}.`,
            ...(at && { timelineEventId: at.id }),
          })
        );
      },
      "a plotline without a point": async () => {
        const point = pick(await prisma.plotPoint.findMany({ orderBy }));
        return !!point && save("delete", `/storyboard/points/${point.id}`);
      },
      "a conversation": async () => {
        const [name, speaker] = [fresh("Talk"), await entity("CHARACTER")];
        if (!(await save("post", "/conversations", { name }))) return false;
        const { slug } = await prisma.conversation.findFirstOrThrow({
          where: { ...where, name },
        });
        const opening = clientId(`line${made}a`);
        return save("patch", `/conversations/${slug}/lines`, {
          lines: [
            {
              id: opening,
              kind: "LINE",
              text: fresh("Hello"),
              ...(speaker && { speakerId: speaker.id }),
              onlyIf: [factWords()],
            },
            {
              id: clientId(`line${made}b`),
              kind: "REPLY",
              parentId: opening,
              text: fresh("Yes"),
            },
          ],
        });
      },
      "another text for a line": async () => {
        const spoken = await talk();
        const line = spoken && pick(spoken.lines);
        return (
          !!line &&
          save("patch", `/conversations/${spoken.slug}/lines`, {
            lines: [{ id: line.id, text: fresh("Instead") }],
          })
        );
      },
      "a deleted conversation": async () => {
        const one = await talk();
        return !!one && save("delete", `/conversations/${one.slug}`);
      },
      "a quest": async () => {
        const [name, spoken, at] = [
          fresh("Quest"),
          await talk(),
          await event(),
        ];
        if (!(await save("post", "/quests", { name }))) return false;
        const { slug } = await prisma.quest.findFirstOrThrow({
          where: { ...where, name },
        });
        const [first, last] = [
          clientId(`card${made}a`),
          clientId(`card${made}b`),
        ];
        return save("patch", `/quests/${slug}/flow`, {
          nodes: [
            {
              id: first,
              ...(spoken
                ? { kind: "CONVERSATION", conversationId: spoken.id }
                : { kind: "STEP", title: "Start" }),
              makesTrue: [factWords()],
              ...(at && { timelineEventId: at.id }),
            },
            { id: last, kind: "ENDING", title: "End", y: 200 },
          ],
          paths: [
            { id: clientId(`path${made}`), fromNodeId: first, toNodeId: last },
          ],
        });
      },
      "a quest without a card": async () => {
        const one = await quest();
        const card = one && pick(one.nodes);
        return (
          !!card &&
          save("patch", `/quests/${one.slug}/flow`, {
            deletedNodeIds: [card.id],
          })
        );
      },
      "a deleted quest": async () => {
        const one = await quest();
        return !!one && save("delete", `/quests/${one.slug}`);
      },
      "merged facts": async () => {
        const facts = await prisma.storyFact.findMany({ where, orderBy });
        const [one, other] = [pick(facts), pick(facts)];
        return (
          !!one &&
          !!other &&
          one.id !== other.id &&
          save("post", `/story-facts/${one.id}/merge`, { intoFactId: other.id })
        );
      },
      "a translation": async () => {
        const spoken = await talk();
        const line = spoken && pick(spoken.lines);
        if (!line) return false;
        const file = await writeXlsx(
          "Translation",
          ["Id", "Original", "Translation (fr)"].map((title) => ({
            title,
            width: 10,
          })),
          [[line.id, line.text, fresh("Traduit")]],
        );
        const send = (path: string) =>
          world.call("post", `/script-sheets/translations${path}`);
        const review = await send("/review").attach("file", file, "sheet.xlsx");
        if (review.status !== 200) return false;
        const saved = await send("")
          .field("version", review.body.version)
          .attach("file", file, "sheet.xlsx");
        return saved.status === 200;
      },
      "a chapter with a scene": async () => {
        const title = fresh("Work");
        await save("post", "/storyboard/works", {
          title,
          chronologicalOrder: made,
          releaseOrder: made,
        });
        const { slug } = await prisma.work.findFirstOrThrow({
          where: { ...where, title },
        });
        const { body } = await world
          .call("post", `/storyboard/works/${slug}/chapters`, {
            title: "One",
            sequenceNumber: 1,
          })
          .expect(201);
        return save("post", "/storyboard/scenes", {
          chapterId: body.id,
          sequenceNumber: 1,
          title: "Landfall",
          content: `Waits for ${await link()}.`,
        });
      },
      "an undo": async () => {
        const entries = await prisma.ledgerEntry.findMany({
          where: { ...where, restoreId: null },
          orderBy: { sequence: "desc" },
          take: 12,
        });
        const entry = pick(entries);
        return (
          !!entry &&
          save("post", `/history/${entry.operationId ?? entry.id}/undo`)
        );
      },
    };
    return { kinds, pick };
  }

  const everMade = new Set<string>();

  it.each(SEEDS)(
    "has every row it had then, for seed %i",
    async (seed) => {
      const random = randomFrom(seed);
      const { kinds, pick } = changes(random);
      const moments: Moment[] = [];
      const compare = async (moment: Moment) =>
        expect(
          differences(moment.rows, await storedWorld()),
          `seed ${seed}, after step ${moment.step}`,
        ).toEqual([]);
      const names = Object.keys(kinds);

      for (let step = 0; step < STEPS; step++) {
        // The first steps make something of each kind that others need.
        const kind = step < names.length ? names[step]! : pick(names)!;
        if (await kinds[kind]!()) everMade.add(kind);
        moments.push({
          step: `${step} (${kind})`,
          rows: await storedWorld(),
          after: (await newest()).sequence,
        });
        // Work goes on after some restores.
        if (step > names.length && step % 15 === 0) {
          const moment = pick(moments)!;
          await restoreTo(moment);
          await compare(moment);
        }
      }
      for (let returned = 0; returned < RETURNS; returned++) {
        const moment = pick(moments)!;
        await restoreTo(moment);
        await compare(moment);
      }
    },
    280_000,
  );

  it("had changes of every kind", () => {
    const { kinds } = changes(randomFrom(0));
    expect([...everMade].sort()).toEqual(Object.keys(kinds).sort());
  });
});
