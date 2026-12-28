import type {
  EntityNameBoundInput,
  MapPoint,
  MapRegion,
  MapRegionInput,
  MapRegionShape,
  RelationshipBound,
} from "@loreum/types";
import { MIN_REGION_POINTS } from "@loreum/types";
import { cornerAt, runsAlong, sideAt, type ImageSize } from "./region-geometry";

/*
 * A map region's borders over the story, and the changes a writer makes to
 * them. Every function returns new regions and leaves the ones it was given
 * unchanged. Corners nobody moved keep their exact coordinates, because
 * regions share a corner by having the same ones.
 */

/** When a shape starts, with its place on the map's time axis. */
export type ShapeStart = Pick<MapRegionShape, "start" | "at">;

/** A corner to move: one region's, in one of its shapes. */
export interface CornerTarget {
  regionId: string;
  shapeId: string;
  index: number;
}

/** What the writer pressed on a shape: a corner, or the side after it. */
export interface RegionHandle {
  kind: "corner" | "side";
  shapeId: string;
  index: number;
}

/** Marks regions and shapes that aren't saved yet. */
const NEW = "new-";
export const NEW_REGION_ID = `${NEW}region`;

/**
 * Where a shape starts: minus infinity from the start of the timeline, and
 * null for one the timeline can't place, which is never drawn.
 */
export function shapePosition({ start, at }: ShapeStart): number | null {
  return start === null ? Number.NEGATIVE_INFINITY : at;
}

/** The shape a region has at a time: the last to start by then. */
export function shapeAt(
  region: MapRegion,
  at: number,
): MapRegionShape | undefined {
  return region.shapes
    .filter((shape) => {
      const position = shapePosition(shape);
      return position !== null && position <= at;
    })
    .at(-1);
}

/** The shape that replaces this one, or undefined when it holds to the end. */
export function shapeAfter(
  region: MapRegion,
  shape: MapRegionShape,
): MapRegionShape | undefined {
  const start = shapePosition(shape);
  if (start === null) return undefined;
  return region.shapes.find((other) => {
    const position = shapePosition(other);
    return position !== null && position > start;
  });
}

/**
 * Names a start, so shapes of two regions start together only when they start
 * at the same event or on the same date. Two events on one day differ, since
 * the writer can move one of them.
 */
export function startKey({ start }: Pick<MapRegionShape, "start">): string {
  if (start === null) return "start";
  if (start.eventId !== null) return `event ${start.eventId}`;
  if (start.dateValue !== null) return `value ${start.dateValue}`;
  return `date ${start.date ?? ""}`;
}

function inOrder(shapes: readonly MapRegionShape[]): MapRegionShape[] {
  const order = (shape: MapRegionShape) =>
    shapePosition(shape) ?? Number.POSITIVE_INFINITY;
  return [...shapes].sort((a, b) =>
    order(a) === order(b) ? 0 : order(a) - order(b),
  );
}

function newShape(
  region: MapRegion,
  { start, at }: ShapeStart,
  points: readonly MapPoint[],
): MapRegionShape {
  let number = 1;
  while (region.shapes.some(({ id }) => id === `${NEW}${number}`)) number += 1;
  return {
    id: `${NEW}${number}`,
    points: [...points],
    start: start && { ...start, needsEvent: false },
    at,
  };
}

/** Gives a region other corners, or none, from a time on. */
export function addShape(
  region: MapRegion,
  start: ShapeStart,
  points: readonly MapPoint[],
): MapRegion {
  return {
    ...region,
    shapes: inOrder([...region.shapes, newShape(region, start, points)]),
  };
}

/**
 * The corners a change at `at` starts from: those the region has then, or the
 * last ones it had, or for a region not on the map yet, its first ones.
 */
export function cornersToStartFrom(region: MapRegion, at: number): MapPoint[] {
  const drawn = region.shapes.filter(({ points }) => points.length > 0);
  return (shapeAt({ ...region, shapes: drawn }, at) ?? drawn[0])?.points ?? [];
}

export function removeShape(region: MapRegion, shapeId: string): MapRegion {
  return {
    ...region,
    shapes: region.shapes.filter(({ id }) => id !== shapeId),
  };
}

export function restartShape(
  region: MapRegion,
  shapeId: string,
  { start, at }: ShapeStart,
): MapRegion {
  return {
    ...region,
    shapes: inOrder(
      region.shapes.map((shape) =>
        shape.id === shapeId ? { ...shape, start, at } : shape,
      ),
    ),
  };
}

/**
 * Whether a shape can be removed: it can't be placed, or another one starts
 * before it or at the same moment, and the region still has corners at some
 * time without it.
 */
export function canRemoveShape(
  region: MapRegion,
  shape: MapRegionShape,
): boolean {
  const start = shapePosition(shape);
  const replaces = region.shapes.some((other) => {
    const position = shapePosition(other);
    return (
      other.id !== shape.id &&
      position !== null &&
      start !== null &&
      position <= start
    );
  });
  return (
    (start === null || replaces) &&
    region.shapes.some(({ id, points }) => id !== shape.id && points.length > 0)
  );
}

/** Whether another shape of the region starts at the same moment. */
export function clashes(
  region: MapRegion,
  start: ShapeStart,
  exceptId?: string,
): boolean {
  const position = shapePosition(start);
  return (
    position !== null &&
    region.shapes.some(
      (shape) => shape.id !== exceptId && shapePosition(shape) === position,
    )
  );
}

/**
 * Other regions that share a corner of this shape and change their borders at
 * the same event or date, each with its shape that starts then.
 */
export function regionsChangingWith(
  regions: readonly MapRegion[],
  regionId: string,
  shape: MapRegionShape,
  size: ImageSize,
): { region: MapRegion; shape: MapRegionShape }[] {
  if (shapePosition(shape) === null) return [];
  return regions.flatMap((region) => {
    if (region.id === regionId) return [];
    const together = region.shapes.find(
      (other) =>
        startKey(other) === startKey(shape) &&
        canRemoveShape(region, other) &&
        other.points.some((point) => cornerAt(shape.points, point, size) >= 0),
    );
    return together ? [{ region, shape: together }] : [];
  });
}

/** Where to change a neighbor's corners, or null to leave them. */
type Match = { index: number; insert: boolean };
type FindMatch = (corners: readonly MapPoint[]) => Match | null;

/**
 * Finds the same border in other regions for as long as `shape` holds. A
 * neighbor whose shape there also holds before or after gets a copy of it
 * starting where this span starts or ends, so its other times keep their
 * corners.
 */
function linkNeighbors(
  regions: readonly MapRegion[],
  selected: MapRegion,
  shape: MapRegionShape,
  find: FindMatch,
): { regions: MapRegion[]; matches: (Match & CornerTarget)[] } {
  const from = shapePosition(shape)!;
  const following = shapeAfter(selected, shape);
  const to = following ? shapePosition(following)! : Number.POSITIVE_INFINITY;
  const matches: (Match & CornerTarget)[] = [];

  const changed = regions.map((region) => {
    if (region.id === selected.id) return region;
    const held = region.shapes.filter((other) => {
      const starts = shapePosition(other);
      const replaced = shapeAfter(region, other);
      return (
        starts !== null &&
        starts < to &&
        (!replaced || shapePosition(replaced)! > from) &&
        find(other.points) !== null
      );
    });
    if (held.length === 0) return region;

    let next = region;
    for (const edge of [shape, following]) {
      const position = edge && shapePosition(edge);
      if (!edge || position == null || position === Number.NEGATIVE_INFINITY) {
        continue;
      }
      if (clashes(next, edge)) continue;
      const holding = shapeAt(next, position);
      if (holding && find(holding.points)) {
        next = addShape(next, edge, holding.points);
      }
    }
    for (const other of next.shapes) {
      const starts = shapePosition(other);
      if (starts === null || starts < from || starts >= to) continue;
      const match = find(other.points);
      if (match) {
        matches.push({ ...match, regionId: region.id, shapeId: other.id });
      }
    }
    return next;
  });
  return { regions: changed, matches };
}

function withCorners(
  regions: readonly MapRegion[],
  { regionId, shapeId }: Pick<CornerTarget, "regionId" | "shapeId">,
  change: (corners: readonly MapPoint[]) => MapPoint[],
): MapRegion[] {
  return regions.map((region) =>
    region.id === regionId
      ? {
          ...region,
          shapes: region.shapes.map((shape) =>
            shape.id === shapeId
              ? { ...shape, points: change(shape.points) }
              : shape,
          ),
        }
      : region,
  );
}

function selectedShape(
  regions: readonly MapRegion[],
  regionId: string,
  shapeId: string,
) {
  const region = regions.find(({ id }) => id === regionId);
  const shape = region?.shapes.find(({ id }) => id === shapeId);
  return region && shape && shapePosition(shape) !== null
    ? { region, shape }
    : null;
}

/** The corners before and after the one at `index`. */
function besides(corners: readonly MapPoint[], index: number) {
  return [
    corners[(index + corners.length - 1) % corners.length]!,
    corners[(index + 1) % corners.length]!,
  ] as const;
}

/**
 * Starts moving a corner, or a new corner in the middle of a side. Returns the
 * regions with any new corner and any neighbor's shape split, and every corner
 * to move with moveCorners. With `linked`, those include the neighbors' along
 * the same border.
 */
export function grabCorner(
  regions: readonly MapRegion[],
  regionId: string,
  handle: RegionHandle,
  linked: boolean,
  size: ImageSize,
): { regions: MapRegion[]; targets: CornerTarget[] } {
  const selected = selectedShape(regions, regionId, handle.shapeId);
  const corner = selected?.shape.points[handle.index];
  if (!selected || !corner) return { regions: [...regions], targets: [] };
  const { region, shape } = selected;
  const adding = handle.kind === "side";
  const after = shape.points[(handle.index + 1) % shape.points.length]!;
  const point = adding
    ? { x: (corner.x + after.x) / 2, y: (corner.y + after.y) / 2 }
    : corner;
  const [before, behind] = adding
    ? [corner, after]
    : besides(shape.points, handle.index);

  const find: FindMatch = (corners) => {
    const index = cornerAt(corners, point, size);
    if (index >= 0 && !adding) return { index, insert: false };
    const along = [before, behind].map((end) =>
      runsAlong(corners, point, end, size),
    );
    // A new corner belongs to a neighbor only when the border runs past it.
    if (!(adding ? along.every(Boolean) : along.some(Boolean))) return null;
    if (index >= 0) return { index, insert: false };
    const side = sideAt(corners, point, size);
    return side < 0 ? null : { index: side + 1, insert: true };
  };

  const { regions: split, matches } = linked
    ? linkNeighbors(regions, region, shape, find)
    : { regions: [...regions], matches: [] };
  const all = [
    {
      regionId,
      shapeId: shape.id,
      index: adding ? handle.index + 1 : handle.index,
      insert: adding,
    },
    ...matches,
  ];
  return {
    regions: all.reduce(
      (result, { insert, index, ...target }) =>
        insert
          ? withCorners(result, target, (corners) => [
              ...corners.slice(0, index),
              { ...point },
              ...corners.slice(index),
            ])
          : result,
      split,
    ),
    targets: all.map(({ regionId: id, shapeId, index }) => ({
      regionId: id,
      shapeId,
      index,
    })),
  };
}

/** Puts every target at one point, with exactly the same coordinates. */
export function moveCorners(
  regions: readonly MapRegion[],
  targets: readonly CornerTarget[],
  point: MapPoint,
): MapRegion[] {
  return targets.reduce<MapRegion[]>(
    (result, target) =>
      withCorners(result, target, (corners) =>
        corners.map((corner, index) =>
          index === target.index ? { x: point.x, y: point.y } : corner,
        ),
      ),
    [...regions],
  );
}

/**
 * Removes a corner, and with `linked` the same corner of a neighbor whose
 * border runs along both sides of it. A shape keeps at least three corners.
 */
export function removeCorner(
  regions: readonly MapRegion[],
  regionId: string,
  { shapeId, index }: Pick<RegionHandle, "shapeId" | "index">,
  linked: boolean,
  size: ImageSize,
): MapRegion[] {
  const selected = selectedShape(regions, regionId, shapeId);
  const point = selected?.shape.points[index];
  if (
    !selected ||
    !point ||
    selected.shape.points.length <= MIN_REGION_POINTS
  ) {
    return [...regions];
  }
  const { region, shape } = selected;
  const [before, behind] = besides(shape.points, index);
  const { regions: split, matches } = linked
    ? linkNeighbors(regions, region, shape, (corners) => {
        const same = cornerAt(corners, point, size);
        return same >= 0 &&
          corners.length > MIN_REGION_POINTS &&
          runsAlong(corners, point, before, size) &&
          runsAlong(corners, point, behind, size)
          ? { index: same, insert: false }
          : null;
      })
    : { regions: [...regions], matches: [] };
  return [{ regionId, shapeId, index }, ...matches].reduce<MapRegion[]>(
    (result, target) =>
      withCorners(result, target, (corners) =>
        corners.filter((_, other) => other !== target.index),
      ),
    split,
  );
}

function startInput(
  start: RelationshipBound | null,
): EntityNameBoundInput | null {
  if (start === null) return null;
  if (start.eventId !== null) return { eventId: start.eventId };
  if (start.dateWritten !== null) return { dateWritten: start.dateWritten };
  return start.dateValue !== null
    ? { dateValue: start.dateValue }
    : { date: start.date };
}

const samePoints = (a: readonly MapPoint[], b: readonly MapPoint[]) =>
  a.length === b.length &&
  a.every((point, index) => point.x === b[index]!.x && point.y === b[index]!.y);

/**
 * What a save sends for a region: only what differs from `stored`, or all of a
 * new region. Null when nothing differs. A stored shape's unchanged corners
 * and start are left out, so the API keeps them as they are.
 *
 * `latest` is the region as last loaded. Shapes are sent as changes to its
 * shapes, with its version, so the save puts this region's borders in place of
 * ones loaded since. A shape that is no longer in it is sent as a new one.
 */
export function regionInput(
  stored: MapRegion | null,
  region: MapRegion,
  latest: MapRegion | null = stored,
): MapRegionInput | null {
  const name = region.name.trim();
  const entitySlug = region.entity?.slug ?? null;
  if (stored === null) {
    return {
      name,
      color: region.color,
      layerId: region.layerId,
      entitySlug,
      shapes: region.shapes.map(({ points, start }) => ({
        points,
        start: startInput(start),
      })),
    };
  }
  const byId = (shapes: readonly MapRegionShape[] = []) =>
    new Map(shapes.map((shape) => [shape.id, shape]));
  const before = byId(stored.shapes);
  const now = byId(latest?.shapes);
  const sameStart = (a: MapRegionShape | undefined, b: MapRegionShape) =>
    a !== undefined && startKey(a) === startKey(b);
  const shapesDiffer =
    region.shapes.length !== stored.shapes.length ||
    region.shapes.some((shape) => {
      const was = before.get(shape.id);
      return !(
        was &&
        samePoints(was.points, shape.points) &&
        sameStart(was, shape)
      );
    });
  // Deleting an event leaves its date in place of it, and undoing the delete
  // puts it back. A start left alone here keeps what it became.
  const relinked = (
    was: MapRegionShape | undefined,
    current: MapRegionShape,
    shape: MapRegionShape,
  ) =>
    sameStart(was, shape) &&
    ((shape.start?.eventId != null && current.start?.needsEvent === true) ||
      (shape.start?.needsEvent === true && current.start?.eventId != null));
  const shapes = region.shapes.map((shape) => {
    const current = now.get(shape.id);
    if (!current) {
      return { points: shape.points, start: startInput(shape.start) };
    }
    return {
      id: current.id,
      ...(!samePoints(current.points, shape.points) && {
        points: shape.points,
      }),
      ...(!sameStart(current, shape) &&
        !relinked(before.get(shape.id), current, shape) && {
          start: startInput(shape.start),
        }),
    };
  });
  const input: MapRegionInput = {
    id: stored.id,
    ...(name !== stored.name && { name }),
    ...(region.color !== stored.color && { color: region.color }),
    ...(region.layerId !== stored.layerId && { layerId: region.layerId }),
    ...(entitySlug !== (stored.entity?.slug ?? null) && { entitySlug }),
    ...(shapesDiffer && {
      shapes,
      ...(latest?.shapesVersion && { shapesVersion: latest.shapesVersion }),
    }),
  };
  return Object.keys(input).length > 1 ? input : null;
}
