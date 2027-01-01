import { createHash } from "node:crypto";
import { isDeepStrictEqual } from "node:util";
import { BadRequestException, ConflictException } from "@nestjs/common";
import {
  MAX_REGION_POINTS,
  MAX_REGION_SHAPES,
  MIN_REGION_POINTS,
  type MapPoint,
  type MapRegionShape,
  type MapRegionShapeInput,
} from "@loreum/types";
import type { Prisma } from "../../generated/prisma/client";
import type { Tx } from "../audit/record-snapshot";
import type { StatusCalendar } from "../timeline/era-calendar";
import {
  boundEventSelect,
  boundMoment,
  boundView,
  checkBound,
  keptDetachment,
  loadBoundEvents,
  type StoredBound,
} from "../timeline/period-bounds";
import type { Visibility } from "../world-access/visibility";
import { pointsOnImage, storedPoints } from "./map-points";

/*
 * A region's borders over the story. Each shape applies from its start until
 * the next shape's, and starts by the rules other names and relationships
 * follow (see period-bounds.ts), so moving an event moves the shapes that
 * start at it.
 */

export const regionShapeSelect = {
  id: true,
  position: true,
  points: true,
  fromTimelineStart: true,
  startEventId: true,
  startDate: true,
  startDateValue: true,
  startDateWritten: true,
  startDetachedEventId: true,
  startEvent: { select: boundEventSelect },
} as const satisfies Prisma.MapRegionShapeSelect;

type RegionShapeRow = Prisma.MapRegionShapeGetPayload<{
  select: typeof regionShapeSelect;
}>;

const startOf = (row: RegionShapeRow): StoredBound => ({
  event: row.startEvent,
  date: row.startDate,
  dateValue: row.startDateValue,
  dateWritten: row.startDateWritten,
  detachedEventId: row.startDetachedEventId,
});

/** Where a stored shape starts, null when the calendar can't place it. */
function positionOf(
  row: RegionShapeRow,
  calendar: StatusCalendar,
): number | null {
  return boundMoment(startOf(row), "start", calendar)?.first ?? null;
}

/** A region's shapes in timeline order (see MapRegion.shapes). */
export function regionShapeViews(
  rows: readonly RegionShapeRow[],
  calendar: StatusCalendar,
): MapRegionShape[] {
  const placed = rows.map((row) => {
    const at = row.fromTimelineStart ? null : positionOf(row, calendar);
    const order = row.fromTimelineStart
      ? Number.NEGATIVE_INFINITY
      : (at ?? Number.POSITIVE_INFINITY);
    return { row, at, order };
  });
  placed.sort((a, b) =>
    a.order === b.order ? a.row.position - b.row.position : a.order - b.order,
  );
  return placed.map(({ row, at }) => ({
    id: row.id,
    points: storedPoints(`Map region shape ${row.id}`, row.points),
    start: row.fromTimelineStart ? null : startView(row, calendar),
    at,
  }));
}

/** A digest of a region's stored shapes (see MapRegion.shapesVersion). */
export function shapesVersion(rows: readonly RegionShapeRow[]): string {
  const stored = rows
    .map((row) => [
      row.id,
      row.position,
      storedPoints(`Map region shape ${row.id}`, row.points).map(({ x, y }) => [
        x,
        y,
      ]),
      row.fromTimelineStart,
      // The date columns are ignored while the event is set.
      row.startEventId ?? [
        row.startDate,
        row.startDateValue,
        ...(row.startDateWritten === null ? [] : [row.startDateWritten]),
      ],
    ])
    .sort(([a], [b]) => (a! < b! ? -1 : 1));
  return createHash("sha256")
    .update(JSON.stringify(stored))
    .digest("base64url");
}

function startView(
  row: RegionShapeRow,
  calendar: StatusCalendar,
): NonNullable<MapRegionShape["start"]> {
  const start = boundView(startOf(row), "start", calendar) ?? {
    eventId: null,
    eventName: null,
    eventDate: null,
    eventDateWritten: null,
    date: null,
    dateValue: null,
    dateWritten: null,
  };
  return {
    ...start,
    // Without a date either, it lost its event to an older release.
    needsEvent:
      start.eventId === null &&
      (row.startDetachedEventId !== null ||
        (start.date === null && start.dateValue === null)),
  };
}

/**
 * The shapes a restricted reader receives: none that starts at an event they
 * may not see, after the story cutoff, or at a time the calendar can't place.
 * The rule looks at the start alone, so regions whose shared border moves at
 * one event change together or not at all.
 */
export function shapesShownTo(
  reader: Visibility,
  shapes: readonly MapRegionShape[],
): MapRegionShape[] {
  const hidden = reader.hidden!;
  return shapes.filter(
    ({ start, at }) =>
      start === null ||
      (at !== null &&
        !reader.hides(start.eventId) &&
        // An event's own date counts too: a preview of the world without the
        // event no longer lists it as hidden (see loadReadingsWithoutEvent).
        !hidden.hidesDate(
          start.eventId === null
            ? start
            : {
                date: start.eventDate,
                dateValue: at,
                dateWritten: start.eventDateWritten,
              },
        )),
  );
}

function invalid(message: string): never {
  throw new BadRequestException(message);
}

function cornersOf(points: readonly MapPoint[], subject: string) {
  if (
    points.length !== 0 &&
    (points.length < MIN_REGION_POINTS || points.length > MAX_REGION_POINTS)
  ) {
    invalid(
      `A shape of ${subject} has ${MIN_REGION_POINTS} to ${MAX_REGION_POINTS} corners, or none while the region is off the map.`,
    );
  }
  return pointsOnImage(points, "A corner");
}

/**
 * Replaces a region's shapes with the ones sent (see MapRegionShapeInput).
 * Throws BadRequestException naming the first problem, and ConflictException
 * when `loadedVersion` is given and is not the stored shapes' version.
 */
export async function saveRegionShapes(
  tx: Tx,
  region: { projectId: string; mapId: string; id: string; name: string },
  inputs: readonly MapRegionShapeInput[],
  calendar: StatusCalendar,
  loadedVersion?: string,
): Promise<void> {
  const { projectId, mapId, id: regionId } = region;
  const subject = `the region "${region.name}"`;
  if (inputs.length === 0 || inputs.length > MAX_REGION_SHAPES) {
    invalid(`A region has 1 to ${MAX_REGION_SHAPES} shapes.`);
  }
  const [rows, eventsById] = await Promise.all([
    tx.mapRegionShape.findMany({
      where: { regionId },
      select: regionShapeSelect,
    }),
    loadBoundEvents(
      tx,
      projectId,
      inputs.map((input) => input.start),
    ),
  ]);
  if (loadedVersion !== undefined && loadedVersion !== shapesVersion(rows)) {
    throw new ConflictException(
      `Nothing was saved, because the borders of ${subject} have changed since they were loaded. Reload the map and try again.`,
    );
  }
  const stored = new Map(rows.map((row) => [row.id, row]));

  const kept = new Set<string>();
  const starts = new Map<number | null, { moved: boolean }>();
  const shapes = inputs.map((input, position) => {
    const before = input.id === undefined ? undefined : stored.get(input.id);
    if (input.id !== undefined) {
      if (!before) {
        invalid(
          `A shape of ${subject} was removed since it was loaded. Reload the map and try again.`,
        );
      }
      if (kept.has(input.id)) {
        invalid(`Two shapes of ${subject} have the same id.`);
      }
      kept.add(input.id);
    }
    if (input.points === undefined && !before) {
      invalid(`A new shape of ${subject} needs points.`);
    }
    const points =
      input.points === undefined
        ? storedPoints(`Map region shape ${before!.id}`, before!.points)
        : cornersOf(input.points, subject);

    if (before && input.start === undefined) {
      const at = before.fromTimelineStart ? null : positionOf(before, calendar);
      // One the timeline can't place stays as it is, and starts with no other.
      if (before.fromTimelineStart || at !== null) claimStart(at, false);
      return { before, data: { position, points } };
    }
    const start = checkBound(
      input.start,
      "start",
      `a shape of ${subject}`,
      calendar,
      eventsById,
      before
        ? {
            date: before.startDate,
            dateValue: before.startDateValue,
            dateWritten: before.startDateWritten,
          }
        : null,
    );
    // An empty start could be one the writer still has to place, which must
    // not turn into the start of the timeline.
    if (input.start && !start) {
      invalid(
        `The start of a shape of ${subject} needs an event or a date; send null for the start of the timeline.`,
      );
    }
    claimStart(start?.at.first ?? null, true);
    const columns = {
      eventId: start?.eventId ?? null,
      date: start?.date ?? null,
      dateValue: start?.dateValue ?? null,
      dateWritten: start?.dateWritten ?? null,
    };
    return {
      before,
      data: {
        position,
        points,
        fromTimelineStart: start === null,
        startEventId: columns.eventId,
        startDate: columns.date,
        startDateValue: columns.dateValue,
        startDateWritten: columns.dateWritten,
        startDetachedEventId: keptDetachment(
          calendar,
          before && {
            marker: before.startDetachedEventId,
            eventId: before.startEventId,
            date: before.startDate,
            dateValue: before.startDateValue,
          },
          columns,
        ),
      },
    };
  });
  if (!shapes.some(({ data }) => data.points.length)) {
    invalid(`At least one shape of ${subject} needs corners.`);
  }

  await tx.mapRegionShape.deleteMany({
    where: { regionId, id: { notIn: [...kept] } },
  });
  for (const { before, data } of shapes) {
    if (before && !isDeepStrictEqual({ ...before, ...data }, before)) {
      await tx.mapRegionShape.update({ where: { id: before.id }, data });
    }
  }
  await tx.mapRegionShape.createMany({
    data: shapes
      .filter(({ before }) => !before)
      .map(({ data }) => ({ ...data, projectId, mapId, regionId })),
  });

  /**
   * Refuses a second shape from one moment, which would hide the first.
   * `moved` is false for a stored start the save leaves alone: two of those
   * can share a moment because an event moved, and must not block a change
   * to something else.
   */
  function claimStart(at: number | null, moved: boolean): void {
    const other = starts.get(at);
    if (other && (moved || other.moved)) {
      invalid(
        at === null
          ? `Only one shape of ${subject} applies from the start of the timeline; give the others a start.`
          : `Two shapes of ${subject} start at the same time.`,
      );
    }
    starts.set(at, { moved });
  }
}
