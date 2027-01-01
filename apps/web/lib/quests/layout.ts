import type { Quest, QuestNode } from "@loreum/types";
import { CARD_GAP, cardHeight, COLUMN_STEP, pathRows } from "./flow";

/*
 * Places the cards of a flowchart in columns from left to right, each card in
 * a column after every card that leads to it. Lines back to an earlier card
 * are left out while the columns are chosen. Quests and the relationship
 * chart both use it.
 */

/** Space between two parts that no line connects. */
const PART_GAP = 80;

/** How many cards without any line stand side by side in one row. */
const LOOSE_PER_ROW = 5;

/** A line from one card to another. */
export interface Link {
  from: string;
  to: string;
  /** Where on the card the line leaves, from 0 (top) to 1 (bottom). */
  height: number;
}

function linksOf(quest: Quest): Link[] {
  const ids = new Set(quest.nodes.map((node) => node.id));
  return quest.nodes.flatMap((node) => {
    const rows = pathRows(quest, node.id);
    return rows.flatMap((row, index) =>
      row.toNodeId !== null && row.toNodeId !== node.id && ids.has(row.toNodeId)
        ? [
            {
              from: node.id,
              to: row.toNodeId,
              height: (index + 1) / (rows.length + 1),
            },
          ]
        : [],
    );
  });
}

/** The two cards that a line of any kind joins. */
type Ends = Pick<Link, "from" | "to">;

function groupBy<T extends Ends>(
  links: readonly T[],
  key: "from" | "to",
): Map<string, T[]> {
  const groups = new Map<string, T[]>();
  for (const link of links) {
    const group = groups.get(link[key]);
    if (group) group.push(link);
    else groups.set(link[key], [link]);
  }
  return groups;
}

/** Cards from left to right and top to bottom, as the author left them. */
function byPlace(a: QuestNode, b: QuestNode): number {
  return a.x - b.x || a.y - b.y;
}

/** The links without those that lead back to a card already on the way. */
export function withoutLoops<T extends Ends>(
  ids: readonly string[],
  links: readonly T[],
): T[] {
  const leaving = groupBy(links, "from");
  const entered = new Set(links.map((link) => link.to));
  const starts = [
    ...ids.filter((id) => !entered.has(id)),
    // A loop with no way in starts at its first card.
    ...ids,
  ];
  const state = new Map<string, "open" | "done">();
  const forward: T[] = [];
  for (const start of starts) {
    if (state.has(start)) continue;
    state.set(start, "open");
    const stack = [{ id: start, next: 0 }];
    while (stack.length > 0) {
      const top = stack.at(-1)!;
      const link = leaving.get(top.id)?.[top.next++];
      if (!link) {
        state.set(top.id, "done");
        stack.pop();
      } else if (state.get(link.to) !== "open") {
        forward.push(link);
        if (!state.has(link.to)) {
          state.set(link.to, "open");
          stack.push({ id: link.to, next: 0 });
        }
      }
    }
  }
  return forward;
}

/** Each card's column: one more than the furthest card that leads to it. */
function columnsOf(
  ids: readonly string[],
  forward: Link[],
): Map<string, number> {
  const leaving = groupBy(forward, "from");
  const waiting = new Map(
    [...groupBy(forward, "to")].map(([id, links]) => [id, links.length]),
  );
  const columns = new Map(ids.map((id) => [id, 0]));
  const ready = ids.filter((id) => !waiting.has(id));
  for (let id = ready.pop(); id !== undefined; id = ready.pop()) {
    for (const { to } of leaving.get(id) ?? []) {
      columns.set(to, Math.max(columns.get(to)!, columns.get(id)! + 1));
      const left = waiting.get(to)! - 1;
      waiting.set(to, left);
      if (left === 0) ready.push(to);
    }
  }
  return columns;
}

/** Groups of cards that lines connect, each group in the given order. */
export function connectedParts(
  ids: readonly string[],
  links: readonly Ends[],
): string[][] {
  const neighbors = new Map<string, string[]>();
  for (const id of ids) neighbors.set(id, []);
  for (const { from, to } of links) {
    neighbors.get(from)?.push(to);
    neighbors.get(to)?.push(from);
  }
  const position = new Map(ids.map((id, i) => [id, i]));
  const seen = new Set<string>();
  return ids.flatMap((start) => {
    if (seen.has(start)) return [];
    const part = new Set([start]);
    // Iterating a Set also visits what is added on the way.
    for (const id of part) {
      for (const other of neighbors.get(id) ?? []) part.add(other);
    }
    part.forEach((id) => seen.add(id));
    return [[...part].sort((a, b) => position.get(a)! - position.get(b)!)];
  });
}

/**
 * Where every card goes. `ids` gives the cards in the order in which cards
 * of one column, and cards without lines, are placed.
 */
export function flowLayout({
  ids,
  links,
  heightOf,
  columnStep = COLUMN_STEP,
}: {
  ids: readonly string[];
  links: Link[];
  heightOf: (id: string) => number;
  columnStep?: number;
}): Map<string, { x: number; y: number }> {
  const forward = withoutLoops(ids, links);
  const columns = columnsOf(ids, forward);
  const arriving = groupBy(forward, "to");
  const layout = new Map<string, { x: number; y: number }>();
  const parts = connectedParts(ids, links);
  let top = 0;

  for (const part of parts.filter((cards) => cards.length > 1)) {
    const placed = new Map<string, number>();
    const lastColumn = Math.max(...part.map((id) => columns.get(id)!));
    for (let column = 0; column <= lastColumn; column++) {
      // Each card aims to be level with the lines that lead to it.
      const cards = part
        .filter((id) => columns.get(id) === column)
        .map((id) => {
          const sources = (arriving.get(id) ?? []).map(
            (link) =>
              placed.get(link.from)! + link.height * heightOf(link.from),
          );
          const middle =
            sources.length === 0
              ? 0
              : sources.reduce((sum, y) => sum + y, 0) / sources.length;
          return { id, middle, aim: middle - heightOf(id) / 2, y: 0 };
        })
        .sort((a, b) => a.middle - b.middle);
      let free = -Infinity;
      for (const entry of cards) {
        entry.y = Math.max(entry.aim, free);
        free = entry.y + heightOf(entry.id) + CARD_GAP;
      }
      // Cards pushed down by the ones above share the difference.
      const shift =
        cards.reduce((sum, entry) => sum + entry.aim - entry.y, 0) /
        cards.length;
      for (const entry of cards) placed.set(entry.id, entry.y + shift);
    }
    const highest = Math.min(...placed.values());
    let bottom = top;
    for (const id of part) {
      const y = Math.round(top + placed.get(id)! - highest);
      layout.set(id, { x: columns.get(id)! * columnStep, y });
      bottom = Math.max(bottom, y + heightOf(id));
    }
    top = Math.round(bottom + PART_GAP);
  }

  const loose = parts.filter((cards) => cards.length === 1).flat();
  for (let start = 0; start < loose.length; start += LOOSE_PER_ROW) {
    const row = loose.slice(start, start + LOOSE_PER_ROW);
    row.forEach((id, index) =>
      layout.set(id, { x: index * columnStep, y: top }),
    );
    top = Math.round(top + Math.max(...row.map(heightOf)) + CARD_GAP);
  }
  return layout;
}

/** A quest's cards by where the author left them. */
function idsByPlace(quest: Quest): string[] {
  return [...quest.nodes].sort(byPlace).map((node) => node.id);
}

/**
 * Where Tidy up puts every card. `heights` gives the cards' heights as drawn;
 * a card without one is estimated.
 */
export function tidyLayout(
  quest: Quest,
  heights: ReadonlyMap<string, number> = new Map(),
): Map<string, { x: number; y: number }> {
  const nodeById = new Map(quest.nodes.map((node) => [node.id, node]));
  return flowLayout({
    ids: idsByPlace(quest),
    links: linksOf(quest),
    heightOf: (id) => heights.get(id) ?? cardHeight(quest, nodeById.get(id)!),
  });
}

/**
 * The cards in the order the list shows them: by how far into the quest they
 * are, then from top to bottom, with the endings last.
 */
export function readingOrder(quest: Quest): QuestNode[] {
  const ids = idsByPlace(quest);
  const columns = columnsOf(ids, withoutLoops(ids, linksOf(quest)));
  return [...quest.nodes].sort(
    (a, b) =>
      Number(a.kind === "ENDING") - Number(b.kind === "ENDING") ||
      columns.get(a.id)! - columns.get(b.id)! ||
      a.y - b.y ||
      a.x - b.x,
  );
}
