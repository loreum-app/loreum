import { BadRequestException } from "@nestjs/common";
import { referenceKey } from "@loreum/references";
import type {
  EntityStatusChange,
  EntityStatusInput,
  WikiEntityStatusChange,
} from "@loreum/types";
import { Prisma } from "../../generated/prisma/client";
import type { Tx } from "../audit/record-snapshot";
import {
  calendarLabels,
  customDateLabel,
  type CalendarLabels,
  eventExtent,
  msToEraYear,
  parseIsoDate,
  timelineMode,
  type TimelineMode,
} from "../timeline/era-calendar";

/*
 * An entity's status changes: a status label that takes effect at a timeline
 * event and holds until the entity's next change.
 *
 * Rules, checked on every write:
 * - A label is 1 to 60 characters after trimming, with runs of spaces
 *   collapsed. A label that matches one the world already uses, or a default
 *   label, ignoring case and spacing, is stored with that spelling.
 * - Every change names a timeline event of the same world that has a date on
 *   the timeline. The one exception is a change whose event was deleted: it
 *   is sent back by id without an event and keeps the date it kept.
 * - One entity can't take the same status twice at the same event.
 *
 * Changes are read in timeline order: by their event's start, then by the
 * order the author sent them in.
 */

export const MAX_ENTITY_STATUSES = 100;
export const MAX_STATUS_LENGTH = 60;

/** Labels the workspace suggests before a world has used any of its own. */
export const DEFAULT_STATUS_LABELS = [
  "Alive",
  "Deceased",
  "Missing",
  "Imprisoned",
  "Founded",
  "Dissolved",
] as const;

const eventSelect = {
  id: true,
  name: true,
  date: true,
  dateValue: true,
  endDate: true,
  endDateValue: true,
} as const;

/** Prisma include for an entity's status changes with their events. */
export const entityStatusesInclude = {
  orderBy: { position: "asc" },
  include: { event: { select: eventSelect } },
} as const satisfies Prisma.Entity$statusesArgs;

/** The same, without secret changes, for the public wiki. */
export const publicEntityStatusesInclude = {
  ...entityStatusesInclude,
  where: { secret: false },
} as const satisfies Prisma.Entity$statusesArgs;

export type EntityStatusRow = Prisma.EntityStatusGetPayload<{
  include: typeof entityStatusesInclude.include;
}>;

/** How a world places and writes dates. */
export interface StatusCalendar {
  mode: TimelineMode;
  labels: CalendarLabels;
}

const calendarSelect = {
  timelineMode: true,
  timelineLabelPrefix: true,
  timelineLabelSuffix: true,
  timelineBeforeZeroPrefix: true,
  timelineBeforeZeroSuffix: true,
} as const;

export async function loadStatusCalendar(
  db: Tx,
  projectId: string,
): Promise<StatusCalendar> {
  const project = await db.project.findUniqueOrThrow({
    where: { id: projectId },
    select: calendarSelect,
  });
  return {
    mode: timelineMode(project.timelineMode),
    labels: calendarLabels(project),
  };
}

/**
 * A date as the world writes it: custom-calendar values are labelled with the
 * world's current prefix and suffix, so a relabelled calendar shows the new
 * labels; standard-calendar dates show as stored.
 */
function dateLabel(
  date: string | null,
  dateValue: number | null,
  calendar: StatusCalendar,
): string | null {
  if (calendar.mode === "custom" && dateValue !== null) {
    return customDateLabel(dateValue, calendar.labels);
  }
  return date;
}

/**
 * Where a change takes effect on the timeline: its event's start, or for a
 * change whose event was deleted, the date it kept. Null when neither can be
 * placed in this calendar.
 */
export function statusPosition(
  row: Pick<EntityStatusRow, "event" | "date" | "dateValue">,
  mode: TimelineMode,
): number | null {
  if (row.event) return eventExtent(row.event, mode)?.start ?? null;
  if (mode === "custom") return row.dateValue;
  const ms = row.date === null ? null : parseIsoDate(row.date);
  return ms === null ? null : msToEraYear(ms);
}

/**
 * Rows in timeline order: by where they take effect, then by their stored
 * position. Rows that can't be placed come last, in stored position order.
 * Returns a new array.
 */
export function inTimelineOrder<
  R extends Pick<EntityStatusRow, "event" | "date" | "dateValue" | "position">,
>(rows: readonly R[], mode: TimelineMode): R[] {
  const placed = rows.map((row) => ({ row, at: statusPosition(row, mode) }));
  placed.sort((a, b) => {
    if (a.at !== b.at) {
      if (a.at === null) return 1;
      if (b.at === null) return -1;
      return a.at - b.at;
    }
    return a.row.position - b.row.position;
  });
  return placed.map(({ row }) => row);
}

function statusView(
  row: EntityStatusRow,
  calendar: StatusCalendar,
): EntityStatusChange {
  const event = row.event;
  return {
    id: row.id,
    status: row.status,
    secret: row.secret,
    eventId: event?.id ?? null,
    eventName: event?.name ?? null,
    eventDate: event
      ? dateLabel(event.date, event.dateValue, calendar)
      : dateLabel(row.date, row.dateValue, calendar),
    needsEvent: event === null,
  };
}

/** The API's shape of an entity's status changes, in timeline order. */
export function statusChangeViews(
  rows: readonly EntityStatusRow[],
  calendar: StatusCalendar,
): EntityStatusChange[] {
  return inTimelineOrder(rows, calendar.mode).map((row) =>
    statusView(row, calendar),
  );
}

/**
 * The public wiki's shape of an entity's status changes, without the secret
 * flag. Callers select rows with publicEntityStatusesInclude, so secret
 * changes never reach here.
 */
export function publicStatusChangeViews(
  rows: readonly EntityStatusRow[],
  calendar: StatusCalendar,
): WikiEntityStatusChange[] {
  return statusChangeViews(rows, calendar).map(
    ({ id, status, eventId, eventName, eventDate, needsEvent }) => ({
      id,
      status,
      eventId,
      eventName,
      eventDate,
      needsEvent,
    }),
  );
}

/** An entity with its `statuses` rows replaced by their API shape. */
export function withStatusViews<T extends { statuses: EntityStatusRow[] }>(
  entity: T,
  calendar: StatusCalendar,
): Omit<T, "statuses"> & { statuses: EntityStatusChange[] } {
  return { ...entity, statuses: statusChangeViews(entity.statuses, calendar) };
}

// ── Labels ────────────────────────────────────────────────────────────────

/** A label as typed, trimmed and with runs of spaces collapsed. */
export function tidyStatusLabel(text: string): string {
  return text.trim().replace(/\s+/g, " ");
}

/** The labels a world uses, alphabetically. */
async function worldLabels(db: Tx, projectId: string): Promise<string[]> {
  const rows = await db.entityStatus.findMany({
    where: { entity: { projectId } },
    distinct: ["status"],
    orderBy: { status: "asc" },
    select: { status: true },
  });
  return rows.map((row) => row.status);
}

/**
 * Labels to suggest when adding a status change: the world's own labels
 * alphabetically, then the defaults it hasn't used, ignoring case and spacing.
 */
export async function statusLabelSuggestions(
  db: Tx,
  projectId: string,
): Promise<string[]> {
  const used = await worldLabels(db, projectId);
  const seen = new Set(used.map(referenceKey));
  return [
    ...used,
    ...DEFAULT_STATUS_LABELS.filter((label) => !seen.has(referenceKey(label))),
  ];
}

// ── Writes ────────────────────────────────────────────────────────────────

/** Row data for one status change, without its entity. */
export interface StatusRowData {
  status: string;
  position: number;
  secret: boolean;
  eventId: string | null;
  date: string | null;
  dateValue: number | null;
}

function invalid(message: string): never {
  throw new BadRequestException(message);
}

/**
 * Checks a list of status changes for an entity and returns the rows to
 * store, in the order sent. `entityId` is null for an entity being created,
 * which has no changes to keep. Throws BadRequestException naming the first
 * problem.
 */
export async function prepareStatuses(
  db: Tx,
  projectId: string,
  entityId: string | null,
  inputs: readonly EntityStatusInput[],
): Promise<StatusRowData[]> {
  if (inputs.length > MAX_ENTITY_STATUSES) {
    invalid(
      `An entity can have at most ${MAX_ENTITY_STATUSES} status changes.`,
    );
  }
  const { mode } = await loadStatusCalendar(db, projectId);

  const eventIds = [
    ...new Set(
      inputs
        .map((input) => input.eventId)
        .filter((id): id is string => typeof id === "string" && id !== ""),
    ),
  ];
  const [events, kept, used] = await Promise.all([
    eventIds.length
      ? db.timelineEvent.findMany({
          where: { projectId, id: { in: eventIds } },
          select: eventSelect,
        })
      : Promise.resolve([]),
    entityId
      ? db.entityStatus.findMany({
          where: { entityId, eventId: null },
          select: { id: true, date: true, dateValue: true },
        })
      : Promise.resolve([]),
    worldLabels(db, projectId),
  ]);
  const eventsById = new Map(events.map((e) => [e.id, e]));
  const keptById = new Map(kept.map((k) => [k.id, k]));

  // Existing spellings win over the defaults; within one request, the first
  // spelling of a new label wins.
  const spelling = new Map<string, string>();
  for (const label of [...used, ...DEFAULT_STATUS_LABELS]) {
    const key = referenceKey(label);
    if (!spelling.has(key)) spelling.set(key, label);
  }

  const seenAtEvent = new Set<string>();
  return inputs.map((input, position) => {
    const typed =
      typeof input.status === "string" ? tidyStatusLabel(input.status) : "";
    if (!typed) invalid("Each status change needs a status.");
    if (typed.length > MAX_STATUS_LENGTH) {
      invalid(
        `The status "${typed.slice(0, 40)}..." is longer than ${MAX_STATUS_LENGTH} characters.`,
      );
    }
    const key = referenceKey(typed);
    if (!spelling.has(key)) spelling.set(key, typed);
    const status = spelling.get(key)!;
    const secret = input.secret === true;

    const eventId = input.eventId || null;
    if (eventId === null) {
      const keep = input.id ? keptById.get(input.id) : undefined;
      if (!keep) {
        invalid(`The status "${status}" needs a timeline event (eventId).`);
      }
      return {
        status,
        position,
        secret,
        eventId: null,
        date: keep.date,
        dateValue: keep.dateValue,
      };
    }

    const event = eventsById.get(eventId);
    if (!event) {
      invalid(
        `The status "${status}" names an event that is not in this world.`,
      );
    }
    if (!eventExtent(event, mode)) {
      invalid(
        `The status "${status}" is at the event "${event.name}", which has no date on this timeline.`,
      );
    }
    const pair = `${key}\n${eventId}`;
    if (seenAtEvent.has(pair)) {
      invalid(
        `"${status}" is listed twice at the event "${event.name}". Remove one of them.`,
      );
    }
    seenAtEvent.add(pair);
    return {
      status,
      position,
      secret,
      eventId,
      date: null,
      dateValue: null,
    };
  });
}

/** Replaces an entity's status changes with these rows. */
export async function writeStatuses(
  db: Tx,
  entityId: string,
  rows: readonly StatusRowData[],
): Promise<void> {
  await db.entityStatus.deleteMany({ where: { entityId } });
  if (rows.length) {
    await db.entityStatus.createMany({
      data: rows.map((row) => ({ entityId, ...row })),
    });
  }
}
