import {
  CHART_CARD,
  drawnEnds,
  STEP_GAP,
  type Places,
  type RelationshipChart,
  type TreeDirection,
} from "@/lib/relationship-chart";
import { CARD_GAP } from "@/lib/quests/flow";

/*
 * How a tree's lines run between its cards. A line joins the two sides that
 * face each other. When a card is in the way, or another line of the same two
 * records already runs there, it goes round. All of it follows from where the
 * cards are, so nothing about a line is stored.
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

const ARROW = 7;
/** How far a line bends out to pass beside a card. */
const BEND = 56;
/** Space a line keeps from the cards it passes. */
const CLEARANCE = 6;
const CORNER = 12;

/*
 * The rules are written for a tree that reads down. `along` is how far down a
 * point is, and `cross` how far to the right. A tree that reads across uses
 * the same rules with the two exchanged.
 */
interface Point {
  along: number;
  cross: number;
}
type Edge = "start" | "end" | "low" | "high";

const SIDES: Record<TreeDirection, Record<Edge, Side>> = {
  down: { start: "top", end: "bottom", low: "left", high: "right" },
  across: { start: "left", end: "right", low: "top", high: "bottom" },
};

/** Points outward from a card at each of its edges. */
const OUT: Record<Edge, Point> = {
  start: { along: -1, cross: 0 },
  end: { along: 1, cross: 0 },
  low: { along: 0, cross: -1 },
  high: { along: 0, cross: 1 },
};

const moved = (point: Point, by: Point, distance: number): Point => ({
  along: point.along + by.along * distance,
  cross: point.cross + by.cross * distance,
});

type Curve = [Point, Point, Point, Point];

function pointOn([a, b, c, d]: Curve, t: number): Point {
  const s = 1 - t;
  const mix = (key: keyof Point) =>
    s * s * s * a[key] +
    3 * s * s * t * b[key] +
    3 * s * t * t * c[key] +
    t * t * t * d[key];
  return { along: mix("along"), cross: mix("cross") };
}

/** The lines of a tree whose cards are at `places`, by relationship id. */
export function treeLines(
  chart: RelationshipChart,
  places: Places,
  direction: TreeDirection,
): Map<string, TreeLine> {
  const down = direction === "down";
  const long = down ? CHART_CARD.height : CHART_CARD.width;
  const wide = down ? CHART_CARD.width : CHART_CARD.height;
  const step = long + STEP_GAP;

  /** A card's corner nearest to the start of both axes. */
  const cornerOf = (id: string): Point => {
    const { x, y } = places.get(id)!;
    return down ? { along: y, cross: x } : { along: x, cross: y };
  };

  // The cards of the tree by step, each step in order across.
  const lined = new Set(
    chart.lines.flatMap((rel) => [rel.sourceEntityId, rel.targetEntityId]),
  );
  const steps = new Map<number, number[]>();
  for (const id of lined) {
    const { along, cross } = cornerOf(id);
    const index = Math.round(along / step);
    steps.set(index, [...(steps.get(index) ?? []), cross]);
  }
  for (const crosses of steps.values()) crosses.sort((a, b) => a - b);

  /** Whether a card of the step covers this place across it. */
  const covered = (index: number, cross: number): boolean => {
    const crosses = steps.get(index) ?? [];
    let low = 0;
    let high = crosses.length;
    while (low < high) {
      const middle = (low + high) >> 1;
      if (crosses[middle]! <= cross + CLEARANCE) low = middle + 1;
      else high = middle;
    }
    const before = crosses[low - 1];
    return before !== undefined && cross < before + wide + CLEARANCE;
  };

  /** Whether a curve stays clear of every card between its two ends. */
  const isClear = (curve: Curve): boolean => {
    for (let i = 1; i < 24; i++) {
      const { along, cross } = pointOn(curve, i / 24);
      const index = Math.floor(along / step);
      const inStep = along - index * step;
      const ownEnd = i < 2 || i > 22;
      if (inStep <= long && !ownEnd && covered(index, cross)) return false;
    }
    return true;
  };

  const edgeOf = (corner: Point, edge: Edge): Point => ({
    along:
      corner.along + (edge === "start" ? 0 : edge === "end" ? long : long / 2),
    cross:
      corner.cross + (edge === "low" ? 0 : edge === "high" ? wide : wide / 2),
  });

  const write = ({ along, cross }: Point) =>
    down ? `${cross} ${along}` : `${along} ${cross}`;
  const curvePath = ([a, b, c, d]: Curve) =>
    `M ${write(a)} C ${write(b)}, ${write(c)}, ${write(d)}`;
  const arrowAt = (tip: Point, edge: Edge) => {
    const out = OUT[edge];
    const base = moved(tip, out, ARROW);
    const side: Point = { along: out.cross, cross: out.along };
    return `M ${write(moved(base, side, 4))} L ${write(tip)} L ${write(moved(base, side, -4))} Z`;
  };

  /** A straight run through the points, with round corners. */
  const cornered = (points: Point[]) => {
    const parts = [`M ${write(points[0]!)}`];
    for (let i = 1; i < points.length - 1; i++) {
      const [before, corner, after] = [
        points[i - 1]!,
        points[i]!,
        points[i + 1]!,
      ];
      const towards = (other: Point) => {
        const length =
          Math.abs(other.along - corner.along) +
          Math.abs(other.cross - corner.cross);
        const part = length === 0 ? 0 : Math.min(CORNER, length / 2) / length;
        return {
          along: corner.along + (other.along - corner.along) * part,
          cross: corner.cross + (other.cross - corner.cross) * part,
        };
      };
      parts.push(
        `L ${write(towards(before))} Q ${write(corner)}, ${write(towards(after))}`,
      );
    }
    parts.push(`L ${write(points.at(-1)!)}`);
    return parts.join(" ");
  };

  /** Runs between the steps and past the cards of the steps in between. */
  const roundPath = (from: Point, to: Point, count: number) => {
    const start = edgeOf(from, "end");
    const tip = edgeOf(to, "start");
    // Lines that go round share the space between steps, each at its own height.
    const share = 0.3 + 0.1 * (count % 5);
    const leave = start.along + STEP_GAP * share;
    const arrive = tip.along - STEP_GAP * share;
    const first = Math.ceil((Math.min(leave, arrive) - long) / step);
    const last = Math.floor(Math.max(leave, arrive) / step);
    const passed = Array.from(
      { length: Math.max(0, last - first + 1) },
      (_, i) => first + i,
    );
    const aim = (start.cross + tip.cross) / 2;
    const gaps = passed.flatMap((index) =>
      (steps.get(index) ?? []).flatMap((cross) => [
        cross - CARD_GAP / 2,
        cross + wide + CARD_GAP / 2,
      ]),
    );
    const lane = [aim, ...gaps]
      .filter((cross) => passed.every((index) => !covered(index, cross)))
      .sort((a, b) => Math.abs(a - aim) - Math.abs(b - aim))[0]!;
    return cornered([
      start,
      { along: leave, cross: start.cross },
      { along: leave, cross: lane },
      { along: arrive, cross: lane },
      { along: arrive, cross: tip.cross },
      moved(tip, OUT.start, ARROW - 1),
    ]);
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
      const from = cornerOf(ends.from);
      const to = cornerOf(ends.to);
      const pair = [ends.from, ends.to].sort().join(" ");

      const between = (a: Edge, b: Edge, bend: number): Curve => {
        const start = edgeOf(from, a);
        const end = moved(edgeOf(to, b), OUT[b], ARROW - 1);
        return [
          start,
          moved(start, OUT[a], bend),
          moved(end, OUT[b], bend),
          end,
        ];
      };
      // Both ends of a loop bend out to the same place beside the two cards.
      const loop = (edge: Edge): Curve => {
        const curve = between(edge, edge, 0);
        const key = OUT[edge].along === 0 ? "cross" : "along";
        const sign = OUT[edge][key];
        const far =
          sign *
            Math.max(
              ...[curve[0], curve[3]].map((point) => sign * point[key]),
            ) +
          sign * BEND;
        curve[1] = { ...curve[0], [key]: far };
        curve[2] = { ...curve[3], [key]: far };
        return curve;
      };

      const facing: [Edge, Edge] =
        to.along > from.along
          ? ["end", "start"]
          : to.along < from.along
            ? ["start", "end"]
            : to.cross > from.cross
              ? ["high", "low"]
              : ["low", "high"];
      const distance = Math.abs(
        to.along === from.along
          ? to.cross - from.cross - Math.sign(to.cross - from.cross) * wide
          : to.along - from.along - Math.sign(to.along - from.along) * long,
      );
      const loops: Edge[] =
        to.along === from.along ? ["end", "start"] : ["high", "low"];
      const candidates: { a: Edge; b: Edge; curve: Curve }[] = [
        {
          a: facing[0],
          b: facing[1],
          curve: between(...facing, distance / 2),
        },
        ...loops.map((edge) => ({ a: edge, b: edge, curve: loop(edge) })),
      ];
      const chosen = candidates.find(
        ({ a, b, curve }) =>
          !taken.has(`${pair} ${[a, b].sort().join(" ")}`) && isClear(curve),
      );
      const [a, b]: [Edge, Edge] = chosen
        ? [chosen.a, chosen.b]
        : ["end", "start"];
      taken.add(`${pair} ${[a, b].sort().join(" ")}`);
      return [
        rel.id,
        {
          from: SIDES[direction][a],
          to: SIDES[direction][b],
          path: chosen ? curvePath(chosen.curve) : roundPath(from, to, round++),
          arrow: arrowAt(edgeOf(to, b), b),
        },
      ];
    }),
  );
}
