import type { INestApplication } from "@nestjs/common";
import type { TestingModule } from "@nestjs/testing";
import { STANDARD_CALENDAR, type WorldCalendar } from "@loreum/references";
import type { WorldImport } from "@loreum/types";
import { expect, vi } from "vitest";
import { ApiKeysService } from "../api-keys/api-keys.service";
import { AuditLedgerService } from "../audit/audit-ledger.service";
import { recordedTables } from "../audit/record-snapshot";
import { omit } from "../common/utils/omit";
import type { PrismaService } from "../prisma/prisma.service";
import { writeXlsx } from "../script-sheets/xlsx";
import { placeOf, type StoredWorld } from "./history-coverage";
import { TestMcpClient } from "./mcp-client";
import { clientId, type QuestWorld } from "./quest-world";
import { worldMembersFixture } from "./world-members";

type Method = "post" | "patch" | "put" | "delete";

/** Numbers from 0 to 1 that are the same for the same seed (mulberry32). */
export function randomFrom(seed: number): () => number {
  let state = seed;
  return () => {
    state = (state + 0x6d2b79f5) | 0;
    let mixed = Math.imul(state ^ (state >>> 15), 1 | state);
    mixed = (mixed + Math.imul(mixed ^ (mixed >>> 7), 61 | mixed)) ^ mixed;
    return ((mixed ^ (mixed >>> 14)) >>> 0) / 4294967296;
  };
}

/** Every recorded row of every world. */
export async function storedWorlds(
  prisma: PrismaService,
): Promise<StoredWorld> {
  const stored: StoredWorld = new Map();
  for (const { name, key } of recordedTables()) {
    const rows = await prisma.$queryRawUnsafe<
      { row: Record<string, unknown> }[]
    >(`SELECT to_jsonb(t) AS row FROM "${name}" t`);
    for (const { row } of rows) {
      // Conditions in other texts can still use the later names of a fact.
      stored.set(placeOf(name, key, row), omit(row, "formerNameKeys"));
    }
  }
  return stored;
}

/** An MCP client with an API key that can write to the world. */
export async function agentOf(
  app: INestApplication,
  module: TestingModule,
  world: QuestWorld,
): Promise<TestMcpClient> {
  const { key } = await module
    .get(ApiKeysService)
    .create(world.projectId, world.owner.userId, {
      name: "Agent",
      permissions: "READ_WRITE",
    });
  return new TestMcpClient(app, `/v1/mcp/${world.slug}`, key);
}

/** The kinds of change, each with random records of the world. */
export function randomChanges(
  {
    app,
    prisma,
    module,
    world,
    agent,
  }: {
    app: INestApplication;
    prisma: PrismaService;
    module: TestingModule;
    world: QuestWorld;
    agent: TestMcpClient;
  },
  random: () => number,
) {
  const ledger = module.get(AuditLedgerService);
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
    pick(await prisma.entity.findMany({ where: { ...where, type }, orderBy }));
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
  const months = async () => {
    const { timelineCalendar } = await prisma.project.findUniqueOrThrow({
      where: { id: world.projectId },
    });
    return timelineCalendar as WorldCalendar | null;
  };
  /** A year, a month or a day, as an author of the world writes it now. */
  const written = async () => {
    const [year, day] = [1200 + below(80), 1 + below(28)];
    const calendar = await months();
    const month = calendar && pick(calendar.parts)!.name;
    const digits = String(1 + below(12)).padStart(2, "0");
    return pick([
      `${year}`,
      month ? `${month} ${year}` : `${year}-${digits}`,
      month
        ? `${day} ${month} ${year}`
        : `${year}-${digits}-${String(day).padStart(2, "0")}`,
    ])!;
  };

  const skillType = async () =>
    pick(await prisma.itemType.findMany({ where, orderBy }));
  /** A tree that has a layout, and how requests name it. */
  const tree = async () => {
    const layout = pick(
      await prisma.treeLayout.findMany({
        where,
        orderBy,
        include: {
          itemType: true,
          places: {
            orderBy: { entity: { createdAt: "asc" } },
            select: { entityId: true, forward: true, side: true },
          },
          levels: { orderBy: { forward: "asc" } },
        },
      }),
    );
    if (!layout) return undefined;
    const { itemType, linkField: field, linkEntityId: entityId } = layout;
    const view = {
      type: itemType?.slug ?? null,
      link: field && entityId ? { field, entityId } : null,
    };
    const query = new URLSearchParams({
      ...(itemType && { type: itemType.slug }),
      ...(field && entityId && { linkField: field, linkEntityId: entityId }),
    });
    return { ...layout, view, query };
  };
  /** Changes one line of a tree, when there is a tree with lines. */
  const line = async (
    change: (
      found: NonNullable<Awaited<ReturnType<typeof tree>>>,
      id: string,
    ) => Promise<boolean>,
  ) => {
    const found = await tree();
    const one = found && pick(found.levels);
    return !!one && change(found, one.id);
  };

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
    "a family relationship": async () => {
      const [one, other] = [
        await entity("CHARACTER"),
        await entity("CHARACTER"),
      ];
      return (
        !!one &&
        !!other &&
        save("post", "/relationships", {
          sourceEntitySlug: one.slug,
          targetEntitySlug: other.slug,
          label: fresh("kin"),
          targetLabel: "kin",
          family: pick(["parent", "partner", "sibling", "none"]),
          start: { dateWritten: await written() },
        })
      );
    },
    "another place in a family": async () => {
      const one = pick(
        await prisma.relationship.findMany({
          where: { ...where, family: { not: null } },
          orderBy,
        }),
      );
      return (
        !!one &&
        save("patch", `/relationships/${one.id}`, {
          family: pick(["parent", "partner", "sibling", "none", null]),
        })
      );
    },
    "a new event": async () =>
      save("post", "/timeline", {
        name: fresh("Event"),
        dateWritten: await written(),
      }),
    "an event at another date": async () => {
      const one = await event();
      return (
        !!one &&
        save("patch", `/timeline/${one.id}`, { dateWritten: await written() })
      );
    },
    "an era": async () =>
      save("post", "/timeline/eras", {
        name: fresh("Age"),
        startWritten: await written(),
        endWritten: "1290",
      }),
    "a name with a date": async () => {
      return save("post", "/entities", {
        type: "CHARACTER",
        name: fresh("Dated"),
        names: [
          { name: fresh("Title"), start: { dateWritten: await written() } },
        ],
      });
    },
    "another calendar": async () => {
      const calendar = await months();
      const base = calendar ?? STANDARD_CALENDAR;
      const [first, ...others] = base.parts;
      const settings = {
        timelineMode: "custom",
        timelineLabelSuffix: pick([" AR", " AF"]),
        timelineCalendar: pick([
          base,
          {
            ...base,
            parts: [{ ...first!, days: 28 + below(20) }, ...others],
          },
          {
            ...base,
            parts: [{ ...first!, name: fresh("Month") }, ...others],
          },
        ]),
        calendarVersion: (await world.call("get", "/timeline-config")).body
          .calendarVersion,
      };
      const { body } = await world.call(
        "post",
        "/timeline-config/calendar-preview",
        settings,
      );
      return save("put", "/timeline-config", {
        ...settings,
        ...(body.digest && { acceptedPreview: body.digest }),
      });
    },
    "a deleted event": async () => {
      const one = await event();
      return !!one && save("delete", `/timeline/${one.id}`);
    },
    "a new article": async () =>
      save("post", "/lore", {
        title: fresh("Article"),
        content: `About ${await link()} and ${await link()}.`,
      }),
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
    "a deleted article": async () => {
      const one = await article();
      return !!one && save("delete", `/lore/${one.slug}`);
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
        save("delete", `/entities/${shown.entity.slug}/images/${shown.imageId}`)
      );
    },
    "an icon": async () => {
      const one = await entity();
      return (
        !!one &&
        save("patch", `/entities/${one.slug}`, {
          icon: pick(["flame", "sword"]),
        })
      );
    },
    "no icon": async () => {
      const one = pick(
        await prisma.entity.findMany({
          where: { ...where, icon: { not: null } },
          orderBy,
        }),
      );
      return !!one && save("patch", `/entities/${one.slug}`, { icon: null });
    },
    "a type with skills": async () => {
      const { body: type } = await world
        .call("post", "/entity-types", {
          name: fresh("Skills"),
          fieldSchema: [{ key: "school", label: "School", type: "entity_ref" }],
        })
        .expect(201);
      for (let skill = 0; skill < 3; skill++) {
        await save("post", "/entities", {
          type: "ITEM",
          name: fresh("Skill"),
          item: { itemTypeId: type.id },
        });
      }
      return true;
    },
    "an arranged tree": async () => {
      const [type, school] = [await skillType(), await entity("LOCATION")];
      const ofType = type && below(4) > 0;
      const skills = await prisma.entity.findMany({
        where: ofType ? { ...where, item: { itemTypeId: type.id } } : where,
        orderBy,
        take: 5,
      });
      const places = skills.map(({ id }) => ({
        entityId: id,
        forward: below(4) * 228,
        side: below(500),
      }));
      return save("put", "/relationships/tree/places", {
        type: ofType ? type.slug : null,
        link:
          ofType && school && below(3) === 0
            ? { field: "school", entityId: school.id }
            : null,
        moved: places.slice(0, 1),
        others: places.slice(1),
      });
    },
    "a tidied tree": async () => {
      const found = await tree();
      return (
        !!found?.places.length &&
        save("put", "/relationships/tree/places", {
          ...found.view,
          moved: found.places.map((place) => ({
            ...place,
            side: place.side + 10,
          })),
          others: [],
          seen: found.places,
          levels: found.levels.map(({ id, forward }) => ({
            id,
            forward: forward + 5,
          })),
        })
      );
    },
    "a tree that reads another way": async () => {
      const found = await tree();
      return (
        !!found &&
        save("put", "/relationships/tree/direction", {
          ...found.view,
          direction: pick(["down", "up", "across"]),
        })
      );
    },
    "a level line": async () => {
      const found = await tree();
      const level = 1 + below(50);
      return (
        !!found &&
        save("post", "/relationships/tree/levels", {
          ...found.view,
          ...(below(3) ? { level } : { name: fresh("Age") }),
          forward: level * 100,
          others: [],
        })
      );
    },
    "another level line": () =>
      line(({ view }, id) =>
        save("patch", `/relationships/tree/levels/${id}`, {
          ...view,
          name: fresh("Age"),
          forward: below(50) * 100,
        }),
      ),
    "a tree without a level line": () =>
      line(({ query }, id) =>
        save("delete", `/relationships/tree/levels/${id}?${query}`),
      ),
    "a skill dropped on a tree": async () => {
      const found = await tree();
      const near = found?.itemTypeId
        ? pick(
            await prisma.entity.findMany({
              where: { ...where, item: { itemTypeId: found.itemTypeId } },
              orderBy,
            }),
          )
        : undefined;
      return (
        !!near &&
        save("post", "/relationships/new-entity", {
          entity: {
            type: "ITEM",
            name: fresh("Dropped"),
            item: { itemTypeId: found!.itemTypeId },
          },
          otherEntitySlug: near.slug,
          newEntityIs: "source",
          label: "Needs",
          targetLabel: "Needed by",
          meaning: "needs",
          place: { ...found!.view, forward: 456, side: 90, others: [] },
        })
      );
    },
    "a tree without places": async () => {
      const found = await tree();
      return (
        !!found && save("delete", `/relationships/tree/places?${found.query}`)
      );
    },
    "a deleted type": async () => {
      const [type, other] = [await skillType(), await skillType()];
      const skills =
        type && other && type.id !== other.id
          ? `move&to=${other.slug}`
          : "delete";
      return (
        !!type &&
        save("delete", `/entity-types/${type.slug}?entities=${skills}`)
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
    "a region with an earlier border": async () => {
      const one = await map();
      const border = (y: number) =>
        [0.1, 0.5, 0.9].map((x, at) => ({ x, y: at === 1 ? y : 0.1 }));
      return (
        !!one &&
        save("patch", `/maps/${one.slug}/regions`, {
          regions: [
            {
              name: fresh("Realm"),
              color: "red",
              shapes: [
                { points: border(0.5) },
                {
                  points: border(0.8),
                  start: { dateWritten: await written() },
                },
              ],
            },
          ],
        })
      );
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
          dateWritten: "1203",
          endDateWritten: "1204",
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
    "a deleted conversation": async () => {
      const one = await talk();
      return !!one && save("delete", `/conversations/${one.slug}`);
    },
    "a quest": async () => {
      const [name, spoken, at] = [fresh("Quest"), await talk(), await event()];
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
    "a bent line between cards": async () => {
      const one = await quest();
      const path =
        one &&
        pick(
          await prisma.questPath.findMany({
            where: { questId: one.id },
            orderBy: { id: "asc" },
          }),
        );
      return (
        !!path &&
        save("patch", `/quests/${one.slug}/flow`, {
          paths: [
            {
              id: path.id,
              points: pick([
                [{ x: below(90), y: 100 }],
                [
                  { x: 10, y: 50 },
                  { x: 20, y: below(90) },
                ],
                [],
              ]),
            },
          ],
        })
      );
    },
    "a quest without a card": async () => {
      const one = await quest();
      const card = one && pick(one.nodes);
      return (
        !!card &&
        save("patch", `/quests/${one.slug}/flow`, {
          deleteNodeIds: [card.id],
        })
      );
    },
    "a deleted quest": async () => {
      const one = await quest();
      return !!one && save("delete", `/quests/${one.slug}`);
    },
    "merged facts": async () => {
      const facts = await prisma.storyFact.findMany({ where, orderBy });
      const one = pick(facts);
      const other = pick(facts.filter(({ id }) => id !== one?.id));
      return (
        !!one &&
        !!other &&
        save("post", `/story-facts/${one.id}/merge`, { intoFactId: other.id })
      );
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
  return { kinds, pick, fresh, save, entity, article };
}
