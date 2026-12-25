import { BadRequestException } from "@nestjs/common";
import { lifeLabelKind, referenceKey, type Moment } from "@loreum/references";
import type {
  EntityStatusChange,
  EntityStatusInput,
  WikiEntityStatusChange,
} from "@loreum/types";
import { Prisma } from "../../generated/prisma/client";
import type { Tx } from "../audit/record-snapshot";
import { lockCalendar } from "../timeline/calendar-lock";
import {
  calendarSelect,
  dateMoment,
  eventDatesSelect,
  eventExtent,
  eventMoments,
  shownWritten,
  startOf,
  statusCalendarOf,
  storedDateLabel,
  type StatusCalendar,
  type StoredDate,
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

const eventSelect = { id: true, name: true, ...eventDatesSelect } as const;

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

export async function loadStatusCalendar(
  db: Tx,
  projectId: string,
): Promise<StatusCalendar> {
  const project = await db.project.findUniqueOrThrow({
    where: { id: projectId },
    select: calendarSelect,
  });
  return statusCalendarOf(project);
}

/**
 * The world's calendar for a write that places dates with it. The calendar
 * stays as it is until the transaction ends (see lockCalendar).
 */
export async function calendarForWrite(
  tx: Tx,
  projectId: string,
): Promise<StatusCalendar> {
  await lockCalendar(tx, projectId, "shared");
  return loadStatusCalendar(tx, projectId);
}

/** The columns of a status change that say when it takes effect. */
type DatedStatus = Pick<
  EntityStatusRow,
  "event" | "date" | "dateValue" | "dateWritten"
>;

/** The date a change takes effect: its event's, or the one it kept. */
export function statusDate(row: DatedStatus): StoredDate {
  const { date, dateValue, dateWritten } = row;
  return row.event ? startOf(row.event) : { date, dateValue, dateWritten };
}

/**
 * When a change takes effect: at its event's start, or for a change whose
 * event was deleted, at the date it kept. Null when neither can be placed in
 * this calendar.
 */
export function statusMoment(
  row: DatedStatus,
  calendar: StatusCalendar,
): Moment | null {
  return row.event
    ? (eventMoments(row.event, calendar)?.start ?? null)
    : dateMoment(statusDate(row), calendar);
}

/** The first day a change can take effect on (see statusMoment). */
export function statusPosition(
  row: DatedStatus,
  calendar: StatusCalendar,
): number | null {
  return statusMoment(row, calendar)?.first ?? null;
}

/**
 * Changes as lifeForMap reads them. A death counts from the last day it can
 * have happened on, so that an inexact date doesn't take someone off the map
 * too early. Changes that can't be placed are left out.
 */
export function mapStatuses(
  rows: readonly (DatedStatus & { status: string })[],
  calendar: StatusCalendar,
): { status: string; position: number }[] {
  return rows.flatMap((row) => {
    const at = statusMoment(row, calendar);
    if (!at) return [];
    const isEnd = lifeLabelKind(row.status) === "end";
    return [{ status: row.status, position: isEnd ? at.last : at.first }];
  });
}

/**
 * Rows in timeline order: by where they take effect, then by their stored
 * position. Rows that can't be placed come last, in stored position order.
 * Returns a new array.
 */
export function inTimelineOrder<
  R extends DatedStatus & Pick<EntityStatusRow, "position">,
>(rows: readonly R[], calendar: StatusCalendar): R[] {
  const placed = rows.map((row) => ({
    row,
    at: statusPosition(row, calendar),
  }));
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
    eventDate: storedDateLabel(statusDate(row), calendar),
    eventDateWritten: shownWritten(statusDate(row), calendar),
    needsEvent: event === null,
  };
}

/** The API's shape of an entity's status changes, in timeline order. */
export function statusChangeViews(
  rows: readonly EntityStatusRow[],
  calendar: StatusCalendar,
): EntityStatusChange[] {
  return inTimelineOrder(rows, calendar).map((row) =>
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
    ({
      id,
      status,
      eventId,
      eventName,
      eventDate,
      eventDateWritten,
      needsEvent,
    }) => ({
      id,
      status,
      eventId,
      eventName,
      eventDate,
      eventDateWritten,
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
  /** The stored change this row updates; absent for a new change. */
  id?: string;
  status: string;
  position: number;
  secret: boolean;
  eventId: string | null;
  date: string | null;
  dateValue: number | null;
  dateWritten: string | null;
  /** See EntityStatus.detachedEventId; kept only by a change left as it is. */
  detachedEventId: string | null;
}

function invalid(message: string): never {
  throw new BadRequestException(message);
}

/**
 * Checks a list of status changes for an entity and returns the rows to
 * store, in the order sent. `entityId` is null for an entity being created,
 * which has no changes to keep. Throws BadRequestException naming the first
 * problem.
 *
 * A change keeps its id across saves, so the history of an event delete can
 * still find it: an input sent with the id of one of the entity's changes
 * updates that change, and one sent without an id updates the stored change
 * with the same label at the same event, if there is one. An input sent by
 * id without an event keeps the change where it is: at its event, or, for a
 * change whose event was deleted, at the date it kept.
 */
export async function prepareStatuses(
  db: Tx,
  projectId: string,
  entityId: string | null,
  inputs: readonly EntityStatusInput[],
  { keepAsStored }: { keepAsStored?: ReadonlySet<string> } = {},
): Promise<StatusRowData[]> {
  if (inputs.length > MAX_ENTITY_STATUSES) {
    invalid(
      `An entity can have at most ${MAX_ENTITY_STATUSES} status changes.`,
    );
  }
  const calendar = await calendarForWrite(db, projectId);

  const [stored, used] = await Promise.all([
    entityId
      ? db.entityStatus.findMany({
          where: { entityId },
          select: {
            id: true,
            status: true,
            eventId: true,
            date: true,
            dateValue: true,
            dateWritten: true,
            detachedEventId: true,
          },
        })
      : Promise.resolve([]),
    worldLabels(db, projectId),
  ]);
  const storedById = new Map(stored.map((row) => [row.id, row]));

  // Existing spellings win over the defaults; within one request, the first
  // spelling of a new label wins.
  const spelling = new Map<string, string>();
  for (const label of [...used, ...DEFAULT_STATUS_LABELS]) {
    const key = referenceKey(label);
    if (!spelling.has(key)) spelling.set(key, label);
  }

  const claimed = new Set<string>();
  const checked = inputs.map((input) => {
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

    const sentEventId = input.eventId || null;
    const existing = input.id ? storedById.get(input.id) : undefined;
    if (input.id && !existing && sentEventId === null) {
      invalid(
        `The status change "${status}" was removed or replaced since it was loaded. Reload the entity and try again.`,
      );
    }
    if (existing) {
      if (claimed.has(existing.id)) {
        invalid(`Two status changes share the id of "${existing.status}".`);
      }
      claimed.add(existing.id);
    }
    return {
      input,
      key,
      status,
      existing,
      eventId: sentEventId ?? existing?.eventId ?? null,
    };
  });

  const eventIds = [
    ...new Set(
      checked.map((c) => c.eventId).filter((id): id is string => id !== null),
    ),
  ];
  const events = eventIds.length
    ? await db.timelineEvent.findMany({
        where: { projectId, id: { in: eventIds } },
        select: eventSelect,
      })
    : [];
  const eventsById = new Map(events.map((e) => [e.id, e]));

  // Inputs without an id take over the unclaimed stored change with the same
  // label at the same event, so a client that never sends ids keeps them too.
  const unclaimedAt = new Map<string, string>();
  for (const row of stored) {
    if (claimed.has(row.id) || row.eventId === null) continue;
    unclaimedAt.set(`${referenceKey(row.status)}\n${row.eventId}`, row.id);
  }

  const seenAtEvent = new Set<string>();
  return checked.map(({ key, status, existing, eventId, input }, position) => {
    const secret = input.secret === true;
    if (existing && keepAsStored?.has(existing.id)) {
      // A change a patch left alone stays where it is, even at an event the
      // timeline can no longer place; only duplicates are still refused.
      const pair = `${key}\n${existing.eventId}`;
      if (existing.eventId !== null && seenAtEvent.has(pair)) {
        invalid(
          `"${status}" is listed twice at one event. Remove one of them.`,
        );
      }
      seenAtEvent.add(pair);
      return {
        id: existing.id,
        status,
        position,
        secret,
        eventId: existing.eventId,
        date: existing.date,
        dateValue: existing.dateValue,
        dateWritten: existing.dateWritten,
        detachedEventId: existing.detachedEventId,
      };
    }
    if (eventId === null) {
      // Only a stored change whose event was deleted gets here: it has no
      // event and was sent by id.
      if (!existing) {
        invalid(`The status "${status}" needs a timeline event (eventId).`);
      }
      return {
        id: existing.id,
        status,
        position,
        secret,
        eventId: null,
        date: existing.date,
        dateValue: existing.dateValue,
        dateWritten: existing.dateWritten,
        detachedEventId: existing.detachedEventId,
      };
    }

    const event = eventsById.get(eventId);
    if (!event) {
      invalid(
        `The status "${status}" names an event that is not in this world.`,
      );
    }
    if (!eventExtent(event, calendar)) {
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
    let id = existing?.id;
    if (id === undefined && unclaimedAt.has(pair)) {
      id = unclaimedAt.get(pair)!;
      unclaimedAt.delete(pair);
    }
    return {
      id,
      status,
      position,
      secret,
      eventId,
      date: null,
      dateValue: null,
      dateWritten: null,
      detachedEventId: null,
    };
  });
}

/**
 * Makes these rows an entity's status changes: stored changes the rows name
 * by id are updated in place and keep their ids, the rest are deleted, and
 * rows without an id are created.
 */
export async function writeStatuses(
  db: Tx,
  entityId: string,
  rows: readonly StatusRowData[],
): Promise<void> {
  await writeOwnedRows(db.entityStatus, entityId, rows);
}

/** The delegate methods writeOwnedRows uses, shared by statuses and names. */
interface PositionedRowDelegate<D> {
  findMany(args: {
    where: { entityId: string };
    select: { position: true };
  }): PromiseLike<{ position: number }[]>;
  deleteMany(args: {
    where: { entityId: string; id: { notIn: string[] } };
  }): PromiseLike<unknown>;
  update(args: {
    where: { id: string };
    data: Partial<D>;
  }): PromiseLike<unknown>;
  createMany(args: {
    data: (D & { entityId: string })[];
  }): PromiseLike<unknown>;
}

/**
 * Writes an entity's ordered rows (status changes or other names): rows with
 * an id update that stored row and keep the id, other stored rows are
 * deleted, and rows without an id are created. Positions are unique per
 * entity and never negative, so kept rows first move out of the way to
 * positions past every stored and final one.
 */
export async function writeOwnedRows<
  D extends { id?: string; position: number },
>(
  delegate: PositionedRowDelegate<D>,
  entityId: string,
  rows: readonly D[],
): Promise<void> {
  const kept = rows.filter((row) => row.id !== undefined);
  await delegate.deleteMany({
    where: { entityId, id: { notIn: kept.map((row) => row.id!) } },
  });
  const stored = await delegate.findMany({
    where: { entityId },
    select: { position: true },
  });
  const firstFree =
    Math.max(rows.length - 1, ...stored.map((row) => row.position)) + 1;
  for (const [index, row] of kept.entries()) {
    const parked = { position: firstFree + index } as Partial<D>;
    await delegate.update({ where: { id: row.id! }, data: parked });
  }
  for (const row of kept) {
    await delegate.update({ where: { id: row.id! }, data: row });
  }
  const created = rows.filter((row) => row.id === undefined);
  if (created.length) {
    await delegate.createMany({
      data: created.map((row) => ({ ...row, entityId })),
    });
  }
}
