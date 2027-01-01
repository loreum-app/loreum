import {
  QUEST_REF_TARGET,
  type EntityListItem,
  type ItemType,
  type Relationship,
  type TreeDirection,
  type TreePlace,
} from "@loreum/types";
import { isPastLine, strictestOfNeeds } from "@loreum/references";
import { CardGrid } from "@/lib/card-grid";
import { CARD_GAP } from "@/lib/quests/flow";
import { flowLayout } from "@/lib/quests/layout";

/*
 * The tree of what needs what and what is strong against what: a skill
 * tree, a tech tree, or a ring of elements. It is drawn from the world's
 * relationships that have a meaning. The app arranges it until an author
 * moves a card; from then on the server keeps where the cards are.
 */

export const CHART_CARD = { width: 144, height: 144 } as const;
/** Between a card and the next one that needs it, where the lines are. */
export const STEP_GAP = 84;
/** Records without a line stand in rows of their own, this many in each. */
const LOOSE_PER_ROW = 5;

export const TREE_DIRECTION_LABELS: Record<TreeDirection, string> = {
  down: "Top to bottom",
  up: "Bottom to top",
  across: "Left to right",
};

type TreeType = Pick<ItemType, "readyMade">;

/** What the page calls itself for a custom type, or for everything. */
export function treeName(type: TreeType | null): string {
  if (!type) return "Skill and tech trees";
  return type.readyMade === "technology" ? "Tech tree" : "Skill tree";
}

/** The direction a tree has until an author chooses one. */
export function usualDirection(type: TreeType | null): TreeDirection {
  return type?.readyMade === "technology" ? "across" : "down";
}

/**
 * The chart's address, opened on one custom type or on everything. `link` is
 * the field and the record it holds, as in "school:abc".
 */
export function chartHref(
  projectSlug: string,
  typeSlug?: string | null,
  link?: string | null,
): string {
  const type = typeSlug ? `?type=${encodeURIComponent(typeSlug)}` : "";
  const only = type && link ? `&link=${encodeURIComponent(link)}` : "";
  return `/projects/${projectSlug}/relationships/chart${type}${only}`;
}

/** What the chart shows. */
export interface ChartChoice {
  /** The slug of a custom type; null for every record that has a line. */
  type: string | null;
  /** Only records of the type whose link field holds this record. */
  link: { field: string; entityId: string } | null;
}

export interface ChartCard {
  entity: EntityListItem;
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

const typeSlugOf = (entity: EntityListItem) =>
  entity.item?.itemType?.slug ?? null;

/** The records the type's link fields lead to, by field and then by name. */
export function linkChoices(
  type: Pick<ItemType, "slug" | "fieldSchema">,
  entities: readonly EntityListItem[],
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
  entities: readonly EntityListItem[],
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

interface Point {
  x: number;
  y: number;
}

/** The top left corners of cards, in pixels. */
export type Places = Map<string, Point>;

/*
 * A tree has one arrangement, however it reads. It is worked out as it reads
 * from top to bottom, with y as how far forward a card is and x as its side,
 * and then turned. From bottom to top it is upside down, with left and right
 * as they were. From left to right the axes change places, so what was on the
 * left is at the top. Cards are square, so nothing moves between the cards.
 */

/** Where a card of the tree that reads down is shown. */
export function turnedPoint({ x, y }: Point, direction: TreeDirection): Point {
  if (direction === "across") return { x: y, y: x };
  return { x, y: direction === "up" ? 0 - y : y };
}

export function turned(places: Places, direction: TreeDirection): Places {
  if (direction === "down") return places;
  return new Map(
    Array.from(places, ([id, at]) => [id, turnedPoint(at, direction)]),
  );
}

/** The place to save for a card that is shown at a point. */
export function savedPlace(
  { entityId, x, y }: Point & { entityId: string },
  direction: TreeDirection,
): TreePlace {
  // Each turn undoes itself.
  const { x: side, y: forward } = turnedPoint({ x, y }, direction);
  return { entityId, forward, side };
}

/**
 * Where the app puts each card: what is needed stands on the side where the
 * tree starts. Records without a line stand in rows after the tree.
 */
export function chartLayout(chart: RelationshipChart): Places {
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
  const flow = flowLayout({
    ids: ids.filter((id) => lined.has(id)),
    links: links.map((line) => ({ ...line, height: 0.5 })),
    heightOf: () => width,
    columnStep: height + STEP_GAP,
  });
  const places: Places = new Map(
    Array.from(flow, ([id, { x, y }]) => [id, { x: y, y: x }]),
  );
  let bottom = -STEP_GAP;
  for (const { y } of places.values()) bottom = Math.max(bottom, y + height);
  ids
    .filter((id) => !lined.has(id))
    .forEach((id, index) =>
      places.set(id, {
        x: (index % LOOSE_PER_ROW) * (width + CARD_GAP),
        y:
          bottom +
          STEP_GAP +
          Math.floor(index / LOOSE_PER_ROW) * (height + STEP_GAP),
      }),
    );
  return places;
}

/** From one card to the next in a row, and from one row to the next. */
const SPACED = {
  width: CHART_CARD.width + CARD_GAP,
  height: CHART_CARD.height + STEP_GAP,
};

/**
 * The next of these spots where a card leaves space to the others. Taken spots
 * stay taken, so cards that share `spots` go on where the last one stopped,
 * and placing many of them stays quick.
 */
function nextFree(
  spots: Iterator<Point>,
  grid: CardGrid,
): { x: number; y: number } {
  // A for...of loop would close the iterator when it returns.
  for (let spot = spots.next(); !spot.done; spot = spots.next()) {
    const { x, y } = spot.value;
    const { left, top, right, bottom } = grid.boxAt({ x, y });
    const gap = CARD_GAP / 2;
    const around = {
      left: left - gap,
      top: top - gap,
      right: right + gap,
      bottom: bottom + gap,
    };
    if (grid.within(around).length === 0) return { x, y };
  }
  throw new Error("Ran out of spots for a card");
}

/** From a spot to both sides in turn, and then one row further. */
function* spotsBeside(
  from: Point,
  /** 1 to go on in the direction the tree reads, -1 to go back. */
  onward: 1 | -1,
): Generator<Point> {
  for (let step = 0; ; step++) {
    for (let i = 0; i <= 8; i++) {
      const aside = Math.ceil(i / 2) * (i % 2 === 0 ? -1 : 1);
      yield {
        x: from.x + aside * SPACED.width,
        y: from.y + step * onward * SPACED.height,
      };
    }
  }
}

/** Along a row, to both sides in turn. */
function* spotsAlong(from: Point): Generator<Point> {
  for (let i = 0; ; i++) {
    const aside = Math.ceil(i / 2) * (i % 2 === 0 ? -1 : 1);
    yield { x: from.x + aside * SPACED.width, y: from.y };
  }
}

function* spotsBelow(left: number, top: number): Generator<Point> {
  for (let i = 0; ; i++) {
    yield {
      x: left + (i % LOOSE_PER_ROW) * SPACED.width,
      y: top + Math.floor(i / LOOSE_PER_ROW) * SPACED.height,
    };
  }
}

/** The place furthest forward where a card is clear of a level line. */
const lastPlaceBefore = (line: number) =>
  line - STEP_GAP / 2 - CHART_CARD.height;

/**
 * Where each card is in the tree that reads down, in whole pixels: where an
 * author put it, or where the app puts it. In a tree that an author has
 * arranged, a card without a place goes beside a card it is joined to, and
 * moves none of the others. See shownPlaces, which also tidies up a tree that
 * nobody has arranged.
 *
 * `lines` says how far forward the tree's level lines are. A card without a
 * place needs a level only because of what it needs, so it is never put past a
 * line that asks for more.
 */
export function placeCards(
  chart: RelationshipChart,
  stored: readonly TreePlace[],
  lines: readonly number[] = [],
): Places {
  const shown = new Set(chart.cards.map((card) => card.entity.id));
  const places: Places = new Map(
    stored
      .filter(({ entityId }) => shown.has(entityId))
      .map(({ entityId, forward, side }) => [
        entityId,
        { x: side, y: forward },
      ]),
  );
  if (places.size === 0) {
    const layout = chartLayout(chart);
    let end = -Infinity;
    for (const { y } of layout.values()) end = Math.max(end, y);
    const back = Math.min(0, lastPlaceBefore(Math.min(...lines)) - end);
    return new Map(
      Array.from(layout, ([id, { x, y }]) => [
        id,
        { x: Math.round(x), y: Math.round(y + back) },
      ]),
    );
  }
  if (places.size === shown.size) return places;

  const sorted = [...lines].sort((a, b) => a - b);
  const passed = strictestOfNeeds(
    new Map(
      Array.from(places, ([id, { y }]) => [
        id,
        sorted.filter((line) => isPastLine(y, line)).length,
      ]),
    ),
    chart.lines
      .filter((rel) => rel.meaning === "needs")
      .map((rel) => ({
        needing: rel.sourceEntityId,
        needed: rel.targetEntityId,
      })),
    (a, b) => a - b,
  );
  /** How far forward a card without a place can be. */
  const furthest = (id: string) =>
    lastPlaceBefore(sorted[passed.get(id) ?? 0] ?? Infinity);

  const grid = new CardGrid(CHART_CARD);
  let left = Infinity;
  let bottom = -Infinity;
  const put = (id: string, at: { x: number; y: number }) => {
    places.set(id, at);
    grid.add(id, at);
    left = Math.min(left, at.x);
    bottom = Math.max(bottom, at.y + CHART_CARD.height);
  };
  for (const [id, at] of [...places]) put(id, at);

  /** What each card is joined to, and whether that goes after or before it. */
  const joined = new Map<string, { id: string; onward: 1 | -1 }[]>();
  const join = (id: string, other: string, onward: 1 | -1) => {
    const others = joined.get(id);
    if (others) others.push({ id: other, onward });
    else joined.set(id, [{ id: other, onward }]);
  };
  for (const rel of chart.lines) {
    const { from, to } = drawnEnds(rel);
    join(from, to, 1);
    join(to, from, -1);
  }

  /** Places the cards joined to placed ones, one after another. */
  const follow = (start: Iterable<string>) => {
    const waiting = [...start];
    for (let i = 0; i < waiting.length; i++) {
      const at = places.get(waiting[i]!)!;
      const spots = new Map<string, Iterator<Point>>();
      for (const { id, onward } of joined.get(waiting[i]!) ?? []) {
        if (places.has(id)) continue;
        const most = furthest(id);
        const key = `${onward} ${most}`;
        if (!spots.has(key)) {
          const next = {
            x: at.x,
            y: Math.min(most, at.y + onward * SPACED.height),
          };
          spots.set(
            key,
            onward === 1 && most < Infinity
              ? spotsAlong(next)
              : spotsBeside(next, onward),
          );
        }
        put(id, nextFree(spots.get(key)!, grid));
        waiting.push(id);
      }
    }
  };
  follow([...places.keys()]);
  // The rest is joined to no card that has a place.
  const [firstLeft, firstTop] = [left, bottom + STEP_GAP];
  const below = new Map<number, Iterator<Point>>();
  const spotsOfRest = (most: number) => {
    const spots =
      below.get(most) ??
      (most === Infinity
        ? spotsBelow(firstLeft, firstTop)
        : spotsAlong({ x: firstLeft, y: Math.min(most, firstTop) }));
    below.set(most, spots);
    return spots;
  };
  const rest = readingOrder(chart)
    .map((card) => card.entity.id)
    .sort((a, b) => Number(joined.has(b)) - Number(joined.has(a)));
  for (const id of rest) {
    if (places.has(id)) continue;
    put(id, nextFree(spotsOfRest(furthest(id)), grid));
    follow([id]);
  }
  return places;
}

/** The records in reading order: what is needed before what needs it. */
export function readingOrder(chart: RelationshipChart): ChartCard[] {
  const places = chartLayout(chart);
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
  entities: readonly EntityListItem[],
  relationships: readonly Relationship[],
  chart: RelationshipChart,
): EntityListItem[][] {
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
