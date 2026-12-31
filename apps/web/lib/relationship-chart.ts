import {
  QUEST_REF_TARGET,
  type Entity,
  type ItemType,
  type Relationship,
} from "@loreum/types";
import { CARD_GAP } from "@/lib/quests/flow";
import { flowLayout } from "@/lib/quests/layout";

/*
 * The tree of what needs what and what is strong against what: a skill
 * tree, a tech tree, or a ring of elements. It is drawn from the world's
 * relationships that have a meaning, and nothing about it is stored.
 */

export const CHART_CARD = { width: 144, height: 144 } as const;
/** Between a card and the next one that needs it, where the lines are. */
export const STEP_GAP = 84;
/** Between the tree and the records without a line, and how many share a row. */
const LOOSE_GAP = 80;
const LOOSE_PER_ROW = 5;

/** Which way a tree reads: what is needed first is at the top or on the left. */
export const TREE_DIRECTIONS = ["down", "across"] as const;
export type TreeDirection = (typeof TREE_DIRECTIONS)[number];

export const TREE_DIRECTION_LABELS: Record<TreeDirection, string> = {
  down: "Top to bottom",
  across: "Side to side",
};

type TreeType = Pick<ItemType, "readyMade">;

/** What the page calls itself for a custom type, or for everything. */
export function treeName(type: TreeType | null): string {
  if (!type) return "Skill and tech trees";
  return type.readyMade === "technology" ? "Tech tree" : "Skill tree";
}

/** The direction a tree has until the reader chooses one. */
export function usualDirection(type: TreeType | null): TreeDirection {
  return type?.readyMade === "technology" ? "across" : "down";
}

/** The chart's address, opened on one custom type or on everything. */
export function chartHref(projectSlug: string, typeSlug?: string): string {
  const query = typeSlug ? `?type=${encodeURIComponent(typeSlug)}` : "";
  return `/projects/${projectSlug}/relationships/chart${query}`;
}

/** What the chart shows. */
export interface ChartChoice {
  /** The slug of a custom type; null for every record that has a line. */
  type: string | null;
  /** Only records of the type whose link field holds this record. */
  link: { field: string; entityId: string } | null;
}

export interface ChartCard {
  entity: Entity;
  /** Shown because a line leads to it, and not because it was chosen. */
  outside: boolean;
}

export interface RelationshipChart {
  cards: ChartCard[];
  lines: Relationship[];
}

/** A record that a link field of the type leads to, such as a school. */
export interface LinkChoice {
  field: string;
  fieldLabel: string;
  entityId: string;
  name: string;
}

const typeSlugOf = (entity: Entity) => entity.item?.itemType?.slug ?? null;

/** The records the type's link fields lead to, by field and then by name. */
export function linkChoices(
  type: Pick<ItemType, "slug" | "fieldSchema">,
  entities: readonly Entity[],
): LinkChoice[] {
  const byId = new Map(entities.map((entity) => [entity.id, entity]));
  const ofType = entities.filter((entity) => typeSlugOf(entity) === type.slug);
  return type.fieldSchema
    .filter(
      (field) =>
        field.type === "entity_ref" && field.entityTypeId !== QUEST_REF_TARGET,
    )
    .flatMap((field) => {
      const linked = new Set(
        ofType.map((entity) => entity.item?.fields?.[field.key]),
      );
      return [...linked]
        .flatMap((id) => {
          const target = typeof id === "string" ? byId.get(id) : undefined;
          return target ? [target] : [];
        })
        .sort((a, b) => a.name.localeCompare(b.name))
        .map((target) => ({
          field: field.key,
          fieldLabel: field.label,
          entityId: target.id,
          name: target.name,
        }));
    });
}

/**
 * The cards and lines for a choice. A record outside the choice shows when a
 * line joins it to one inside, so no requirement is left out unnoticed.
 */
export function relationshipChart(
  entities: readonly Entity[],
  relationships: readonly Relationship[],
  choice: ChartChoice,
): RelationshipChart {
  const meant = relationships.filter((rel) => rel.meaning !== null);
  const chosen = new Set(
    choice.type === null
      ? meant.flatMap((rel) => [rel.sourceEntityId, rel.targetEntityId])
      : entities
          .filter(
            (entity) =>
              typeSlugOf(entity) === choice.type &&
              (choice.link === null ||
                entity.item?.fields?.[choice.link.field] ===
                  choice.link.entityId),
          )
          .map((entity) => entity.id),
  );
  const known = new Set(entities.map((entity) => entity.id));
  const lines = meant.filter(
    ({ sourceEntityId: source, targetEntityId: target }) =>
      (chosen.has(source) || chosen.has(target)) &&
      known.has(source) &&
      known.has(target),
  );
  const joined = new Set(
    lines.flatMap((rel) => [rel.sourceEntityId, rel.targetEntityId]),
  );
  return {
    cards: entities
      .filter((entity) => chosen.has(entity.id) || joined.has(entity.id))
      .sort((a, b) => a.name.localeCompare(b.name))
      .map((entity) => ({ entity, outside: !chosen.has(entity.id) })),
    lines,
  };
}

/** A line's ends as the tree draws it, from its start to its arrowhead. */
export function drawnEnds(rel: Relationship): { from: string; to: string } {
  // What is needed stands before what needs it.
  return rel.meaning === "needs"
    ? { from: rel.targetEntityId, to: rel.sourceEntityId }
    : { from: rel.sourceEntityId, to: rel.targetEntityId };
}

function reachable(
  from: string,
  next: ReadonlyMap<string, ReadonlySet<string>>,
): Set<string> {
  const found = new Set<string>();
  const waiting = [from];
  for (let id = waiting.pop(); id !== undefined; id = waiting.pop()) {
    for (const other of next.get(id) ?? []) {
      if (found.has(other)) continue;
      found.add(other);
      waiting.push(other);
    }
  }
  return found;
}

function addLine(
  next: Map<string, Set<string>>,
  { from, to }: { from: string; to: string },
) {
  next.set(from, (next.get(from) ?? new Set()).add(to));
}

export type Places = Map<string, { x: number; y: number }>;

/**
 * Where each card goes: what is needed stands above what needs it, or left of
 * it. Records without a line stand in rows below the tree.
 */
export function chartLayout(
  chart: RelationshipChart,
  direction: TreeDirection,
): Places {
  const next = new Map<string, Set<string>>();
  const needs = chart.lines.filter((rel) => rel.meaning === "needs");
  const links = needs.map(drawnEnds);
  links.forEach((line) => addLine(next, line));
  // "Strong against" often goes in a ring. A line that would close one is
  // left out here, so it can't move a card before something it needs.
  for (const rel of chart.lines) {
    if (rel.meaning !== "strong_against") continue;
    const line = drawnEnds(rel);
    if (reachable(line.to, next).has(line.from)) continue;
    addLine(next, line);
    links.push(line);
  }
  const lined = new Set(
    chart.lines.flatMap((rel) => [rel.sourceEntityId, rel.targetEntityId]),
  );
  const ids = chart.cards.map((card) => card.entity.id);
  // flowLayout places columns from left to right. A tree that reads down is
  // the same layout with its two axes exchanged.
  const { width, height } = CHART_CARD;
  const down = direction === "down";
  const flow = flowLayout({
    ids: ids.filter((id) => lined.has(id)),
    links: links.map((line) => ({ ...line, height: 0.5 })),
    heightOf: () => (down ? width : height),
    columnStep: (down ? height : width) + STEP_GAP,
  });
  const places: Places = new Map(
    Array.from(flow, ([id, { x, y }]) => [
      id,
      down ? { x: y, y: x } : { x, y },
    ]),
  );
  const bottom = Math.max(
    -LOOSE_GAP,
    ...Array.from(places.values(), ({ y }) => y + height),
  );
  ids
    .filter((id) => !lined.has(id))
    .forEach((id, index) =>
      places.set(id, {
        x: (index % LOOSE_PER_ROW) * (width + CARD_GAP),
        y:
          bottom +
          LOOSE_GAP +
          Math.floor(index / LOOSE_PER_ROW) * (height + CARD_GAP),
      }),
    );
  return places;
}

/** The records in reading order: what is needed before what needs it. */
export function readingOrder(chart: RelationshipChart): ChartCard[] {
  const places = chartLayout(chart, "down");
  const placeOf = (card: ChartCard) => places.get(card.entity.id)!;
  return [...chart.cards].sort(
    (a, b) => placeOf(a).y - placeOf(b).y || placeOf(a).x - placeOf(b).x,
  );
}

/**
 * Groups of records that need each other in a circle, so that nobody could
 * ever get any of them: those with a record on the chart. The rest of a
 * circle can be outside it, so every relationship the reader has is followed.
 */
export function needCircles(
  entities: readonly Entity[],
  relationships: readonly Relationship[],
  chart: RelationshipChart,
): Entity[][] {
  const known = new Set(entities.map((entity) => entity.id));
  const next = new Map<string, Set<string>>();
  const previous = new Map<string, Set<string>>();
  for (const rel of relationships) {
    if (rel.meaning !== "needs") continue;
    const { from, to } = drawnEnds(rel);
    if (!known.has(from) || !known.has(to)) continue;
    addLine(next, { from, to });
    addLine(previous, { from: to, to: from });
  }

  // Records that need nothing, or only such records, are in no circle.
  // Setting them aside first keeps a large tree without circles quick.
  const waiting = new Map(
    [...previous].map(([id, needed]) => [id, needed.size]),
  );
  const ready = [...next.keys()].filter((id) => !waiting.has(id));
  for (let id = ready.pop(); id !== undefined; id = ready.pop()) {
    for (const other of next.get(id) ?? []) {
      const left = waiting.get(other)! - 1;
      waiting.set(other, left);
      if (left === 0) ready.push(other);
    }
  }
  const unresolved = (id: string) => (waiting.get(id) ?? 0) > 0;

  const grouped = new Set<string>();
  return chart.cards.flatMap(({ entity: { id } }) => {
    if (!unresolved(id) || grouped.has(id)) return [];
    const after = reachable(id, next);
    if (!after.has(id)) return [];
    const before = reachable(id, previous);
    const circle = entities
      .filter((other) => after.has(other.id) && before.has(other.id))
      .sort((a, b) => a.name.localeCompare(b.name));
    circle.forEach((other) => grouped.add(other.id));
    return [circle];
  });
}
