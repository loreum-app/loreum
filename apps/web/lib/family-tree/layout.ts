import { childrenOf, type Family, type FamilyGraph } from "./graph";

/*
 * Places a family tree around one person: ancestors above, descendants
 * below, a row for each generation.
 *
 * A block is a group of cards with its left and right edge in every row it
 * reaches. Blocks are put side by side so that no row overlaps, and parents
 * are centered above their children. Each person has one card. Where a
 * relationship needs them in another row (a loop, or a marriage between
 * generations), a repeat card stands in for them and leads to nothing below
 * or above it, so every walk ends.
 */

export const CARD_WIDTH = 184;
export const CARD_HEIGHT = 64;
const GAP = 28;
const STEP = CARD_WIDTH + GAP;
/** The space between two rows, without the family lines that share it. */
const ROW_GAP = 60;
const LANE_HEIGHT = 12;
/** How far apart lines from one card start. */
const PORT_GAP = 14;

/** Which branches are open, by the person whose card opens them. */
export interface OpenBranches {
  /** Parents, and siblings without a recorded parent. */
  up: ReadonlySet<string>;
  /** Partners and children. */
  down: ReadonlySet<string>;
}

export interface TreeCard {
  key: string;
  personId: string;
  /** Stands in for a person whose own card is in another row. */
  repeat: boolean;
  row: number;
  x: number;
  y: number;
  /** Close relatives above and below that aren't drawn next to this card. */
  hiddenAbove: number;
  hiddenBelow: number;
}

export type LineStyle = "solid" | "dashed" | "dotted";

export interface TreeLine {
  key: string;
  kind: "partner" | "family" | "siblings";
  /** The people it connects. */
  personIds: string[];
  paths: { points: [number, number][]; style: LineStyle }[];
}

export interface TreeLayout {
  cards: TreeCard[];
  lines: TreeLine[];
  width: number;
  height: number;
}

type Side = "both" | "left" | "right";

/**
 * Where someone's partners go. With siblings beside them, all partners go on
 * the side away from the siblings, so that the partner's own family has room
 * above and the two families' lines don't cross.
 */
interface PartnerPlaces {
  first: "left" | "right";
  others: "left" | "right";
}
const AROUND: PartnerPlaces = { first: "right", others: "left" };
const TO_LEFT: PartnerPlaces = { first: "left", others: "left" };
const TO_RIGHT: PartnerPlaces = { first: "right", others: "right" };

/** Cards placed relative to each other, by the x of their left edge. */
class Block {
  readonly cards = new Map<string, number>();
  private readonly edges = new Map<number, { left: number; right: number }>();

  /** `anchor` is the card that lines from above lead to. */
  constructor(readonly anchor: string) {}

  static row(keys: readonly string[], row: number, anchor: string): Block {
    const block = new Block(anchor);
    keys.forEach((key, index) => block.put(key, row, index * STEP));
    return block;
  }

  x(key: string): number {
    return this.cards.get(key)!;
  }

  private put(key: string, row: number, x: number) {
    this.cards.set(key, x);
    this.widen(row, x, x + CARD_WIDTH);
  }

  private widen(row: number, left: number, right: number) {
    const edge = this.edges.get(row);
    this.edges.set(
      row,
      edge
        ? {
            left: Math.min(edge.left, left),
            right: Math.max(edge.right, right),
          }
        : { left, right },
    );
  }

  /** Adds another block's cards, moved by `dx`. */
  add(other: Block, dx: number) {
    for (const [key, x] of other.cards) this.cards.set(key, x + dx);
    for (const [row, { left, right }] of other.edges) {
      this.widen(row, left + dx, right + dx);
    }
  }

  /** How far to move `other` so it is just clear of this block on one side. */
  clear(other: Block, side: "left" | "right"): number {
    let dx: number | null = null;
    for (const [row, { left, right }] of other.edges) {
      const edge = this.edges.get(row);
      if (!edge) continue;
      const needed =
        side === "right" ? edge.right + GAP - left : edge.left - GAP - right;
      dx =
        dx === null
          ? needed
          : side === "right"
            ? Math.max(dx, needed)
            : Math.min(dx, needed);
    }
    return dx ?? 0;
  }

  addBeside(other: Block, side: "left" | "right") {
    this.add(other, this.clear(other, side));
  }

  /** Adds a block as near `dx` as it fits, moving it to `side` if needed. */
  addNear(other: Block, dx: number, side: "left" | "right") {
    if (this.cards.size === 0 || !this.overlaps(other, dx)) {
      this.add(other, dx);
      return;
    }
    this.addBeside(other, side);
  }

  private overlaps(other: Block, dx: number): boolean {
    for (const [row, { left, right }] of other.edges) {
      const edge = this.edges.get(row);
      if (
        edge &&
        left + dx < edge.right + GAP &&
        right + dx > edge.left - GAP
      ) {
        return true;
      }
    }
    return false;
  }
}

const middle = (xs: readonly number[]) =>
  (Math.min(...xs) + Math.max(...xs)) / 2;

class TreeBuilder {
  /** The row of each person's own card. */
  readonly rows = new Map<string, number>();
  /** Every card, by key; a repeat's key holds its row. */
  readonly drawn = new Map<string, { personId: string; row: number }>();

  /** The side of the tree that each partner's own family is drawn on. */
  private readonly sides = new Map<string, "left" | "right">();

  constructor(
    private readonly graph: FamilyGraph,
    private readonly open: OpenBranches,
  ) {}

  /** The key of a person's card in this row, or null. */
  cardAt(personId: string, row: number): string | null {
    if (this.rows.get(personId) === row) return personId;
    const repeat = `${personId} again in ${row}`;
    return this.drawn.has(repeat) ? repeat : null;
  }

  private claim(personId: string, row: number): string {
    this.rows.set(personId, row);
    this.drawn.set(personId, { personId, row });
    return personId;
  }

  private repeat(personId: string, row: number): string {
    const key = `${personId} again in ${row}`;
    this.drawn.set(key, { personId, row });
    return key;
  }

  /**
   * Claims a card in this row for each person without one there: their own,
   * or a repeat when their own is in another row.
   */
  private claimRow(personIds: Iterable<string>, row: number) {
    const claimed: { personId: string; key: string }[] = [];
    for (const personId of personIds) {
      if (this.cardAt(personId, row) !== null) continue;
      const key = this.rows.has(personId)
        ? this.repeat(personId, row)
        : this.claim(personId, row);
      claimed.push({ personId, key });
    }
    return claimed;
  }

  /** Partners, and others someone has children with. */
  private coupledWith(id: string): string[] {
    return [
      ...new Set([
        ...(this.graph.partnersOf.get(id) ?? []).map((p) => p.partnerId),
        ...(this.graph.familiesAsParent.get(id) ?? []).flatMap((family) =>
          family.parents.filter((parent) => parent !== id),
        ),
      ]),
    ];
  }

  place(focus: string): Block {
    this.claim(focus, 0);
    const besideSiblings =
      this.open.up.has(focus) &&
      (this.graph.familiesAsChild.get(focus) ?? []).some(
        (family) => family.children.length > 1 && this.showsChildren(family),
      );
    const main = this.descend(focus, 0, besideSiblings ? TO_RIGHT : AROUND);
    this.ascend(main, focus, "both");
    // What was opened from the cards of partners and other relatives. A Map
    // visits the people added while it is iterated, so theirs is added too.
    for (const [personId, row] of this.rows) {
      const side = this.sides.get(personId) ?? "right";
      this.ascend(main, personId, side);
      this.addOtherFamilies(main, personId, row, side);
    }
    return main;
  }

  private readonly ascended = new Set<string>();

  /** Whether a family's children are drawn when one of them opens upwards. */
  private showsChildren(family: Family): boolean {
    return (
      family.parents.length === 0 ||
      family.parents.some((parent) => this.open.down.has(parent))
    );
  }

  /** A person whose card is claimed, with their open partners and children. */
  private descend(id: string, row: number, places: PartnerPlaces): Block {
    if (!this.open.down.has(id)) return Block.row([id], row, id);
    const keys = [id];
    // A partner of an opened partner goes on the same side as that partner.
    const couples = [id];
    for (const one of couples) {
      if (one !== id && !this.open.down.has(one)) continue;
      for (const { personId, key } of this.claimRow(
        this.coupledWith(one),
        row,
      )) {
        const side =
          one !== id
            ? this.sides.get(one)!
            : keys.length === 2
              ? places.others
              : places.first;
        if (side === "left") keys.unshift(key);
        else keys.push(key);
        if (key === personId) {
          couples.push(personId);
          this.sides.set(personId, side);
        }
      }
    }
    const block = Block.row(keys, row, id);
    const order = new Map(keys.map((key, index) => [key, index]));
    const place = (family: Family) =>
      middle(family.parents.flatMap((parent) => order.get(parent) ?? []));
    const families = [
      ...new Set(
        couples
          .filter((one) => this.open.down.has(one))
          .flatMap((one) => this.graph.familiesAsParent.get(one) ?? []),
      ),
    ].sort((a, b) => place(a) - place(b));
    const children = this.childBlocks(families, row + 1);
    if (children) {
      const center = middle(keys.map((key) => block.x(key)));
      block.add(children.block, center - middle(children.anchors));
    }
    return block;
  }

  /** The children of these families side by side, or null without any. */
  private childBlocks(families: readonly Family[], row: number) {
    const claimed = this.claimRow(
      families.flatMap((family) => family.children.map((child) => child.id)),
      row,
    );
    const blocks = claimed.map(({ personId, key }, index) => {
      if (key !== personId) return Block.row([key], row, key);
      const places =
        claimed.length === 1 ? AROUND : index === 0 ? TO_LEFT : TO_RIGHT;
      return this.descend(personId, row, places);
    });
    const [first, ...rest] = blocks;
    if (!first) return null;
    const block = new Block(first.anchor);
    block.add(first, 0);
    for (const next of rest) block.addBeside(next, "right");
    return { block, anchors: blocks.map(({ anchor }) => block.x(anchor)) };
  }

  /**
   * Adds the parents of a person already in `main`, the siblings their
   * parents have open, and then the parents' own ancestors. The ancestors of
   * the first parent keep to the left and those of the second to the right.
   */
  private ascend(main: Block, id: string, side: Side) {
    if (!this.open.up.has(id) || this.ascended.has(id)) return;
    this.ascended.add(id);
    const row = this.rows.get(id)!;
    for (const [index, family] of (
      this.graph.familiesAsChild.get(id) ?? []
    ).entries()) {
      const outward = side === "left" ? "left" : "right";
      const parentKeys = this.claimRow(family.parents, row - 1);
      if (this.showsChildren(family)) {
        this.addSiblings(main, family, id, row, side);
      }
      if (parentKeys.length === 0) continue;

      const shown = family.children.flatMap(
        (child) => this.cardAt(child.id, row) ?? [],
      );
      const parents = Block.row(
        parentKeys.map(({ key }) => key),
        row - 1,
        parentKeys[0]!.key,
      );
      const above = middle(shown.map((key) => main.x(key)));
      const center = middle(parentKeys.map(({ key }) => parents.x(key)));
      main.addNear(
        parents,
        above - center,
        index > 0 && side === "both" ? "right" : outward,
      );

      const own = parentKeys.filter(({ personId, key }) => personId === key);
      const sideOf = (position: number): "left" | "right" =>
        side === "both" && index === 0 && parentKeys.length > 1
          ? position === 0
            ? "left"
            : "right"
          : outward;
      own.forEach(({ personId }, position) => {
        this.addOtherFamilies(main, personId, row - 1, sideOf(position));
      });
      own.forEach(({ personId }, position) => {
        this.ascend(
          main,
          personId,
          side === "both" && parentKeys.length === 1 ? side : sideOf(position),
        );
      });
    }
  }

  /**
   * Older siblings to the left and younger ones to the right, or all on one
   * side: the left when the person's partner is on the right.
   */
  private addSiblings(
    main: Block,
    family: Family,
    id: string,
    row: number,
    side: Side,
  ) {
    const order = family.children.map((child) => child.id);
    const own = order.indexOf(id);
    const hasPartner =
      this.open.down.has(id) &&
      this.coupledWith(id).some((other) => this.cardAt(other, row) !== null);
    const claimed = this.claimRow(order, row).map(({ personId, key }) => {
      const left =
        side === "left" ||
        (side === "both" && (hasPartner || order.indexOf(personId) < own));
      return {
        left,
        block:
          key === personId
            ? this.descend(personId, row, left ? TO_LEFT : TO_RIGHT)
            : Block.row([key], row, key),
      };
    });
    // The nearest in age is placed first, so it ends up closest.
    for (const { block, left } of [...claimed].reverse()) {
      if (left) main.addBeside(block, "left");
    }
    for (const { block, left } of claimed) {
      if (!left) main.addBeside(block, "right");
    }
  }

  /** A parent's other partners, and the children they have with others. */
  private addOtherFamilies(
    main: Block,
    parent: string,
    row: number,
    side: "left" | "right",
  ) {
    if (!this.open.down.has(parent)) return;
    const claimed = this.claimRow(this.coupledWith(parent), row);
    const families = this.graph.familiesAsParent.get(parent) ?? [];
    const partners = new Set(claimed.map(({ personId }) => personId));
    for (const { personId, key } of claimed) {
      const shared = families.filter((family) =>
        family.parents.includes(personId),
      );
      const couple = Block.row([key], row, key);
      const children = this.childBlocks(shared, row + 1);
      if (children) {
        couple.add(children.block, couple.x(key) - middle(children.anchors));
      }
      main.addBeside(couple, side);
    }
    const alone = this.childBlocks(
      families.filter(
        (family) => !family.parents.some((other) => partners.has(other)),
      ),
      row + 1,
    );
    if (alone) main.addBeside(alone.block, side);
  }
}

/** A line's stretch along the gap between two rows, before it has a height. */
interface Run {
  from: number;
  to: number;
  draw: (y: number) => TreeLine;
}

/** Gives runs that overlap different lanes, and returns how many it took. */
function assignLanes(runs: readonly Run[]): { run: Run; lane: number }[] {
  const ends: number[] = [];
  return [...runs]
    .sort((a, b) => a.from - b.from || a.to - b.to)
    .map((run) => {
      const free = ends.findIndex((end) => end + PORT_GAP < run.from);
      const lane = free === -1 ? ends.length : free;
      ends[lane] = run.to;
      return { run, lane };
    });
}

/** Spreads `count` lines around the middle of a card. */
const port = (index: number, count: number) =>
  CARD_WIDTH / 2 + (index - (count - 1) / 2) * PORT_GAP;

export function layoutFamilyTree(
  graph: FamilyGraph,
  focus: string,
  open: OpenBranches,
): TreeLayout {
  const builder = new TreeBuilder(graph, open);
  const block = builder.place(focus);
  const { drawn } = builder;
  const leftmost = Math.min(...block.cards.values());
  const xOf = (key: string) => block.x(key) - leftmost;
  const cardRows = [...drawn.values()].map(({ row }) => row);
  const topRow = cardRows.reduce((top, row) => Math.min(top, row), 0);
  const lastRow = cardRows.reduce((last, row) => Math.max(last, row), 0);

  const byRow = new Map<number, string[]>();
  for (const [key, { row }] of drawn) {
    const keys = byRow.get(row) ?? [];
    keys.push(key);
    byRow.set(row, keys);
  }
  const neighbours = new Map<string, string>();
  for (const keys of byRow.values()) {
    keys.sort((a, b) => xOf(a) - xOf(b));
    keys.forEach((key, index) => {
      const next = keys[index + 1];
      if (next !== undefined) neighbours.set(key, next);
    });
  }
  const adjacent = (a: string, b: string) =>
    neighbours.get(a) === b || neighbours.get(b) === a;

  /** Families with a parent in `row` and a child below, and their cards. */
  const familiesIn = (row: number) => {
    const here = new Set<Family>();
    for (const key of byRow.get(row) ?? []) {
      const { personId } = drawn.get(key)!;
      for (const family of graph.familiesAsParent.get(personId) ?? []) {
        here.add(family);
      }
    }
    // Siblings without parents share a line in the gap above their row.
    for (const key of byRow.get(row + 1) ?? []) {
      const { personId } = drawn.get(key)!;
      for (const family of graph.familiesAsChild.get(personId) ?? []) {
        if (family.parents.length === 0) here.add(family);
      }
    }
    return [...here].flatMap((family) => {
      const parents = family.parents.flatMap(
        (id) => builder.cardAt(id, row) ?? [],
      );
      const children = family.children.flatMap(({ id, kind }) => {
        const key = builder.cardAt(id, row + 1);
        return key === null ? [] : [{ key, kind }];
      });
      const enough =
        family.parents.length === 0
          ? children.length > 1
          : parents.length > 0 && children.length > 0;
      return enough ? [{ family, parents, children }] : [];
    });
  };

  // How many lines reach each card, so each gets its own place on the edge.
  const portsBelow = new Map<string, string[]>();
  const portsAbove = new Map<string, string[]>();
  const register = (
    ports: Map<string, string[]>,
    key: string,
    line: string,
  ) => {
    const lines = ports.get(key) ?? [];
    lines.push(line);
    ports.set(key, lines);
  };
  const portX = (ports: Map<string, string[]>, key: string, line: string) => {
    const lines = ports.get(key)!;
    return xOf(key) + port(lines.indexOf(line), lines.length);
  };

  /** Partners with a card in the same row, each pair once. */
  const couplesIn = (row: number) => {
    const couples: { a: string; b: string; ended: boolean }[] = [];
    for (const key of byRow.get(row) ?? []) {
      const { personId } = drawn.get(key)!;
      for (const { partnerId, ended } of graph.partnersOf.get(personId) ?? []) {
        const other = builder.cardAt(partnerId, row);
        if (other === null || other === key || xOf(other) < xOf(key)) continue;
        // Two repeats together say nothing their own cards don't.
        if (key !== personId && other !== partnerId) continue;
        couples.push({ a: key, b: other, ended });
      }
    }
    return couples;
  };

  const rowsOfLines = new Map<
    number,
    {
      families: ReturnType<typeof familiesIn>;
      couples: ReturnType<typeof couplesIn>;
    }
  >();
  for (let row = topRow - 1; row <= lastRow; row += 1) {
    const families = familiesIn(row);
    const couples = couplesIn(row);
    rowsOfLines.set(row, { families, couples });
    const beside = (keys: readonly string[]) =>
      keys.length === 2 &&
      couples.some(
        ({ a, b }) => keys.includes(a) && keys.includes(b) && adjacent(a, b),
      );
    for (const { family, parents, children } of families) {
      const line = `${family.id} ${row}`;
      if (!beside(parents)) {
        for (const key of parents) register(portsBelow, key, line);
      }
      for (const { key } of children) register(portsAbove, key, line);
    }
    for (const { a, b } of couples) {
      if (adjacent(a, b)) continue;
      register(portsBelow, a, `${a} ${b}`);
      register(portsBelow, b, `${a} ${b}`);
    }
  }

  const lines: TreeLine[] = [];
  const tops = new Map<number, number>();
  let top = 0;
  for (let row = topRow - 1; row <= lastRow; row += 1) {
    const { families, couples } = rowsOfLines.get(row)!;
    // The row above the first holds no cards, only sibling lines.
    const cardsTop = top;
    const bottom = row < topRow ? top : top + CARD_HEIGHT;
    tops.set(row, cardsTop);
    const runs: Run[] = [];
    // Where lines go up or down in this gap, by the line they belong to. A
    // line from above that would run into another family's line from below
    // starts a little to the side.
    const taken: { x: number; line: string }[] = families.flatMap(
      ({ family, children }) => {
        const line = `${family.id} ${row}`;
        return children.map(({ key }) => ({
          x: portX(portsAbove, key, line),
          line,
        }));
      },
    );
    const clearOf = (wanted: number, line: string) => {
      const isFree = (x: number) =>
        taken.every(
          (other) => other.line === line || Math.abs(other.x - x) > 4,
        );
      const x =
        [0, 8, -8, 12, -12]
          .map((shift) => wanted + shift)
          .find((candidate) => isFree(candidate)) ?? wanted;
      taken.push({ x, line });
      return x;
    };

    for (const { a, b, ended } of couples) {
      const style = ended ? "dashed" : "solid";
      const personIds = [drawn.get(a)!.personId, drawn.get(b)!.personId];
      const key = `partners ${a} ${b}`;
      if (adjacent(a, b)) {
        const y = cardsTop + CARD_HEIGHT / 2;
        lines.push({
          key,
          kind: "partner",
          personIds,
          paths: [
            {
              points: [
                [xOf(a) + CARD_WIDTH, y],
                [xOf(b), y],
              ],
              style,
            },
          ],
        });
        continue;
      }
      const from = clearOf(portX(portsBelow, a, `${a} ${b}`), `${a} ${b}`);
      const to = clearOf(portX(portsBelow, b, `${a} ${b}`), `${a} ${b}`);
      runs.push({
        from,
        to,
        draw: (y) => ({
          key,
          kind: "partner",
          personIds,
          paths: [
            {
              points: [
                [from, bottom],
                [from, y],
                [to, y],
                [to, bottom],
              ],
              style,
            },
          ],
        }),
      });
    }

    for (const { family, parents, children } of families) {
      const line = `${family.id} ${row}`;
      const isCouple = parents.some(
        (key) => !portsBelow.get(key)?.includes(line),
      );
      // A couple side by side drops one line from the middle of theirs.
      const starts: [number, number][] = isCouple
        ? [
            [
              clearOf(
                middle(parents.map((key) => xOf(key))) + CARD_WIDTH / 2,
                line,
              ),
              cardsTop + CARD_HEIGHT / 2,
            ],
          ]
        : parents.map((key) => [
            clearOf(portX(portsBelow, key, line), line),
            bottom,
          ]);
      const ends = children.map(({ key, kind }) => ({
        x: portX(portsAbove, key, line),
        kind,
      }));
      const xs = [...starts.map(([x]) => x), ...ends.map(({ x }) => x)];
      const [from, to] = [Math.min(...xs), Math.max(...xs)];
      const siblings = family.parents.length === 0;
      const style: LineStyle = siblings
        ? "dotted"
        : ends.every(({ kind }) => kind !== "birth")
          ? "dashed"
          : "solid";
      runs.push({
        from,
        to,
        draw: (y) => ({
          key: `family ${line}`,
          kind: siblings ? "siblings" : "family",
          personIds: [
            ...parents.map((key) => drawn.get(key)!.personId),
            ...children.map(({ key }) => drawn.get(key)!.personId),
          ],
          paths: [
            ...starts.map(([x, start]) => ({
              points: [
                [x, start],
                [x, y],
              ] as [number, number][],
              style,
            })),
            ...(from === to
              ? []
              : [
                  {
                    points: [
                      [from, y],
                      [to, y],
                    ] as [number, number][],
                    style,
                  },
                ]),
            ...ends.map(({ x, kind }) => ({
              points: [
                [x, y],
                [x, Number.POSITIVE_INFINITY],
              ] as [number, number][],
              style: siblings
                ? ("dotted" as const)
                : kind === "birth"
                  ? ("solid" as const)
                  : ("dashed" as const),
            })),
          ],
        }),
      });
    }

    const lanes = assignLanes(runs);
    const laneCount = lanes.reduce(
      (most, { lane }) => Math.max(most, lane + 1),
      0,
    );
    const base = row < topRow ? 0 : ROW_GAP;
    const next =
      bottom +
      (runs.length === 0
        ? base
        : Math.max(base, 32) + (laneCount - 1) * LANE_HEIGHT);
    for (const { run, lane } of lanes) {
      const line = run.draw(
        bottom + (row < topRow ? 8 : 30) + lane * LANE_HEIGHT,
      );
      for (const path of line.paths) {
        // A child's line ends at the next row, whose place is known now.
        path.points = path.points.map(([x, y]) => [
          x,
          y === Infinity ? next : y,
        ]);
      }
      lines.push(line);
    }
    top = next;
  }

  const cards = [...drawn].map(([key, { personId, row }]): TreeCard => {
    const repeat = key !== personId;
    const missing = (ids: Iterable<string>, inRow: number) =>
      repeat
        ? 0
        : [...new Set(ids)].filter((id) => builder.cardAt(id, inRow) === null)
            .length;
    return {
      key,
      personId,
      repeat,
      row,
      x: xOf(key),
      y: tops.get(row)!,
      hiddenAbove:
        missing(
          (graph.parentsOf.get(personId) ?? []).map((link) => link.parentId),
          row - 1,
        ) + missing(graph.siblingsOf.get(personId) ?? [], row),
      hiddenBelow:
        missing(
          (graph.partnersOf.get(personId) ?? []).map((link) => link.partnerId),
          row,
        ) + missing(childrenOf(graph, personId), row + 1),
    };
  });
  return {
    cards,
    lines,
    width: cards.reduce((most, { x }) => Math.max(most, x + CARD_WIDTH), 0),
    height: tops.get(lastRow)! + CARD_HEIGHT,
  };
}

/** How many generations are open on each side at first. */
const FIRST_GENERATIONS = 2;

/**
 * The branches open at first around a person: their parents with their
 * siblings, their grandparents, their partners and children, and their
 * grandchildren.
 */
export function initialBranches(
  graph: FamilyGraph,
  focus: string,
): OpenBranches {
  const parents = (id: string) =>
    (graph.parentsOf.get(id) ?? []).map((link) => link.parentId);
  const within = (next: (id: string) => readonly string[]) => {
    const found = new Set([focus]);
    let generation = [focus];
    for (let depth = 1; depth < FIRST_GENERATIONS; depth += 1) {
      generation = generation.flatMap(next);
      for (const id of generation) found.add(id);
    }
    return found;
  };
  const down = within((id) => childrenOf(graph, id));
  for (const parent of parents(focus)) down.add(parent);
  return { up: within(parents), down };
}

export function openBranch(
  open: OpenBranches,
  id: string,
  direction: "up" | "down",
): OpenBranches {
  return { ...open, [direction]: new Set([...open[direction], id]) };
}

/**
 * Opens the branches where people who were already in the tree have relatives
 * they didn't have before, so that someone just added is drawn.
 */
export function openNewRelatives(
  before: FamilyGraph,
  after: FamilyGraph,
  open: OpenBranches,
): OpenBranches {
  const above = (graph: FamilyGraph, id: string) => [
    ...(graph.parentsOf.get(id) ?? []).map((link) => link.parentId),
    ...(graph.siblingsOf.get(id) ?? []),
  ];
  const below = (graph: FamilyGraph, id: string) => [
    ...(graph.partnersOf.get(id) ?? []).map((link) => link.partnerId),
    ...childrenOf(graph, id),
  ];
  const withNew = (relatives: typeof above) =>
    [...after.people.keys()].filter((id) => {
      if (!before.people.has(id)) return false;
      const known = new Set(relatives(before, id));
      return relatives(after, id).some((relative) => !known.has(relative));
    });
  return {
    up: new Set([...open.up, ...withNew(above)]),
    down: new Set([...open.down, ...withNew(below)]),
  };
}

/**
 * Closes a branch. Children stay while the other parent's card has them
 * open, so closing one parent closes the couple.
 */
export function closeBranch(
  graph: FamilyGraph,
  open: OpenBranches,
  id: string,
  direction: "up" | "down",
): OpenBranches {
  const closed = new Set(open[direction]);
  closed.delete(id);
  if (direction === "down") {
    for (const family of graph.familiesAsParent.get(id) ?? []) {
      for (const parent of family.parents) closed.delete(parent);
    }
    for (const { partnerId } of graph.partnersOf.get(id) ?? []) {
      closed.delete(partnerId);
    }
  }
  return { ...open, [direction]: closed };
}
