import { levelLinesProblem, requirementText } from "@loreum/references";
import type {
  LevelRequirement,
  TreeDirection,
  TreeLayout,
  TreeLevel,
} from "@loreum/types";
import { CHART_CARD, STEP_GAP } from "@/lib/relationship-chart";

/* Where level lines go in a skill tree, and what the page says about them. */

/** Between a line and the cards next to it. */
const MARGIN = STEP_GAP / 2;
/** The least space between two rows of cards that has room for a line. */
const NARROWEST = 16;
/** The same beside another line, whose label needs space too. */
const NARROWEST_BY_LINE = 40;
/** How far a line goes to rest clear of the cards: one row. */
const NEAR = CHART_CARD.height + STEP_GAP;

/**
 * Where a line is shown, down the screen or, in a tree that reads across, to
 * the right. The same turns a point on the screen into a place.
 */
export function shownLine(forward: number, direction: TreeDirection): number {
  // A place is that of a card's first edge, which is its bottom here.
  return direction === "up" ? CHART_CARD.height - forward : forward;
}

/**
 * How far level lines reach out of the cards on the screen: before the first
 * card and after the last. `cards` are the shown places along the way the tree
 * reads.
 */
export function linesOutside(
  cards: readonly number[],
  lines: readonly { forward: number }[],
  direction: TreeDirection,
): { before: number; after: number } {
  let first = Infinity;
  let last = -Infinity;
  for (const at of cards) {
    first = Math.min(first, at);
    last = Math.max(last, at + CHART_CARD.height);
  }
  let before = 0;
  let after = 0;
  for (const { forward } of cards.length > 0 ? lines : []) {
    const at = shownLine(forward, direction);
    before = Math.max(before, first - at);
    after = Math.max(after, at - last);
  }
  return { before, after };
}

/** The free stretches between rows of cards and other lines. */
function openStretches(
  cards: readonly number[],
  others: readonly number[],
): { from: number; to: number }[] {
  const taken = [
    ...cards.map((from) => ({
      from,
      to: from + CHART_CARD.height,
      line: false,
    })),
    ...others.map((at) => ({
      from: at - MARGIN / 2,
      to: at + MARGIN / 2,
      line: true,
    })),
  ].sort((a, b) => a.from - b.from);
  const open: { from: number; to: number }[] = [];
  let end = { to: -Infinity, line: false };
  for (const next of taken) {
    const least = end.line || next.line ? NARROWEST_BY_LINE : NARROWEST;
    if (next.from - end.to >= least) open.push({ from: end.to, to: next.from });
    if (next.to > end.to) end = next;
  }
  return [...open, { from: end.to, to: Infinity }];
}

/**
 * The places near `wanted` where a line leaves no doubt which cards are past
 * it, nearest first: in the middle between two rows, or anywhere outside the
 * tree. Where cards stand too close for that, it is halfway between the
 * middles of the two cards around it.
 */
function restingPlaces(
  wanted: number,
  cards: readonly number[],
  others: readonly number[],
): number[] {
  const distance = (place: number) => Math.abs(place - wanted);
  const clearOf = (lines: readonly number[]) =>
    openStretches(cards, lines)
      .map(({ from, to }) =>
        from === -Infinity
          ? Math.min(wanted, to - MARGIN)
          : to === Infinity
            ? Math.max(wanted, from + MARGIN)
            : (from + to) / 2,
      )
      .sort((a, b) => distance(a) - distance(b));
  const places = clearOf(others);
  if (distance(clearOf([])[0]!) > NEAR) {
    const middles = cards.map((from) => from + CHART_CARD.height / 2);
    const before = Math.max(...middles.filter((at) => at < wanted));
    const after = Math.min(...middles.filter((at) => at >= wanted));
    if (Number.isFinite(before) && Number.isFinite(after)) {
      places.unshift((before + after) / 2);
    }
  }
  // A card counts as past a line that goes through its middle.
  return places.map(Math.ceil);
}

/**
 * Where a line goes that someone puts at `wanted`: the nearest place where the
 * levels of the tree still rise. `problem` says why it isn't the nearest place
 * of all. Null `forward` means there is no such place.
 */
export function placeForLine(
  line: Pick<TreeLevel, "level" | "name">,
  wanted: number,
  cards: readonly number[],
  others: readonly TreeLevel[],
): { forward: number | null; problem: string | null } {
  const places = restingPlaces(
    Math.round(wanted),
    cards,
    others.map(({ forward }) => forward),
  );
  const problemAt = (forward: number) =>
    levelLinesProblem([
      ...others,
      { level: line.level, name: line.name, forward },
    ]);
  return {
    forward: places.find((forward) => problemAt(forward) === null) ?? null,
    problem: problemAt(places[0]!),
  };
}

/**
 * The next place where a line can rest, on (1) or back (-1) along the tree,
 * however far away it is. Outside the tree that is a row further. Null
 * `forward` means that another line is in the way, and `problem` says which.
 */
export function nextPlaceForLine(
  line: TreeLevel,
  way: 1 | -1,
  cards: readonly number[],
  others: readonly TreeLevel[],
): { forward: number | null; problem: string | null } {
  const isAhead = (place: number) => (place - line.forward) * way > 0;
  /** The middle of a stretch, or the first place of one without an end. */
  const placeIn = ({ from, to }: { from: number; to: number }) =>
    from === -Infinity
      ? to - MARGIN
      : to === Infinity
        ? from + MARGIN
        : (from + to) / 2;
  const places = openStretches(
    cards,
    others.map(({ forward }) => forward),
  ).map(placeIn);
  // Where cards stand too close for a gap, a line goes between two middles.
  const gaps = openStretches(cards, []).map(placeIn);
  const middles = [
    ...new Set(cards.map((from) => from + CHART_CARD.height / 2)),
  ].sort((a, b) => a - b);
  for (let i = 1; i < middles.length; i++) {
    const between = (middles[i - 1]! + middles[i]!) / 2;
    if (gaps.every((gap) => Math.abs(gap - between) > NEAR)) {
      places.push(between);
    }
  }
  const next = places.map(Math.ceil).filter(isAhead);
  if (next.length === 0) next.push(line.forward + NEAR * way);
  let problem: string | null = null;
  for (const forward of next.sort((a, b) => (a - b) * way)) {
    const found = levelLinesProblem([...others, { ...line, forward }]);
    if (found === null) return { forward, problem: null };
    problem ??= found;
  }
  return { forward: null, problem };
}

/** What someone typed for a line: a whole number is a level. */
export function readLevelLine(
  text: string,
): Pick<TreeLevel, "level" | "name"> | null {
  const typed = text.trim().replace(/\s+/g, " ");
  if (!typed) return null;
  if (/^\d+$/.test(typed)) return { level: Number(typed), name: null };
  return { level: null, name: typed };
}

const textOf = (requirement: LevelRequirement | undefined) =>
  requirement ? requirementText(requirement) : null;

/**
 * What a change to a tree did to what records need, as one sentence, or null
 * when nothing changed: "Fireball now needs level 10."
 */
export function requirementNews(
  before: TreeLayout["requirements"],
  after: TreeLayout["requirements"],
  nameOf: (entityId: string) => string | undefined,
): string | null {
  const [then, now] = [before, after].map(
    (all) => new Map(all.map((each) => [each.entityId, textOf(each)])),
  ) as [Map<string, string | null>, Map<string, string | null>];
  const changed = [...new Set([...then.keys(), ...now.keys()])]
    .map((id) => ({
      name: nameOf(id),
      was: then.get(id) ?? null,
      is: now.get(id) ?? null,
    }))
    .filter(({ name, was, is }) => name !== undefined && was !== is)
    .sort((a, b) => a.name!.localeCompare(b.name!));
  const [first] = changed;
  if (!first) return null;
  const one = changed.length === 1;
  const who = one
    ? first.name
    : changed.length === 2
      ? `${first.name} and ${changed[1]!.name}`
      : `${first.name} and ${changed.length - 1} more`;
  if (first.is !== null && changed.every(({ is }) => is === first.is)) {
    return `${who} now ${one ? "needs" : "need"} ${first.is}.`;
  }
  if (changed.every(({ was, is }) => is === null && was === first.was)) {
    return `${who} no longer ${one ? "needs" : "need"} ${first.was}.`;
  }
  return `${changed.length} records now need another level.`;
}
