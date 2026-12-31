import { CardGrid } from "@/lib/card-grid";
import { CARD_GAP } from "@/lib/quests/flow";
import { connectedParts, withoutLoops } from "@/lib/quests/layout";
import { isPastLine } from "@loreum/references";
import { TREE_LIMITS, type TreePlace } from "@loreum/types";
import {
  CHART_CARD,
  drawnEnds,
  placeCards,
  STEP_GAP,
  type Places,
  type RelationshipChart,
} from "@/lib/relationship-chart";

/*
 * Tidy up for a skill tree: keeps the shape an author gave it and evens it
 * out. It works on the tree as it reads from top to bottom, so y is how far
 * forward a card is, and x its side.
 *
 * Each connected part of the tree is put in rows. A card that stands level
 * with the card it needs stays in that row, and one ahead of it goes to the
 * next row. Cards keep their left-to-right order within a row. The parts then
 * go back to where they were, on a grid that they share.
 *
 * Level lines divide the tree into bands. Every card stays in its band: the
 * rows of one band come before those of the next, and the lines move along
 * into the gaps between them.
 */

const { width: CARD } = CHART_CARD;
const ROW = CARD + STEP_GAP;
/** Cards nearer to each other's row than to the next one are level. */
const LEVEL = ROW / 2;
/** Tidying can settle what an unusual shape left open. It stops by then. */
const PASSES = 6;

/** Which card is in an earlier row than another, or in the same one. */
interface Order {
  from: string;
  to: string;
  /** 1 when `to` goes in a later row, 0 when it can share the row. */
  rows: 0 | 1;
  needs: boolean;
}

type Neighbors = ReadonlyMap<string, readonly Order[]>;

function groupBy(orders: readonly Order[], end: "from" | "to"): Neighbors {
  const groups = new Map<string, Order[]>();
  for (const order of orders) {
    const group = groups.get(order[end]);
    if (group) group.push(order);
    else groups.set(order[end], [order]);
  }
  return groups;
}

/**
 * Gives two cards the same number when each can be reached from the other, so
 * that they are in a ring (Kosaraju's algorithm).
 */
function ringNumbers(
  ids: readonly string[],
  orders: readonly Order[],
): ReadonlyMap<string, number> {
  const leaving = groupBy(orders, "from");
  const arriving = groupBy(orders, "to");
  const seen = new Set<string>();
  const finished: string[] = [];
  for (const start of ids) {
    if (seen.has(start)) continue;
    seen.add(start);
    const stack = [{ id: start, next: 0 }];
    while (stack.length > 0) {
      const top = stack.at(-1)!;
      const order = leaving.get(top.id)?.[top.next++];
      if (!order) {
        finished.push(top.id);
        stack.pop();
      } else if (!seen.has(order.to)) {
        seen.add(order.to);
        stack.push({ id: order.to, next: 0 });
      }
    }
  }
  const numbers = new Map<string, number>();
  for (const start of finished.reverse()) {
    if (numbers.has(start)) continue;
    const number = numbers.size;
    numbers.set(start, number);
    const waiting = [start];
    for (let id = waiting.pop(); id !== undefined; id = waiting.pop()) {
      for (const { from } of arriving.get(id) ?? []) {
        if (numbers.has(from)) continue;
        numbers.set(from, number);
        waiting.push(from);
      }
    }
  }
  return numbers;
}

/** What the lines and the places say about the rows. It has no loops. */
function rowOrders(
  chart: RelationshipChart,
  ids: readonly string[],
  places: Places,
  bandOf: ReadonlyMap<string, number>,
): Order[] {
  const sameBand = (a: string, b: string) => bandOf.get(a) === bandOf.get(b);
  const byPlace = (from: string, to: string, needs: boolean): Order => {
    const [a, b] = [places.get(from)!, places.get(to)!];
    const ahead = b.y - a.y;
    if (Math.abs(ahead) < LEVEL && sameBand(from, to)) {
      // Neither comes first, so they are taken from left to right.
      return needs || a.x <= b.x
        ? { from, to, rows: 0, needs }
        : { from: to, to: from, rows: 0, needs };
    }
    return ahead > 0
      ? { from, to, rows: 1, needs }
      : { from: to, to: from, rows: 1, needs };
  };
  const needs: Order[] = [];
  const strengths: Order[] = [];
  for (const rel of chart.lines) {
    const { from, to } = drawnEnds(rel);
    if (from === to) continue;
    if (rel.meaning === "needs") needs.push(byPlace(from, to, true));
    else strengths.push(byPlace(from, to, false));
  }

  // A card behind something it needs goes after it, unless a level line is
  // between them. In a ring of cards that need each other that can't hold for
  // all, and the places decide.
  const required = chart.lines.flatMap((rel): Order[] => {
    const { from, to } = drawnEnds(rel);
    return rel.meaning === "needs" && from !== to
      ? [{ from, to, rows: 1, needs: true }]
      : [];
  });
  const ring = ringNumbers(ids, required);
  const settled = needs.map((order, i): Order => {
    const { from, to } = required[i]!;
    const behind = order.from !== from;
    return behind && sameBand(from, to) && ring.get(from) !== ring.get(to)
      ? required[i]!
      : order;
  });

  // What is strong against what never moves a card before one it needs.
  const all = [...settled, ...strengths];
  const mixed = ringNumbers(ids, all);
  const kept = all.filter(
    ({ from, to, needs }) => needs || mixed.get(from) !== mixed.get(to),
  );
  return withoutLoops(ids, kept);
}

/** Each card's row among these cards of one part and band, counted from 0. */
function rowsOf(
  ids: readonly string[],
  orders: readonly Order[],
  places: Places,
): Map<string, number> {
  const leaving = groupBy(orders, "from");
  const arriving = groupBy(orders, "to");
  const waiting = new Map(ids.map((id) => [id, arriving.get(id)?.length ?? 0]));
  /** Every card after all that come before it. */
  const sorted = ids.filter((id) => waiting.get(id) === 0);
  for (const id of sorted) {
    for (const { to } of leaving.get(id) ?? []) {
      const left = waiting.get(to)! - 1;
      waiting.set(to, left);
      if (left === 0) sorted.push(to);
    }
  }
  const earliest = (starts: ReadonlyMap<string, number>) => {
    const rows = new Map<string, number>();
    for (const id of sorted) {
      rows.set(
        id,
        (arriving.get(id) ?? []).reduce(
          (row, order) => Math.max(row, rows.get(order.from)! + order.rows),
          starts.get(id) ?? 0,
        ),
      );
    }
    return rows;
  };

  // A card that needs nothing can stand in any row before those that need
  // it, and takes the one nearest to its place. The longest chain has a card
  // in every row, which says where the author's rows are.
  const first = earliest(new Map());
  const latest = new Map<string, number>();
  for (const id of [...sorted].reverse()) {
    const after = leaving.get(id) ?? [];
    latest.set(
      id,
      after.length === 0
        ? first.get(id)!
        : Math.min(...after.map(({ to, rows }) => latest.get(to)! - rows)),
    );
  }
  const heights: number[][] = [];
  for (const id of sorted) {
    const row = first.get(id)!;
    if (row === latest.get(id)) (heights[row] ??= []).push(places.get(id)!.y);
  }
  const levels = heights.map(
    (ys) => ys.reduce((sum, y) => sum + y, 0) / ys.length,
  );
  const starts = new Map<string, number>();
  for (const id of sorted) {
    if (arriving.has(id)) continue;
    const { y } = places.get(id)!;
    let best = 0;
    for (let row = 1; row <= latest.get(id)!; row++) {
      if (Math.abs(levels[row]! - y) < Math.abs(levels[best]! - y)) best = row;
    }
    starts.set(id, best);
  }
  return earliest(starts);
}

/**
 * Places cards in their order, at least a step apart, as near as they can be
 * to where they aim. Cards that aim for the same place share it around its
 * middle. One that only follows another (`leads` false) doesn't pull.
 */
function spread(
  aims: readonly { x: number; leads: boolean }[],
  step: number,
): number[] {
  const blocks: { count: number; sum: number; pull: number; led: number }[] =
    [];
  const middle = ({ count, sum, pull, led }: (typeof blocks)[number]) =>
    led > 0 ? pull / led : sum / count;
  aims.forEach(({ x, leads }, i) => {
    const aim = x - i * step;
    let block = {
      count: 1,
      sum: aim,
      pull: leads ? aim : 0,
      led: Number(leads),
    };
    while (blocks.length > 0 && middle(blocks.at(-1)!) > middle(block)) {
      const before = blocks.pop()!;
      block = {
        count: before.count + block.count,
        sum: before.sum + block.sum,
        pull: before.pull + block.pull,
        led: before.led + block.led,
      };
    }
    blocks.push(block);
  });
  let index = 0;
  return blocks.flatMap((block) =>
    Array.from({ length: block.count }, () => middle(block) + index++ * step),
  );
}

/** Where the cards of one part go, from their rows and order alone. */
function partLayout(
  rows: readonly (readonly string[])[],
  rowOf: ReadonlyMap<string, number>,
  orders: readonly Order[],
  step: number,
): Map<string, number> {
  const leaving = groupBy(orders, "from");
  const arriving = groupBy(orders, "to");
  const at = new Map<string, number>();
  const levelWith = (id: string) => [
    ...(arriving.get(id) ?? []).map(({ from }) => from),
    ...(leaving.get(id) ?? []).map(({ to }) => to),
  ];

  /** Puts a row where the cards joined to it in other rows are. */
  const place = (row: readonly string[], joined: (id: string) => string[]) => {
    const now = row.map((id, i) => at.get(id) ?? i * step);
    const index = new Map(row.map((id, i) => [id, i]));
    /** How far each card moves; undefined until that is known. */
    const shifts = row.map((id, i) => {
      const xs = joined(id).map((other) => at.get(other)!);
      return xs.length > 0
        ? xs.reduce((sum, x) => sum + x, 0) / xs.length - now[i]!
        : undefined;
    });
    const leads = shifts.map((shift) => shift !== undefined);
    // The others go along with a card they stand beside, or else with their
    // neighbor in the row.
    const known = row.filter((_, i) => leads[i]);
    for (const id of known) {
      for (const other of levelWith(id)) {
        const i = index.get(other);
        if (i === undefined || shifts[i] !== undefined) continue;
        shifts[i] = shifts[index.get(id)!];
        known.push(other);
      }
    }
    for (let i = 1; i < row.length; i++) shifts[i] ??= shifts[i - 1];
    for (let i = row.length - 2; i >= 0; i--) shifts[i] ??= shifts[i + 1];
    const xs = spread(
      now.map((x, i) => ({ x: x + (shifts[i] ?? 0), leads: leads[i]! })),
      step,
    );
    row.forEach((id, i) => at.set(id, xs[i]!));
  };

  rows.forEach((row, number) =>
    place(row, (id) =>
      (arriving.get(id) ?? []).flatMap(({ from }) =>
        rowOf.get(from)! < number ? [from] : [],
      ),
    ),
  );
  // Then each card goes over the middle of what follows it.
  for (let number = rows.length - 2; number >= 0; number--) {
    place(rows[number]!, (id) =>
      (leaving.get(id) ?? []).flatMap(({ to }) =>
        rowOf.get(to)! > number ? [to] : [],
      ),
    );
  }
  return at;
}

/** A tree that reads down, with the y of its level lines, in order. */
export interface Arrangement {
  places: Places;
  lines: readonly number[];
}

/** The cards of one part in one band, whose rows follow each other. */
interface Block {
  band: number;
  /** Each card's row in the block, from 0. */
  rowOf: ReadonlyMap<string, number>;
  rows: number;
  /** Where its first card was. */
  y: number;
}

/** The first row of each block in the whole tree, and of each band. */
function stackBands(
  parts: readonly { blocks: readonly Block[] }[],
  lineCount: number,
): { rowOfBlock: ReadonlyMap<Block, number>; firstRows: number[] } {
  const byBand = Array.from({ length: lineCount + 1 }, (): Block[] => []);
  for (const { blocks } of parts) {
    for (const block of blocks) byBand[block.band]!.push(block);
  }
  const rowOfBlock = new Map<Block, number>();
  const firstRows: number[] = [];
  let next = 0;
  byBand.forEach((blocks, band) => {
    firstRows.push(next);
    // The largest part comes first, and the others go into its rows.
    const rows = blocks.map((block) =>
      Math.round((block.y - blocks[0]!.y) / ROW),
    );
    let first = Infinity;
    for (const row of rows) first = Math.min(first, row);
    let count = 0;
    blocks.forEach((block, i) => {
      const row = rows[i]! - first;
      rowOfBlock.set(block, next + row);
      count = Math.max(count, row + block.rows);
    });
    // Between two lines without a card there is space for a row.
    const between = band > 0 && band < lineCount;
    next += count || Number(between);
  });
  return { rowOfBlock, firstRows };
}

function tidyOnce(
  chart: RelationshipChart,
  { places, lines }: Arrangement,
): Arrangement {
  const names = chart.cards.map((card) => card.entity.id);
  const ids = [...names].sort((a, b) => {
    const [p, q] = [places.get(a)!, places.get(b)!];
    return p.y - q.y || p.x - q.x;
  });
  const bandOf = new Map(
    ids.map((id) => {
      const { y } = places.get(id)!;
      return [id, lines.filter((line) => isPastLine(y, line)).length];
    }),
  );
  const ordersOf = groupBy(rowOrders(chart, ids, places, bandOf), "from");
  const inBlocks = connectedParts(ids, chart.lines.map(drawnEnds))
    .map((part) => {
      const orders = part.flatMap((id) => ordersOf.get(id) ?? []);
      const inBands = new Map<number, string[]>();
      for (const id of part) {
        const band = bandOf.get(id)!;
        const own = inBands.get(band);
        if (own) own.push(id);
        else inBands.set(band, [id]);
      }
      const blocks = Array.from(inBands, ([band, own]): Block => {
        const rowOf = rowsOf(
          own,
          orders.filter(
            ({ from, to }) =>
              bandOf.get(from) === band && bandOf.get(to) === band,
          ),
          places,
        );
        let rows = 0;
        for (const row of rowOf.values()) rows = Math.max(rows, row + 1);
        const [first] = own
          .filter((id) => rowOf.get(id) === 0)
          .sort((a, b) => places.get(a)!.x - places.get(b)!.x);
        return { band, rowOf, rows, y: places.get(first!)!.y };
      });
      return { part, orders, blocks };
    })
    .sort((a, b) => b.part.length - a.part.length);

  const { rowOfBlock, firstRows } = stackBands(inBlocks, lines.length);
  const rowOf = new Map<string, number>();
  for (const { blocks } of inBlocks) {
    for (const block of blocks) {
      for (const [id, row] of block.rowOf) {
        rowOf.set(id, rowOfBlock.get(block)! + row);
      }
    }
  }
  // A line between two cards of a row needs the same space as one between
  // rows. The whole tree then has it, so that its columns stay even.
  const isBeside = inBlocks.some(({ orders }) =>
    orders.some(({ from, to }) => rowOf.get(from) === rowOf.get(to)),
  );
  const step = CARD + (isBeside ? STEP_GAP : CARD_GAP);

  const parts = inBlocks.map(({ part, orders }) => {
    const byRow = new Map<number, string[]>();
    for (const id of part) {
      const row = byRow.get(rowOf.get(id)!);
      if (row) row.push(id);
      else byRow.set(rowOf.get(id)!, [id]);
    }
    const rows = [...byRow.keys()]
      .sort((a, b) => a - b)
      .map((row) =>
        byRow.get(row)!.sort((a, b) => places.get(a)!.x - places.get(b)!.x),
      );
    const index = new Map(rows.flatMap((row, i) => row.map((id) => [id, i])));
    const xs = partLayout(rows, index, orders, step);
    // A part is where its first card was.
    const first = rows[0]![0]!;
    return {
      first,
      x: places.get(first)!.x,
      row: rowOf.get(first)!,
      cards: part.map((id) => ({
        id,
        x: Math.round(xs.get(id)! - xs.get(first)!),
        row: rowOf.get(id)!,
      })),
    };
  });

  // The largest part stays, and the others go to the nearest free place that
  // is a number of columns and rows away from it.
  const [main, ...others] = parts;
  if (!main) return { places: new Map(), lines };
  const top = places.get(main.first)!.y - main.row * ROW;
  const grid = new CardGrid(CHART_CARD);
  const tidy: Places = new Map();
  const put = (part: typeof main, x: number) => {
    for (const card of part.cards) {
      const at = { x: x + card.x, y: top + card.row * ROW };
      tidy.set(card.id, at);
      grid.add(card.id, at);
    }
  };
  const isFree = (at: { x: number; y: number }) => {
    const box = grid.boxAt(at);
    const gap = CARD_GAP - 1;
    return (
      grid.within({
        left: box.left - gap,
        top: box.top - gap,
        right: box.right + gap,
        bottom: box.bottom + gap,
      }).length === 0
    );
  };
  /**
   * For cards in one row and as far from the grid's columns, the column to
   * try after one that was taken. Taken columns stay taken, so placing many
   * parts at one spot stays quick.
   */
  const afterTaken = new Map<string, Map<number, number>>();
  /** The first column from `from` on where a card of a part is free. */
  const freeColumn = (from: number, dx: number, y: number): number => {
    const whole = Math.floor(dx / step);
    const beside = dx - whole * step;
    const key = `${y} ${beside}`;
    const after = afterTaken.get(key) ?? new Map<number, number>();
    afterTaken.set(key, after);
    const passed: number[] = [];
    let column = from + whole;
    for (;;) {
      const next = after.get(column);
      if (
        next === undefined &&
        isFree({ x: main.x + column * step + beside, y })
      ) {
        break;
      }
      passed.push(column);
      column = next ?? column + 1;
    }
    for (const taken of passed) after.set(taken, column);
    return column - whole;
  };
  put(main, main.x);
  const inOrder = [...others].sort((a, b) => a.row - b.row || a.x - b.x);
  for (const part of inOrder) {
    let column = Math.round((part.x - main.x) / step);
    // A card that has to go further takes the others along, so all are asked
    // again until none has to.
    for (let settled = 0, i = 0; settled < part.cards.length; i++) {
      const card = part.cards[i % part.cards.length]!;
      const free = freeColumn(column, card.x, top + card.row * ROW);
      settled = free === column ? settled + 1 : 1;
      column = free;
    }
    put(part, main.x + column * step);
  }
  return {
    places: new Map(names.map((id) => [id, tidy.get(id)!])),
    lines: lines.map((_, i) => top + firstRows[i + 1]! * ROW - STEP_GAP / 2),
  };
}

export const samePlaces = (a: Places, b: Places): boolean =>
  a.size === b.size &&
  [...a].every(([id, { x, y }]) => {
    const other = b.get(id);
    return other?.x === x && other.y === y;
  });

/**
 * Where Tidy up puts every card and level line of a tree that an author has
 * arranged. Every card stays on its side of every line. Doing it again changes
 * nothing.
 */
export function tidyTree(
  chart: RelationshipChart,
  arrangement: Arrangement,
): Arrangement {
  let tidy = arrangement;
  for (let pass = 0; pass < PASSES; pass++) {
    const next = tidyOnce(chart, tidy);
    if (
      samePlaces(next.places, tidy.places) &&
      next.lines.every((line, i) => line === tidy.lines[i])
    ) {
      break;
    }
    tidy = next;
  }
  return withinLimits(tidy);
}

/** Whether every card and line is where the server can store it. */
export function fitsLimits({ places, lines }: Arrangement): boolean {
  const fits = (at: number) => Math.abs(at) <= TREE_LIMITS.position;
  for (const { x, y } of places.values())
    if (!fits(x) || !fits(y)) return false;
  return lines.every(fits);
}

/** Moves the whole tree back when it reaches further than a card can be. */
function withinLimits({ places, lines }: Arrangement): Arrangement {
  const shift = (values: number[]) => {
    let [least, most] = [Infinity, -Infinity];
    for (const value of values) {
      least = Math.min(least, value);
      most = Math.max(most, value);
    }
    return least < -TREE_LIMITS.position || most > TREE_LIMITS.position
      ? -Math.round((least + most) / 2)
      : 0;
  };
  const all = [...places.values()];
  const dx = shift(all.map(({ x }) => x));
  const dy = shift([...all.map(({ y }) => y), ...lines]);
  if (dx === 0 && dy === 0) return { places, lines };
  return {
    places: new Map(
      Array.from(places, ([id, { x, y }]) => [id, { x: x + dx, y: y + dy }]),
    ),
    lines: lines.map((line) => line + dy),
  };
}

/**
 * Where each card of the tree is shown, as it reads from top to bottom. A tree
 * that nobody has arranged is shown tidied up, so that Tidy up never moves a
 * card that no author moved. `lines` is where its level lines are.
 */
export function shownPlaces(
  chart: RelationshipChart,
  stored: readonly TreePlace[],
  lines: readonly number[] = [],
): Places {
  const places = placeCards(chart, stored, lines);
  const shown = new Set(chart.cards.map((card) => card.entity.id));
  return lines.length > 0 || stored.some(({ entityId }) => shown.has(entityId))
    ? places
    : tidyTree(chart, { places, lines }).places;
}
