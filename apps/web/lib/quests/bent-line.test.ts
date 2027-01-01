import { describe, expect, it } from "vitest";
import {
  bentLine,
  nearestOnLine,
  wayRound,
  type BentLine,
  type Box,
} from "./bent-line";

/** A card 200 wide and 100 tall, whose lines start and end 40 below its top. */
const box = (left: number, top: number): Box => ({
  left,
  top,
  right: left + 200,
  bottom: top + 100,
});
const start = (card: Box) => ({ x: card.right, y: card.top + 40 });
const end = (card: Box) => ({ x: card.left, y: card.top + 40 });

/** Places along the line, a few pixels apart. */
function placesOn(line: BentLine) {
  return line.legs.flat().flatMap(([a, b, c, d]) =>
    Array.from({ length: 101 }, (_, i) => {
      const t = i / 100;
      const at = (axis: "x" | "y") =>
        (1 - t) ** 3 * a[axis] +
        3 * (1 - t) ** 2 * t * b[axis] +
        3 * (1 - t) * t ** 2 * c[axis] +
        t ** 3 * d[axis];
      return { x: at("x"), y: at("y") };
    }),
  );
}
const crosses = (line: BentLine, card: Box) =>
  placesOn(line).some(
    ({ x, y }) =>
      x > card.left + 1 &&
      x < card.right - 1 &&
      y > card.top + 1 &&
      y < card.bottom - 1,
  );
const back = (from: Box, to: Box, others: Box[] = []) => {
  const way = wayRound(start(from), end(to), [from, to, ...others]);
  return { way, line: bentLine(start(from), end(to), [way]) };
};

describe("a line back to an earlier card", () => {
  const step = box(0, 0);
  const talk = box(300, 0);

  it("goes round both cards when they are side by side", () => {
    const { way, line } = back(talk, step);
    // Above is 60 away from where the line starts, and below is 80.
    expect(way).toEqual({ x: 250, y: -20 });
    expect(crosses(line, step)).toBe(false);
    expect(crosses(line, talk)).toBe(false);
  });

  it("goes below when that is shorter", () => {
    const tall = { ...talk, top: -200 };
    const from = { x: tall.right, y: 40 };
    const way = wayRound(from, end(step), [tall, step]);
    expect(way.y).toBe(120);
    const line = bentLine(from, end(step), [way]);
    expect(crosses(line, tall)).toBe(false);
    expect(crosses(line, step)).toBe(false);
  });

  it("goes between two cards that are one above the other", () => {
    const below = box(0, 140);
    const { way, line } = back(step, below);
    expect(way.y).toBe(120);
    expect(crosses(line, step)).toBe(false);
    expect(crosses(line, below)).toBe(false);
  });

  it("goes round a taller card between them", () => {
    const middle: Box = { left: 300, right: 500, top: -80, bottom: 90 };
    const far = box(600, 0);
    const { way, line } = back(far, step, [middle, box(300, 900)]);
    expect(way.y).toBe(120);
    for (const card of [step, middle, far]) {
      expect(crosses(line, card)).toBe(false);
    }
  });
});

describe("a line through points", () => {
  const source = { x: 0, y: 0 };
  const target = { x: 600, y: 0 };
  const points = [
    { x: 200, y: 150 },
    { x: 400, y: -150 },
  ];

  it("passes each point in order, and arrives to the right", () => {
    const { legs } = bentLine(source, target, points);
    expect(legs.map((leg) => [leg[0]![0], leg.at(-1)![3]])).toEqual([
      [source, points[0]],
      [points[0], points[1]],
      [points[1], target],
    ]);
    const [, , pull] = legs.at(-1)!.at(-1)!;
    expect(pull.y).toBe(target.y);
    expect(pull.x).toBeLessThan(target.x);
  });

  it("has no corner at a point", () => {
    const { legs } = bentLine(source, target, points);
    const slope = (a: { x: number; y: number }, b: { x: number; y: number }) =>
      Math.atan2(b.y - a.y, b.x - a.x);
    for (const index of [0, 1]) {
      const [, , before, at] = legs[index]!.at(-1)!;
      const [, after] = legs[index + 1]![0]!;
      expect(slope(before, at)).toBeCloseTo(slope(at, after));
    }
  });

  it("puts a new point between the two it is added between", () => {
    const line = bentLine(source, target, points);
    const indexes = [
      { x: 60, y: 30 },
      { x: 300, y: 5 },
      { x: 540, y: -30 },
    ].map((at) => nearestOnLine(line, at).index);
    expect(indexes).toEqual([0, 1, 2]);
  });

  it("stays where it was when a point is added to its way round the cards", () => {
    const [talk, step] = [box(300, 0), box(0, 0)];
    const { line } = back(talk, step);
    const { point } = nearestOnLine(line, { x: 180, y: -26 });
    expect(point.x).toBeCloseTo(180);
    expect(point.y).toBeCloseTo(-20);

    const bent = bentLine(start(talk), end(step), [point]);
    for (const place of placesOn(bent)) {
      const { point: old } = nearestOnLine(line, place);
      expect(Math.hypot(place.x - old.x, place.y - old.y)).toBeLessThan(0.5);
    }
  });
});
