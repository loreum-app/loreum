import type { Quest, QuestNode } from "@loreum/types";
import { CARD_GAP, cardHeight, COLUMN_STEP, pathRows } from "./flow";

/*
 * Places a quest's cards in columns from left to right, each card in a
 * column after every card that leads to it. Paths back to an earlier card
 * are left out while the columns are chosen.
 */

/** Space between two parts of a quest that no path connects. */
const PART_GAP = 80;

/** How many cards without any path stand side by side in one row. */
const LOOSE_PER_ROW = 5;

interface Link {
  from: string;
  to: string;
  /** Where on the card the path leaves, from 0 (top) to 1 (bottom). */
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

function groupBy(links: Link[], key: "from" | "to"): Map<string, Link[]> {
  const groups = new Map<string, Link[]>();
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
function withoutLoops(quest: Quest, links: Link[]): Link[] {
  const leaving = groupBy(links, "from");
  const entered = new Set(links.map((link) => link.to));
  const nodes = [...quest.nodes].sort(byPlace);
  const starts = [
    ...nodes.filter((node) => !entered.has(node.id)),
    // A loop with no way in starts at its leftmost card.
    ...nodes,
  ];
  const state = new Map<string, "open" | "done">();
  const forward: Link[] = [];
  for (const start of starts) {
    if (state.has(start.id)) continue;
    state.set(start.id, "open");
    const stack = [{ id: start.id, next: 0 }];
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
function columnsOf(quest: Quest, forward: Link[]): Map<string, number> {
  const leaving = groupBy(forward, "from");
  const waiting = new Map(
    [...groupBy(forward, "to")].map(([id, links]) => [id, links.length]),
  );
  const columns = new Map(quest.nodes.map((node) => [node.id, 0]));
  const ready = quest.nodes
    .map((node) => node.id)
    .filter((id) => !waiting.has(id));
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

/** Groups of cards that paths connect, each group in the author's order. */
function connectedParts(quest: Quest, links: Link[]): QuestNode[][] {
  const neighbors = new Map<string, string[]>();
  for (const { from, to } of links) {
    neighbors.set(from, [...(neighbors.get(from) ?? []), to]);
    neighbors.set(to, [...(neighbors.get(to) ?? []), from]);
  }
  const nodes = [...quest.nodes].sort(byPlace);
  const seen = new Set<string>();
  return nodes.flatMap((start) => {
    if (seen.has(start.id)) return [];
    const part = new Set([start.id]);
    // Iterating a Set also visits what is added on the way.
    for (const id of part) {
      for (const other of neighbors.get(id) ?? []) part.add(other);
    }
    part.forEach((id) => seen.add(id));
    return [nodes.filter((node) => part.has(node.id))];
  });
}

/**
 * Where Tidy up puts every card. `heights` gives the cards' heights as drawn;
 * a card without one is estimated.
 */
export function tidyLayout(
  quest: Quest,
  heights: ReadonlyMap<string, number> = new Map(),
): Map<string, { x: number; y: number }> {
  const heightOf = (node: QuestNode) =>
    heights.get(node.id) ?? cardHeight(quest, node);
  const nodeById = new Map(quest.nodes.map((node) => [node.id, node]));
  const links = linksOf(quest);
  const forward = withoutLoops(quest, links);
  const columns = columnsOf(quest, forward);
  const arriving = groupBy(forward, "to");
  const layout = new Map<string, { x: number; y: number }>();
  const parts = connectedParts(quest, links);
  let top = 0;

  for (const part of parts.filter((nodes) => nodes.length > 1)) {
    const placed = new Map<string, number>();
    const lastColumn = Math.max(...part.map((node) => columns.get(node.id)!));
    for (let column = 0; column <= lastColumn; column++) {
      // Each card aims to be level with the paths that lead to it.
      const cards = part
        .filter((node) => columns.get(node.id) === column)
        .map((node) => {
          const sources = (arriving.get(node.id) ?? []).map(
            (link) =>
              placed.get(link.from)! +
              link.height * heightOf(nodeById.get(link.from)!),
          );
          const middle =
            sources.length === 0
              ? 0
              : sources.reduce((sum, y) => sum + y, 0) / sources.length;
          return { node, middle, aim: middle - heightOf(node) / 2, y: 0 };
        })
        .sort((a, b) => a.middle - b.middle);
      let free = -Infinity;
      for (const entry of cards) {
        entry.y = Math.max(entry.aim, free);
        free = entry.y + heightOf(entry.node) + CARD_GAP;
      }
      // Cards pushed down by the ones above share the difference.
      const shift =
        cards.reduce((sum, entry) => sum + entry.aim - entry.y, 0) /
        cards.length;
      for (const entry of cards) placed.set(entry.node.id, entry.y + shift);
    }
    const highest = Math.min(...placed.values());
    let bottom = top;
    for (const node of part) {
      const y = Math.round(top + placed.get(node.id)! - highest);
      layout.set(node.id, { x: columns.get(node.id)! * COLUMN_STEP, y });
      bottom = Math.max(bottom, y + heightOf(node));
    }
    top = Math.round(bottom + PART_GAP);
  }

  const loose = parts.filter((nodes) => nodes.length === 1).flat();
  for (let start = 0; start < loose.length; start += LOOSE_PER_ROW) {
    const row = loose.slice(start, start + LOOSE_PER_ROW);
    row.forEach((node, index) =>
      layout.set(node.id, { x: index * COLUMN_STEP, y: top }),
    );
    top = Math.round(top + Math.max(...row.map(heightOf)) + CARD_GAP);
  }
  return layout;
}

/**
 * The cards in the order the list shows them: by how far into the quest they
 * are, then from top to bottom, with the endings last.
 */
export function readingOrder(quest: Quest): QuestNode[] {
  const columns = columnsOf(quest, withoutLoops(quest, linksOf(quest)));
  return [...quest.nodes].sort(
    (a, b) =>
      Number(a.kind === "ENDING") - Number(b.kind === "ENDING") ||
      columns.get(a.id)! - columns.get(b.id)! ||
      a.y - b.y ||
      a.x - b.x,
  );
}
