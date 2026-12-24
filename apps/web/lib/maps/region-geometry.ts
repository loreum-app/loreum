import type { MapPoint } from "@loreum/types";

/*
 * Geometry of the areas drawn on a map. Points are stored as fractions of the
 * image's width and height, so every distance is measured in image pixels;
 * measuring the fractions would stretch one direction of a wide image.
 */

/** A map image's size in pixels. */
export interface ImageSize {
  width: number;
  height: number;
}

/** How near a pointer must come to a neighbor to join it, in image pixels. */
export interface SnapReach {
  corner: number;
  border: number;
}

/** A thousandth of the image's longer side, the unit of the tolerances. */
const unitOf = (size: ImageSize) => Math.max(size.width, size.height) / 1000;

/** How far from a border a point still counts as on it, in units. */
const ON_BORDER = 0.5;
/** How far along a border runsAlong looks, in units. */
const LOOK_AHEAD = 14;

export function pixelDistance(
  a: MapPoint,
  b: MapPoint,
  size: ImageSize,
): number {
  return Math.hypot((a.x - b.x) * size.width, (a.y - b.y) * size.height);
}

const next = (corners: readonly MapPoint[], index: number): MapPoint =>
  corners[(index + 1) % corners.length]!;

/**
 * The point of the line from `a` to `b` nearest to `point`. At either end it
 * is that end's exact coordinates, so regions that join there share them.
 */
export function nearestOnLine(
  point: MapPoint,
  a: MapPoint,
  b: MapPoint,
  size: ImageSize,
): MapPoint {
  const dx = (b.x - a.x) * size.width;
  const dy = (b.y - a.y) * size.height;
  const squared = dx * dx + dy * dy;
  const along =
    squared === 0
      ? 0
      : ((point.x - a.x) * size.width * dx +
          (point.y - a.y) * size.height * dy) /
        squared;
  if (along <= 0) return { x: a.x, y: a.y };
  if (along >= 1) return { x: b.x, y: b.y };
  return { x: a.x + along * (b.x - a.x), y: a.y + along * (b.y - a.y) };
}

/** The corner at `point`, or -1. */
export function cornerAt(
  corners: readonly MapPoint[],
  point: MapPoint,
  size: ImageSize,
): number {
  return nearestWithin(
    corners.map((corner) => pixelDistance(corner, point, size)),
    ON_BORDER * unitOf(size),
  );
}

/** The corner that starts the side `point` is on, or -1 when it is on none. */
export function sideAt(
  corners: readonly MapPoint[],
  point: MapPoint,
  size: ImageSize,
): number {
  return nearestWithin(
    corners.map((corner, index) =>
      pixelDistance(
        point,
        nearestOnLine(point, corner, next(corners, index), size),
        size,
      ),
    ),
    ON_BORDER * unitOf(size),
  );
}

function nearestWithin(distances: readonly number[], reach: number): number {
  let best = -1;
  let bestDistance = reach;
  distances.forEach((distance, index) => {
    if (distance < bestDistance) {
      best = index;
      bestDistance = distance;
    }
  });
  return best;
}

/** Whether the line that leaves `from` toward `to` runs along this border. */
export function runsAlong(
  corners: readonly MapPoint[],
  from: MapPoint,
  to: MapPoint,
  size: ImageSize,
): boolean {
  const length = pixelDistance(from, to, size);
  if (length === 0) return false;
  const part = Math.min(0.5, (LOOK_AHEAD * unitOf(size)) / length);
  const ahead = {
    x: from.x + part * (to.x - from.x),
    y: from.y + part * (to.y - from.y),
  };
  return sideAt(corners, ahead, size) >= 0;
}

/**
 * Joins a point to the nearest corner of `shapes` within reach, or else to the
 * nearest point of a border. Returns null when neither is near enough.
 */
export function snapPoint(
  point: MapPoint,
  shapes: readonly (readonly MapPoint[])[],
  reach: SnapReach,
  size: ImageSize,
): MapPoint | null {
  const nearest = (candidates: MapPoint[], within: number) => {
    const index = nearestWithin(
      candidates.map((candidate) => pixelDistance(point, candidate, size)),
      within,
    );
    return index < 0 ? null : { ...candidates[index]! };
  };
  return (
    nearest(shapes.flat(), reach.corner) ??
    nearest(
      shapes.flatMap((corners) =>
        corners.map((corner, index) =>
          nearestOnLine(point, corner, next(corners, index), size),
        ),
      ),
      reach.border,
    )
  );
}

/**
 * The corners between two points on one shape's border, from `a` to `b`, the
 * way round with fewer corners, or the shorter way when both have as many.
 * Empty when no shape has both points on its border.
 */
export function cornersBetween(
  a: MapPoint,
  b: MapPoint,
  shapes: readonly (readonly MapPoint[])[],
  size: ImageSize,
): MapPoint[] {
  for (const corners of shapes) {
    const from = placeOnBorder(corners, a, size);
    const to = placeOnBorder(corners, b, size);
    if (from === null || to === null) continue;
    const ways = [
      cornersFrom(corners, from, to),
      cornersFrom(corners, to, from).reverse(),
    ].sort(
      (one, other) =>
        one.length - other.length ||
        lengthOf([a, ...one, b], size) - lengthOf([a, ...other, b], size),
    );
    return ways[0]!;
  }
  return [];
}

/** Where a point is on a border: 2.25 is a quarter of the way from corner 2 to 3. */
function placeOnBorder(
  corners: readonly MapPoint[],
  point: MapPoint,
  size: ImageSize,
): number | null {
  const corner = cornerAt(corners, point, size);
  if (corner >= 0) return corner;
  const side = sideAt(corners, point, size);
  if (side < 0) return null;
  const start = corners[side]!;
  const length = pixelDistance(start, next(corners, side), size);
  return side + pixelDistance(start, point, size) / length;
}

/** Copies of the corners strictly between two places, going forward. */
function cornersFrom(
  corners: readonly MapPoint[],
  from: number,
  to: number,
): MapPoint[] {
  const end = to <= from ? to + corners.length : to;
  const passed: MapPoint[] = [];
  for (let index = Math.floor(from) + 1; index < end; index++) {
    passed.push({ ...corners[index % corners.length]! });
  }
  return passed;
}

function lengthOf(line: readonly MapPoint[], size: ImageSize): number {
  return line.reduce(
    (length, point, index) =>
      index === 0 ? 0 : length + pixelDistance(line[index - 1]!, point, size),
    0,
  );
}

/** A shape's area in image pixels, whichever way round its corners go. */
export function areaOf(corners: readonly MapPoint[], size: ImageSize): number {
  return Math.abs(signedArea(corners)) * size.width * size.height;
}

function signedArea(corners: readonly MapPoint[]): number {
  return (
    corners.reduce((sum, corner, index) => {
      const following = next(corners, index);
      return sum + corner.x * following.y - following.x * corner.y;
    }, 0) / 2
  );
}

/**
 * Where a region's name is written: the middle of its area, or for a shape
 * that bends around its middle, the middle of its widest part at that height.
 */
export function namePoint(corners: readonly MapPoint[]): MapPoint {
  const area = signedArea(corners);
  const middle = corners.reduce(
    (sum, corner, index) => {
      const following = next(corners, index);
      const cross = corner.x * following.y - following.x * corner.y;
      return {
        x: sum.x + (corner.x + following.x) * cross,
        y: sum.y + (corner.y + following.y) * cross,
      };
    },
    { x: 0, y: 0 },
  );
  const center =
    Math.abs(area) < 1e-12
      ? {
          x: corners.reduce((sum, { x }) => sum + x, 0) / corners.length,
          y: corners.reduce((sum, { y }) => sum + y, 0) / corners.length,
        }
      : { x: middle.x / (6 * area), y: middle.y / (6 * area) };

  const crossings = corners
    .flatMap((corner, index) => {
      const following = next(corners, index);
      if (corner.y > center.y === following.y > center.y) return [];
      const part = (center.y - corner.y) / (following.y - corner.y);
      return [corner.x + part * (following.x - corner.x)];
    })
    .sort((a, b) => a - b);
  let widest: [number, number] | null = null;
  for (let index = 0; index + 1 < crossings.length; index += 2) {
    const [left, right] = [crossings[index]!, crossings[index + 1]!];
    if (left <= center.x && center.x <= right) return center;
    if (!widest || right - left > widest[1] - widest[0]) widest = [left, right];
  }
  return widest ? { x: (widest[0] + widest[1]) / 2, y: center.y } : center;
}
