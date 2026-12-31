import type { TreeDirection } from "@loreum/types";
import { CardGrid, type Box } from "@/lib/card-grid";
import {
  CHART_CARD,
  drawnEnds,
  STEP_GAP,
  type Places,
  type RelationshipChart,
} from "@/lib/relationship-chart";
import { CARD_GAP } from "@/lib/quests/flow";

/*
 * How a tree's lines run between its cards, wherever an author has put them.
 * A line joins the two sides that face each other. When a card is in the way,
 * or another line of the same two records already runs there, it goes round.
 * All of it follows from where the cards are, so nothing about a line is
 * stored.
 */

export type Side = "top" | "right" | "bottom" | "left";

export interface TreeLine {
  /** The sides of the two cards that the line joins. */
  from: Side;
  to: Side;
  /** SVG paths of the line and its arrowhead. */
  path: string;
  arrow: string;
}

interface Point {
  x: number;
  y: number;
}

const ARROW = 7;
/** How far a line bends out to pass beside a card. */
const BEND = 56;
/** Space a line keeps from the cards it passes. */
const CLEARANCE = 6;
const CORNER = 12;
/** The least space between two cards for a line to run through it. */
const NARROWEST = 28;
/** How far to the side a line looks for a way round. */
const REACH = 2400;

/** Points outward from a card at each of its sides. */
const OUT: Record<Side, Point> = {
  top: { x: 0, y: -1 },
  bottom: { x: 0, y: 1 },
  left: { x: -1, y: 0 },
  right: { x: 1, y: 0 },
};

type Curve = [Point, Point, Point, Point];
type Sides = [Side, Side];

const moved = (point: Point, side: Side, distance: number): Point => ({
  x: point.x + OUT[side].x * distance,
  y: point.y + OUT[side].y * distance,
});

const middleOf = (box: Box, side: Side): Point => ({
  x:
    side === "left" || side === "right"
      ? box[side]
      : (box.left + box.right) / 2,
  y:
    side === "top" || side === "bottom"
      ? box[side]
      : (box.top + box.bottom) / 2,
});

function pointOn([a, b, c, d]: Curve, t: number): Point {
  const s = 1 - t;
  const mix = (key: keyof Point) =>
    s * s * s * a[key] +
    3 * s * s * t * b[key] +
    3 * s * t * t * c[key] +
    t * t * t * d[key];
  return { x: mix("x"), y: mix("y") };
}

const write = ({ x, y }: Point) => `${x} ${y}`;

const curvePath = ([a, b, c, d]: Curve) =>
  `M ${write(a)} C ${write(b)}, ${write(c)}, ${write(d)}`;

function arrowAt(tip: Point, side: Side): string {
  const base = moved(tip, side, ARROW);
  const { x, y } = OUT[side];
  const corner = (by: number) => ({ x: base.x + y * by, y: base.y + x * by });
  return `M ${write(corner(4))} L ${write(tip)} L ${write(corner(-4))} Z`;
}

/** A straight run through the points, with round corners. */
function cornered(all: Point[]): string {
  const points = all.filter(
    (point, i) => i === 0 || lengthOf(all[i - 1]!, point) > 0,
  );
  const parts = [`M ${write(points[0]!)}`];
  for (let i = 1; i < points.length - 1; i++) {
    const corner = points[i]!;
    const towards = (other: Point) => {
      const length = lengthOf(corner, other);
      const part = Math.min(CORNER, length / 2) / length;
      return {
        x: corner.x + (other.x - corner.x) * part,
        y: corner.y + (other.y - corner.y) * part,
      };
    };
    parts.push(
      `L ${write(towards(points[i - 1]!))} Q ${write(corner)}, ${write(towards(points[i + 1]!))}`,
    );
  }
  parts.push(`L ${write(points.at(-1)!)}`);
  return parts.join(" ");
}

/** The length of a run along one axis. */
const lengthOf = (a: Point, b: Point) =>
  Math.abs(a.x - b.x) + Math.abs(a.y - b.y);

/**
 * The sides of two cards that face each other, best first. Cards that are
 * apart both ways can face each other in two ways; then the direction the
 * tree reads decides, unless that leaves no space for the line.
 */
function facingSides(from: Box, to: Box, direction: TreeDirection): Sides[] {
  const below = to.top + to.bottom >= from.top + from.bottom;
  const after = to.left + to.right >= from.left + from.right;
  const vertical = {
    sides: (below ? ["bottom", "top"] : ["top", "bottom"]) as Sides,
    gap: below ? to.top - from.bottom : from.top - to.bottom,
  };
  const horizontal = {
    sides: (after ? ["right", "left"] : ["left", "right"]) as Sides,
    gap: after ? to.left - from.right : from.left - to.right,
  };
  const [main, other] =
    direction === "across" ? [horizontal, vertical] : [vertical, horizontal];
  const roomy = [main, other].filter(({ gap }) => gap >= NARROWEST);
  if (roomy.length > 0) return roomy.map(({ sides }) => sides);
  return [(other.gap > main.gap ? other : main).sides];
}

/** The lines of a tree whose cards are at `places`, by relationship id. */
export function treeLines(
  chart: RelationshipChart,
  places: Places,
  direction: TreeDirection,
): Map<string, TreeLine> {
  const grid = new CardGrid(CHART_CARD);
  for (const [id, at] of places) grid.add(id, at);

  /** How many cards an area touches, with some space around it. */
  const covered = (a: Point, b: Point, except: readonly string[] = []) =>
    grid
      .within({
        left: Math.min(a.x, b.x) - CLEARANCE,
        top: Math.min(a.y, b.y) - CLEARANCE,
        right: Math.max(a.x, b.x) + CLEARANCE,
        bottom: Math.max(a.y, b.y) + CLEARANCE,
      })
      .filter(({ id }) => !except.includes(id)).length;

  /** Whether a curve stays clear of every card but its own two. */
  const isClear = (curve: Curve, own: readonly string[]): boolean => {
    const length = Math.hypot(curve[3].x - curve[0].x, curve[3].y - curve[0].y);
    const steps = Math.min(120, Math.max(24, Math.ceil(length / 20)));
    for (let i = 1; i < steps; i++) {
      const point = pointOn(curve, i / steps);
      if (covered(point, point, own) > 0) return false;
    }
    return true;
  };

  /**
   * Straight runs that leave a card, pass the cards in between on a clear
   * lane, and arrive at the other card. `beside` keeps off the direct way,
   * where another line of the same two cards runs.
   */
  const roundPath = (
    from: { id: string; box: Box },
    to: { id: string; box: Box },
    [a, b]: Sides,
    count: number,
    beside: boolean,
  ): { path: string; crossed: number } => {
    const start = middleOf(from.box, a);
    const tip = middleOf(to.box, b);
    // `along` runs from one card to the other, and `cross` to the side.
    const [along, cross]: (keyof Point)[] =
      OUT[a].y === 0 ? ["x", "y"] : ["y", "x"];
    const sign = OUT[a][along!];
    const at = (alongValue: number, crossValue: number): Point =>
      along === "x"
        ? { x: alongValue, y: crossValue }
        : { x: crossValue, y: alongValue };
    const room = Math.max(0, sign * (tip[along!] - start[along!]));
    // Lines that go round share the space before a card, each at its own depth.
    const depth = Math.min(room, STEP_GAP) * (0.2 + 0.07 * (count % 5));
    const depths = [
      depth,
      ...[10, 18, CARD_GAP / 2, STEP_GAP / 2, room / 2, STEP_GAP * 2],
    ];

    let best: { points: Point[]; crossed: number } | null = null;
    for (const out of depths) {
      for (const back of depths) {
        const leave = start[along!] + sign * out;
        const arrive = tip[along!] - sign * back;
        const aim = (start[cross!] + tip[cross!]) / 2;
        const low = Math.min(start[cross!], tip[cross!]) - REACH;
        const high = Math.max(start[cross!], tip[cross!]) + REACH;
        const [p, q] = [at(leave, low), at(arrive, high)];
        const passed = grid.within({
          left: Math.min(p.x, q.x) - CLEARANCE,
          top: Math.min(p.y, q.y) - CLEARANCE,
          right: Math.max(p.x, q.x) + CLEARANCE,
          bottom: Math.max(p.y, q.y) + CLEARANCE,
        });
        const [near, far]: (keyof Box)[] =
          cross === "x" ? ["left", "right"] : ["top", "bottom"];
        const ends = [from.box, to.box];
        const lanes = [
          ...(beside ? [] : [aim, start[cross!], tip[cross!]]),
          ...[...passed.map(({ box }) => box), ...ends].flatMap((box) =>
            [CARD_GAP / 2, CLEARANCE + 2].flatMap((gap) => [
              box[near!] - gap,
              box[far!] + gap,
            ]),
          ),
        ].sort((m, n) => Math.abs(m - aim) - Math.abs(n - aim));
        const outside = Math.max(
          ...ends.map((box) => Math.abs(box[far!] - aim)),
          ...ends.map((box) => Math.abs(box[near!] - aim)),
        );
        for (const lane of lanes) {
          if (beside && Math.abs(lane - aim) <= outside) continue;
          const points = [
            start,
            at(leave, start[cross!]),
            at(leave, lane),
            at(arrive, lane),
            at(arrive, tip[cross!]),
            moved(tip, b, ARROW - 1),
          ];
          const crossed =
            covered(points[0]!, points[1]!, [from.id]) +
            covered(points[1]!, points[2]!) +
            covered(points[2]!, points[3]!) +
            covered(points[3]!, points[4]!) +
            covered(points[4]!, points[5]!, [to.id]);
          if (!best || crossed < best.crossed) best = { points, crossed };
          if (crossed === 0) return { path: cornered(points), crossed };
        }
      }
    }
    return { path: cornered(best!.points), crossed: best!.crossed };
  };

  // What a card needs matters most, so those lines choose their way first.
  const needsFirst = [...chart.lines].sort(
    (a, b) => Number(b.meaning === "needs") - Number(a.meaning === "needs"),
  );
  const taken = new Set<string>();
  let round = 0;
  return new Map(
    needsFirst.map((rel): [string, TreeLine] => {
      const ends = drawnEnds(rel);
      const own = [ends.from, ends.to];
      const from = grid.boxAt(places.get(ends.from)!);
      const to = grid.boxAt(places.get(ends.to)!);
      const pair = [...own].sort().join(" ");
      const wayOf = ([a, b]: Sides) => `${pair} ${[a, b].sort().join(" ")}`;

      const facing = facingSides(from, to, direction);
      const direct = ([a, b]: Sides): Curve => {
        const start = middleOf(from, a);
        const tip = middleOf(to, b);
        const end = moved(tip, b, ARROW - 1);
        const bend =
          Math.abs(OUT[a].x === 0 ? tip.y - start.y : tip.x - start.x) / 2;
        return [start, moved(start, a, bend), moved(end, b, bend), end];
      };
      // Both ends of a loop bend out to the same place beside the two cards.
      const loop = (side: Side): Curve => {
        const start = middleOf(from, side);
        const end = moved(middleOf(to, side), side, ARROW - 1);
        const out = OUT[side];
        const reach = (point: Point) => point.x * out.x + point.y * out.y;
        const far = Math.max(reach(start), reach(end)) + BEND;
        return [
          start,
          moved(start, side, far - reach(start)),
          moved(end, side, far - reach(end)),
          end,
        ];
      };
      const loops: Side[] =
        OUT[facing[0]![0]].x === 0 ? ["right", "left"] : ["bottom", "top"];
      const candidates: { sides: Sides; curve: Curve }[] = [
        ...facing.map((sides) => ({ sides, curve: direct(sides) })),
        ...loops.map((side) => ({
          sides: [side, side] as Sides,
          curve: loop(side),
        })),
      ];
      const chosen = candidates.find(
        ({ sides, curve }) => !taken.has(wayOf(sides)) && isClear(curve, own),
      );
      let sides = facing[0]!;
      let path = "";
      if (chosen) {
        sides = chosen.sides;
        path = curvePath(chosen.curve);
      } else {
        // The first way round that passes no card, or else the fewest.
        const aside: Sides[] =
          loops[0] === "right"
            ? [
                ["right", "left"],
                ["left", "right"],
              ]
            : [
                ["bottom", "top"],
                ["top", "bottom"],
              ];
        let fewest = Infinity;
        for (const ways of [...facing, ...aside]) {
          const way = roundPath(
            { id: ends.from, box: from },
            { id: ends.to, box: to },
            ways,
            round,
            taken.has(wayOf(ways)),
          );
          if (way.crossed >= fewest) continue;
          fewest = way.crossed;
          sides = ways;
          path = way.path;
          if (fewest === 0) break;
        }
        round++;
      }
      taken.add(wayOf(sides));
      return [
        rel.id,
        {
          from: sides[0],
          to: sides[1],
          path,
          arrow: arrowAt(middleOf(to, sides[1]), sides[1]),
        },
      ];
    }),
  );
}
