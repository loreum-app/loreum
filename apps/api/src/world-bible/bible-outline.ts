import type { EntityType } from "../../generated/prisma/client";
import type { Tx } from "../audit/record-snapshot";
import { inShownNameOrder } from "../projects/story-cutoff";
import {
  sortChronologically,
  type TimelineMode,
} from "../timeline/era-calendar";
import type { Visibility } from "../world-access/visibility";

export type BibleRecordKind =
  "entity" | "lore" | "era" | "event" | "map" | "plotline" | "work" | "quest";

/** A chapter of the whole bible: which records it holds, in order. */
export interface OutlineChapter {
  /** The choice that leaves it out; two chapters can share one. */
  key: string;
  title: string;
  kind: BibleRecordKind;
  ids: string[];
}

const BUILT_IN: { type: EntityType; key: string; title: string }[] = [
  { type: "CHARACTER", key: "characters", title: "Characters" },
  { type: "LOCATION", key: "locations", title: "Locations" },
  { type: "ORGANIZATION", key: "organizations", title: "Organizations" },
];

/**
 * Every chapter a reader's bible could have, without empty ones. Reads only
 * what puts the records in order, so it stays cheap for a large world.
 */
export async function loadOutline(
  db: Tx,
  projectId: string,
  reader: Visibility,
  { mode, hasQuests }: { mode: TimelineMode; hasQuests: boolean },
): Promise<OutlineChapter[]> {
  // Hidden from players whole, and not kept in a set of its own that a
  // query could filter on.
  const readsStory = reader.audience !== "player";
  const [entities, itemTypes, lore, eras, events, maps, lines, works, quests] =
    await Promise.all([
      db.entity.findMany({
        where: {
          projectId,
          ...reader.where.entity(),
          // Minor places on maps, which every list of places leaves out.
          NOT: { location: { is: { waypoint: true } } },
        },
        orderBy: [{ name: "asc" }, { id: "asc" }],
        select: {
          id: true,
          name: true,
          type: true,
          item: { select: { itemTypeId: true } },
        },
      }),
      db.itemType.findMany({
        where: { projectId },
        orderBy: { name: "asc" },
        select: { id: true, name: true, slug: true },
      }),
      db.loreArticle.findMany({
        where: { projectId, ...reader.where.lore() },
        orderBy: [{ title: "asc" }, { id: "asc" }],
        select: {
          id: true,
          category: { select: { name: true, sortOrder: true } },
        },
      }),
      db.era.findMany({
        where: { projectId, ...reader.where.era() },
        orderBy: [{ startDate: "asc" }, { sortOrder: "asc" }, { id: "asc" }],
        select: { id: true },
      }),
      db.timelineEvent.findMany({
        where: { projectId, ...reader.where.event() },
        orderBy: [{ sortOrder: "asc" }, { createdAt: "asc" }, { id: "asc" }],
        select: {
          id: true,
          date: true,
          dateValue: true,
          endDate: true,
          endDateValue: true,
          sortOrder: true,
        },
      }),
      db.map.findMany({
        where: { projectId },
        orderBy: [{ name: "asc" }, { id: "asc" }],
        select: { id: true, locationId: true },
      }),
      readsStory
        ? db.plotline.findMany({
            where: { projectId },
            orderBy: [{ sortOrder: "asc" }, { id: "asc" }],
            select: { id: true },
          })
        : [],
      readsStory
        ? db.work.findMany({
            where: { projectId },
            orderBy: [{ releaseOrder: "asc" }, { id: "asc" }],
            select: { id: true },
          })
        : [],
      hasQuests
        ? db.quest.findMany({
            where: { projectId, ...reader.where.quest() },
            orderBy: [{ name: "asc" }, { id: "asc" }],
            select: { id: true },
          })
        : [],
    ]);

  const named = inShownNameOrder(reader.hidden, entities);
  const ids = (rows: { id: string }[]) => rows.map((row) => row.id);
  const itemsOf = (typeId: string | null) =>
    ids(
      named.filter(
        (row) =>
          row.type === "ITEM" && (row.item?.itemTypeId ?? null) === typeId,
      ),
    );
  // Articles without a category come last. The sort keeps titles in order.
  const byCategory = [...lore].sort((a, b) => {
    if (!a.category || !b.category) {
      return Number(!a.category) - Number(!b.category);
    }
    return (
      a.category.sortOrder - b.category.sortOrder ||
      a.category.name.localeCompare(b.category.name)
    );
  });

  const chapters: OutlineChapter[] = [
    ...BUILT_IN.map(({ type, key, title }) => ({
      key,
      title,
      kind: "entity" as const,
      ids: ids(named.filter((row) => row.type === type)),
    })),
    ...itemTypes.map((type) => ({
      key: `type:${type.slug}`,
      title: type.name,
      kind: "entity" as const,
      ids: itemsOf(type.id),
    })),
    { key: "items", title: "Items", kind: "entity", ids: itemsOf(null) },
    { key: "lore", title: "Lore", kind: "lore", ids: ids(byCategory) },
    { key: "timeline", title: "Eras", kind: "era", ids: ids(eras) },
    {
      key: "timeline",
      title: "Timeline",
      kind: "event",
      ids: ids(sortChronologically(events, mode)),
    },
    {
      key: "maps",
      title: "Maps",
      kind: "map",
      ids: ids(maps.filter((map) => !reader.hides(map.locationId))),
    },
    { key: "story", title: "Plotlines", kind: "plotline", ids: ids(lines) },
    { key: "story", title: "Works", kind: "work", ids: ids(works) },
    { key: "quests", title: "Quests", kind: "quest", ids: ids(quests) },
  ];
  return chapters.filter((chapter) => chapter.ids.length > 0);
}

/** What the form names each key; a chapter's own title where it has one. */
const CONTENT_TITLES: Record<string, string> = {
  timeline: "Timeline",
  story: "Story",
};

/** The choices an outline offers, with how many records each adds. */
export function contentsOfOutline(
  outline: readonly OutlineChapter[],
): { key: string; title: string; count: number }[] {
  const contents = new Map<
    string,
    { key: string; title: string; count: number }
  >();
  for (const { key, title, ids } of outline) {
    const content = contents.get(key);
    if (content) content.count += ids.length;
    else {
      contents.set(key, {
        key,
        title: CONTENT_TITLES[key] ?? title,
        count: ids.length,
      });
    }
  }
  return [...contents.values()];
}
