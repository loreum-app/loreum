import type { QuestPoint } from "@loreum/types";

/*
 * The line of a path on the flowchart, from the right edge of one card to the
 * left edge of another, through the points the author gave it.
 */

/** A card's edges on the flowchart. */
export interface Box {
  left: number;
  top: number;
  right: number;
  bottom: number;
}

/** A curve from the first point to the last, pulled toward the two between. */
type Curve = readonly [QuestPoint, QuestPoint, QuestPoint, QuestPoint];

export interface BentLine {
  /** For the `d` attribute of an SVG path. */
  path: string;
  /** The curves between each two of the start, the points, and the end. */
  legs: Curve[][];
}

/** How far a line goes on from a card's edge before it turns back. */
const TURN = 20;

/** The room between a card and a line that goes round it. */
const CLEAR = 20;

const CORNER = 12;

/** Whether the target is behind the start, so the line has to go back. */
export const leadsBack = (source: QuestPoint, target: QuestPoint) =>
  target.x <= source.x;

/**
 * A point that leads a line which goes back round the cards between its ends,
 * and round its own two: above or below them, whichever is shorter.
 */
export function wayRound(
  source: QuestPoint,
  target: QuestPoint,
  cards: readonly Box[],
): QuestPoint {
  const inTheWay = cards.filter(
    (card) => card.right > target.x - TURN && card.left < source.x + TURN,
  );
  const heights = inTheWay
    .flatMap((card) => [card.bottom + CLEAR, card.top - CLEAR])
    .filter((y) =>
      inTheWay.every(
        (card) => y <= card.top - CLEAR || y >= card.bottom + CLEAR,
      ),
    );
  const detour = (y: number) => Math.abs(source.y - y) + Math.abs(target.y - y);
  const y = heights.reduce(
    (best, height) => (detour(height) < detour(best) ? height : best),
    heights[0] ?? Math.max(source.y, target.y) + CLEAR,
  );
  return { x: (source.x + target.x) / 2, y };
}

const between = (a: QuestPoint, b: QuestPoint, share: number): QuestPoint => ({
  x: a.x + (b.x - a.x) * share,
  y: a.y + (b.y - a.y) * share,
});

const distance = (a: QuestPoint, b: QuestPoint) =>
  Math.hypot(b.x - a.x, b.y - a.y);

const straight = (a: QuestPoint, b: QuestPoint): Curve => [
  a,
  between(a, b, 1 / 3),
  between(a, b, 2 / 3),
  b,
];

/** Straight lines from stop to stop, with round corners. */
function withCorners(stops: readonly QuestPoint[]): Curve[] {
  const curves: Curve[] = [];
  let from = stops[0]!;
  for (let i = 1; i < stops.length - 1; i++) {
    const corner = stops[i]!;
    const before = distance(stops[i - 1]!, corner);
    const after = distance(corner, stops[i + 1]!);
    const radius = Math.min(CORNER, before / 2, after / 2);
    const start = before
      ? between(corner, stops[i - 1]!, radius / before)
      : corner;
    const end = after ? between(corner, stops[i + 1]!, radius / after) : corner;
    curves.push(straight(from, start), [
      start,
      between(start, corner, 2 / 3),
      between(end, corner, 2 / 3),
      end,
    ]);
    from = end;
  }
  curves.push(straight(from, stops.at(-1)!));
  return curves;
}

/**
 * The line through the points in order. It leaves and arrives to the right.
 * Where it has to turn back at one of its cards, it goes up or down beside the
 * card first, so a point on the way round a card doesn't pull it across.
 */
export function bentLine(
  source: QuestPoint,
  target: QuestPoint,
  points: readonly QuestPoint[],
): BentLine {
  const stops = [source, ...points, target];
  const last = points.length;
  const first = stops[1]!;
  const turnsFirst =
    last > 0 && first.x < source.x + TURN && stops[2]!.x <= first.x;
  const turnsLast = last > 0 && stops[last]!.x > target.x - TURN;

  /** Which way the line goes where it passes a stop, as a step of length 1. */
  const heading = (index: number): QuestPoint => {
    if (index === 0 || index > last) return { x: 1, y: 0 };
    if ((index === 1 && turnsFirst) || (index === last && turnsLast)) {
      return { x: -1, y: 0 };
    }
    const [before, after] = [stops[index - 1]!, stops[index + 1]!];
    const length = distance(before, after);
    return length === 0
      ? { x: 1, y: 0 }
      : {
          x: (after.x - before.x) / length,
          y: (after.y - before.y) / length,
        };
  };

  const legs = stops.slice(1).map((to, index): Curve[] => {
    const from = stops[index]!;
    if (index === 0 && turnsFirst) {
      const x = source.x + TURN;
      return withCorners([from, { x, y: from.y }, { x, y: to.y }, to]);
    }
    if (index === last && turnsLast) {
      const x = target.x - TURN;
      return withCorners([from, { x, y: from.y }, { x, y: to.y }, to]);
    }
    const pull =
      last === 0 ? Math.abs(to.x - from.x) / 2 : distance(from, to) / 3;
    const [out, into] = [heading(index), heading(index + 1)];
    return [
      [
        from,
        { x: from.x + out.x * pull, y: from.y + out.y * pull },
        { x: to.x - into.x * pull, y: to.y - into.y * pull },
        to,
      ],
    ];
  });
  const place = ({ x, y }: QuestPoint) => `${x},${y}`;
  const path = legs
    .flat()
    .map(([, a, b, to]) => `C ${place(a)} ${place(b)} ${place(to)}`)
    .join(" ");
  return { path: `M ${place(source)} ${path}`, legs };
}

/** Steps in which a curve is measured. */
const STEPS = 24;

function along([a, b, c, d]: Curve, share: number): QuestPoint {
  const rest = 1 - share;
  const at = (axis: "x" | "y") =>
    rest ** 3 * a[axis] +
    3 * rest ** 2 * share * b[axis] +
    3 * rest * share ** 2 * c[axis] +
    share ** 3 * d[axis];
  return { x: at("x"), y: at("y") };
}

/**
 * The place on a line nearest to a point, and where in the list of points a
 * new one there belongs.
 */
export function nearestOnLine(
  line: BentLine,
  to: QuestPoint,
): { index: number; point: QuestPoint } {
  let nearest = { index: 0, point: to, away: Infinity };
  line.legs.forEach((curves, index) => {
    for (const curve of curves) {
      let from = curve[0];
      for (let step = 1; step <= STEPS; step++) {
        const next = along(curve, step / STEPS);
        const length = distance(from, next);
        const share = length
          ? ((to.x - from.x) * (next.x - from.x) +
              (to.y - from.y) * (next.y - from.y)) /
            length ** 2
          : 0;
        const point = between(from, next, Math.min(1, Math.max(0, share)));
        const away = distance(point, to);
        if (away < nearest.away) nearest = { index, point, away };
        from = next;
      }
    }
  });
  return { index: nearest.index, point: nearest.point };
}
