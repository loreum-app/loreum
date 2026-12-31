import { referenceKey } from "./reference-key";

/*
 * Level lines across a skill tree or tech tree. An author draws a line across
 * the way the tree reads and gives it a level, such as 10, or a name, such as
 * Bronze Age. Every card past the line needs that. The API and the web app
 * share these rules.
 */

/** How wide and high a card is, in pixels. */
export const TREE_CARD_SIZE = 144;

/** What a line asks for: a level or a name, never both. */
export interface LevelLine {
  /** How far forward the line is, in pixels. */
  forward: number;
  level: number | null;
  name: string | null;
}

/**
 * What a record needs. In a tree with levels and names, a record can need one
 * of each.
 */
export interface LevelRequirement {
  level: number | null;
  name: string | null;
}

/** The same, with where the name stands among all names, from 1. */
export interface RankedRequirement extends LevelRequirement {
  nameOrder: number | null;
}

/** One record needs another. */
export interface Need {
  needing: string;
  needed: string;
}

/**
 * Whether a card is past a line, by the middle of the card. `cardForward` is
 * the edge of the card nearest to the start of the tree.
 */
export function isPastLine(cardForward: number, lineForward: number): boolean {
  return cardForward + TREE_CARD_SIZE / 2 >= lineForward;
}

const inOrder = <T extends { forward: number }>(lines: readonly T[]): T[] =>
  [...lines].sort((a, b) => a.forward - b.forward);

/** What a card needs because of where it is: the last level and name passed. */
export function requirementAt(
  cardForward: number,
  lines: readonly LevelLine[],
): LevelRequirement {
  const needed: LevelRequirement = { level: null, name: null };
  for (const line of inOrder(lines)) {
    if (!isPastLine(cardForward, line.forward)) break;
    if (line.level !== null) needed.level = line.level;
    else needed.name = line.name;
  }
  return needed;
}

/** "level 10", "Bronze Age", "level 10 and Bronze Age", or null for nothing. */
export function requirementText({
  level,
  name,
}: LevelRequirement): string | null {
  const parts = [
    ...(level === null ? [] : [`level ${level}`]),
    ...(name === null ? [] : [name]),
  ];
  return parts.join(" and ") || null;
}

/** A line's label: "Level 10" or "Bronze Age". */
export function levelLineText({
  level,
  name,
}: Pick<LevelLine, "level" | "name">): string {
  return name ?? `Level ${level}`;
}

/**
 * Why these can't be the lines of one tree, or null when they can. Levels have
 * to rise in the direction the tree reads. Names go by their place.
 */
export function levelLinesProblem(lines: readonly LevelLine[]): string | null {
  const names = new Set<string>();
  let lower: LevelLine | null = null;
  let previous: LevelLine | null = null;
  for (const line of inOrder(lines)) {
    if (previous?.forward === line.forward) {
      return "There is already a line there.";
    }
    previous = line;
    if (line.name !== null) {
      const key = referenceKey(line.name);
      if (names.has(key)) return `The tree already has ${line.name}.`;
      names.add(key);
      continue;
    }
    if (lower?.level === line.level) {
      return `The tree already has level ${line.level}.`;
    }
    if (lower && lower.level! > line.level!) {
      return `Level ${line.level} has to come before level ${lower.level}.`;
    }
    lower = line;
  }
  return null;
}

/**
 * Gives every record the strictest value among its own and those of all it
 * needs, however far back. Each record is reached first from the strictest
 * value, so records that need each other in a circle end the search.
 */
export function strictestOfNeeds<T>(
  own: ReadonlyMap<string, T>,
  needs: readonly Need[],
  /** Positive when `a` is stricter than `b`. */
  compare: (a: T, b: T) => number,
): Map<string, T> {
  const needing = new Map<string, string[]>();
  for (const need of needs) {
    const others = needing.get(need.needed);
    if (others) others.push(need.needing);
    else needing.set(need.needed, [need.needing]);
  }
  const strictest = new Map<string, T>();
  for (const [start, value] of [...own].sort(([, a], [, b]) => compare(b, a))) {
    if (strictest.has(start)) continue;
    strictest.set(start, value);
    const waiting = [start];
    for (let id = waiting.pop(); id !== undefined; id = waiting.pop()) {
      for (const other of needing.get(id) ?? []) {
        if (strictest.has(other)) continue;
        strictest.set(other, value);
        waiting.push(other);
      }
    }
  }
  return strictest;
}

/**
 * Where each name stands among the names of all trees, from 1. In every tree,
 * a name further forward gets a higher number. Where two trees disagree, the
 * one given first decides.
 */
function orderOfNames(
  trees: readonly { lines: readonly LevelLine[] }[],
): Map<string, { name: string; order: number }> {
  const names = new Map<string, string>();
  const after = new Map<string, Set<string>>();
  const leadsTo = (from: string, to: string) => {
    const seen = new Set([from]);
    // Iterating a Set also visits what is added on the way.
    for (const key of seen) after.get(key)?.forEach((next) => seen.add(next));
    return seen.has(to);
  };
  for (const { lines } of trees) {
    let before: string | null = null;
    for (const { name } of inOrder(lines)) {
      if (name === null) continue;
      const key = referenceKey(name);
      if (!names.has(key)) {
        names.set(key, name);
        after.set(key, new Set());
      }
      if (before !== null && !leadsTo(key, before)) after.get(before)!.add(key);
      before = key;
    }
  }
  const orders = new Map([...names.keys()].map((key) => [key, 1]));
  // There are no circles, so this ends after the longest chain of names.
  for (let changed = true; changed;) {
    changed = false;
    for (const [key, nexts] of after) {
      for (const next of nexts) {
        if (orders.get(next)! > orders.get(key)!) continue;
        orders.set(next, orders.get(key)! + 1);
        changed = true;
      }
    }
  }
  return new Map(
    [...names].map(([key, name]) => [key, { name, order: orders.get(key)! }]),
  );
}

/**
 * What every record needs, from the level lines of all the world's trees. A
 * record needs the strictest of what the trees it is in ask for, and at least
 * what everything it needs asks for. The highest level is the strictest, and
 * so is the name furthest forward. Of names that no tree puts in order, it is
 * the first one of the alphabet.
 */
export function recordRequirements(
  trees: readonly {
    cards: readonly { entityId: string; forward: number }[];
    lines: readonly LevelLine[];
  }[],
  needs: readonly Need[],
): Map<string, RankedRequirement> {
  const names = orderOfNames(trees);
  type Name = { name: string; order: number };
  const byName = (a: Name, b: Name) =>
    a.order - b.order || (a.name < b.name ? 1 : a.name > b.name ? -1 : 0);
  const levels = new Map<string, number>();
  const named = new Map<string, Name>();
  for (const { cards, lines } of trees) {
    for (const { entityId, forward } of cards) {
      const { level, name } = requirementAt(forward, lines);
      if (level !== null) {
        levels.set(entityId, Math.max(level, levels.get(entityId) ?? level));
      }
      if (name !== null) {
        const found = names.get(referenceKey(name))!;
        const other = named.get(entityId);
        if (!other || byName(found, other) > 0) named.set(entityId, found);
      }
    }
  }
  const allLevels = strictestOfNeeds(levels, needs, (a, b) => a - b);
  const allNames = strictestOfNeeds(named, needs, byName);
  return new Map(
    [...new Set([...allLevels.keys(), ...allNames.keys()])].map((id) => [
      id,
      {
        level: allLevels.get(id) ?? null,
        name: allNames.get(id)?.name ?? null,
        nameOrder: allNames.get(id)?.order ?? null,
      },
    ]),
  );
}
