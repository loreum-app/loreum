import { BadRequestException } from "@nestjs/common";
import { referenceKey } from "@loreum/references";
import type {
  EntityName,
  EntityNameBound,
  EntityNameInput,
  EntityNameBoundInput,
  WikiEntityName,
} from "@loreum/types";
import { Prisma } from "../../generated/prisma/client";
import type { Tx } from "../audit/record-snapshot";
import { slugify } from "../common/utils/slug";
import {
  dateLabel,
  type StatusCalendar,
  writeOwnedRows,
} from "./entity-statuses";
import {
  isReferenceSafeName,
  referenceSafeNameMessage,
} from "../references/name-rules";
import {
  calendarLabels,
  customDateLabel,
  type CalendarLabels,
  eventExtent,
  msToEraYear,
  parseIsoDate,
  timelineMode,
  type EventDates,
  type TimelineMode,
} from "../timeline/era-calendar";

/*
 * An entity's other names: aliases, titles, and former names.
 *
 * Rules, checked on every write:
 * - A name is 1 to 100 characters after trimming and, like every name a
 *   reference can point at, holds no [[, ]], |, or line break.
 * - Within one entity, no two names, the main name included, share a
 *   reference key (case and spacing are ignored), so each name means one
 *   thing.
 * - Names may repeat across entities, including another entity's main name.
 *   A [[...]] reference to a shared name is ambiguous, as one to a shared
 *   main name always was; a type prefix or a [[name|label]] to a unique name
 *   resolves it.
 * - Each end of a period is a timeline event of the same world or a date in
 *   the world's calendar format, and a period must not end before it starts.
 */

export const MAX_ENTITY_NAMES = 50;
export const MAX_NAME_LENGTH = 100;

const eventDatesSelect = {
  id: true,
  name: true,
  date: true,
  dateValue: true,
  endDate: true,
  endDateValue: true,
} as const;

/** Prisma include for an entity's names in order, with their bound events. */
export const entityNamesInclude = {
  orderBy: { position: "asc" },
  include: {
    startEvent: { select: eventDatesSelect },
    endEvent: { select: eventDatesSelect },
  },
} as const satisfies Prisma.Entity$namesArgs;

/** The same, without secret names, for the public wiki. */
export const publicEntityNamesInclude = {
  ...entityNamesInclude,
  where: { secret: false },
} as const satisfies Prisma.Entity$namesArgs;

type BoundEvent = EventDates & { id: string; name: string };

export type EntityNameRow = Prisma.EntityNameGetPayload<{
  include: typeof entityNamesInclude.include;
}>;

type Side = "start" | "end";

function boundView(
  row: EntityNameRow,
  side: Side,
  calendar: StatusCalendar,
): EntityNameBound | null {
  const event = side === "start" ? row.startEvent : row.endEvent;
  if (event) {
    return {
      eventId: event.id,
      eventName: event.name,
      eventDate: side === "end" && event.endDate ? event.endDate : event.date,
      date: null,
      dateValue: null,
    };
  }
  const date = side === "start" ? row.startDate : row.endDate;
  const dateValue = side === "start" ? row.startDateValue : row.endDateValue;
  if (date === null && dateValue === null) return null;
  return {
    eventId: null,
    eventName: null,
    eventDate: null,
    date: dateLabel(date, dateValue, calendar),
    dateValue,
  };
}

/**
 * The API's shape of a stored name. A period date in a custom calendar is
 * labelled with the world's current labels, as status changes are, so
 * changing the labels or the side of year 0 relabels it.
 */
export function entityNameView(
  row: EntityNameRow,
  calendar: StatusCalendar,
): EntityName {
  return {
    id: row.id,
    name: row.name,
    secret: row.secret,
    start: boundView(row, "start", calendar),
    end: boundView(row, "end", calendar),
  };
}

/**
 * The public wiki's shape of a name, without the secret flag. Callers select
 * rows with publicEntityNamesInclude, so secret names never reach here.
 */
export function publicEntityNameView(
  row: EntityNameRow,
  calendar: StatusCalendar,
): WikiEntityName {
  const { id, name, start, end } = entityNameView(row, calendar);
  return { id, name, start, end };
}

/** An entity with its `names` rows replaced by their API shape. */
export function withNameViews<T extends { names: EntityNameRow[] }>(
  entity: T,
  calendar: StatusCalendar,
): Omit<T, "names"> & { names: EntityName[] } {
  return {
    ...entity,
    names: entity.names.map((row) => entityNameView(row, calendar)),
  };
}

// ── Positions on the timeline ──────────────────────────────────────────────

/**
 * Where a name's period starts and ends, in the units eventExtent uses (era
 * years in standard calendars, values in custom ones). Null for either end
 * means open on that side.
 */
export interface Period {
  start: number | null;
  end: number | null;
}

interface StoredBound {
  event: BoundEvent | null;
  date: string | null;
  dateValue: number | null;
}

/**
 * The position of one end of a period, null when the end is open, or
 * undefined when it can't be placed in this calendar (a standard-calendar
 * date that is not ISO, or a custom-calendar end without a value). An event
 * end starts a period where the event starts and ends it where the event
 * ends.
 */
function boundPosition(
  bound: StoredBound,
  side: Side,
  mode: TimelineMode,
): number | null | undefined {
  if (bound.event) {
    const extent = eventExtent(bound.event, mode);
    if (!extent) return undefined;
    return side === "start" ? extent.start : extent.end;
  }
  if (bound.date === null && bound.dateValue === null) return null;
  if (mode === "custom") return bound.dateValue ?? undefined;
  const ms = bound.date === null ? null : parseIsoDate(bound.date);
  return ms === null ? undefined : msToEraYear(ms);
}

function storedBound(row: EntityNameRow, side: Side): StoredBound {
  return side === "start"
    ? {
        event: row.startEvent,
        date: row.startDate,
        dateValue: row.startDateValue,
      }
    : { event: row.endEvent, date: row.endDate, dateValue: row.endDateValue };
}

/**
 * A name's period, or null when the name has no period or one of its ends
 * can't be placed in this calendar.
 */
export function periodOf(
  row: EntityNameRow,
  mode: TimelineMode,
): Period | null {
  const start = boundPosition(storedBound(row, "start"), "start", mode);
  const end = boundPosition(storedBound(row, "end"), "end", mode);
  if (start === undefined || end === undefined) return null;
  if (start === null && end === null) return null;
  return { start, end };
}

/**
 * The name that applies at a position: the first name, in the author's
 * order, whose period contains it. Both ends are inclusive. Names without a
 * period never apply here; they are other names for the whole timeline, not
 * a replacement for the main name. Null when no period contains the position.
 */
export function nameAt(
  names: readonly { name: string; period: Period | null }[],
  at: number,
): string | null {
  for (const { name, period } of names) {
    if (!period) continue;
    if (period.start !== null && at < period.start) continue;
    if (period.end !== null && at > period.end) continue;
    return name;
  }
  return null;
}

// ── Display names on timeline events ──────────────────────────────────────

export interface EntityLink {
  entity: { id: string; name: string };
}

/** A timeline event whose linked entities carry their display names. */
export type WithDisplayNames<
  E extends EventDates & { entities: EntityLink[] },
> = Omit<E, "entities"> & {
  entities: (E["entities"][number] & {
    entity: { displayName: string | null };
  })[];
};

/**
 * Adds to each entity linked to each event the name that applies at the
 * event's start (see nameAt), as `displayName`, or null when the main name
 * applies. Public callers leave secret names out, so a secret name never
 * becomes a display name there. Returns new objects.
 */
export async function withDisplayNames<
  E extends EventDates & { entities: EntityLink[] },
>(
  db: Tx,
  projectId: string,
  events: E[],
  { includeSecret }: { includeSecret: boolean },
): Promise<WithDisplayNames<E>[]> {
  const entityIds = [
    ...new Set(events.flatMap((e) => e.entities.map((l) => l.entity.id))),
  ];
  const [project, rows] = await Promise.all([
    db.project.findUniqueOrThrow({
      where: { id: projectId },
      select: { timelineMode: true },
    }),
    entityIds.length
      ? db.entityName.findMany({
          where: {
            entityId: { in: entityIds },
            ...(includeSecret ? {} : { secret: false }),
          },
          ...entityNamesInclude,
        })
      : Promise.resolve([] as EntityNameRow[]),
  ]);
  const mode = timelineMode(project.timelineMode);
  const periodsByEntity = new Map<
    string,
    { name: string; period: Period | null }[]
  >();
  for (const row of rows) {
    const list = periodsByEntity.get(row.entityId) ?? [];
    list.push({ name: row.name, period: periodOf(row, mode) });
    periodsByEntity.set(row.entityId, list);
  }

  return events.map((event) => {
    const at = eventExtent(event, mode)?.start ?? null;
    return {
      ...event,
      entities: event.entities.map((link) => {
        const names = periodsByEntity.get(link.entity.id);
        const applied = at !== null && names ? nameAt(names, at) : null;
        return {
          ...link,
          entity: {
            ...link.entity,
            displayName:
              applied !== null && applied !== link.entity.name ? applied : null,
          },
        };
      }),
    };
  });
}

// ── Writes ────────────────────────────────────────────────────────────────

/** Row data for one name, without its entity. */
export interface NameRowData {
  /** The id the request sent; writeNames checks it belongs to the entity. */
  requestedId?: string;
  name: string;
  /** The slug form of the name, for address lookups. */
  slug: string;
  position: number;
  secret: boolean;
  startEventId: string | null;
  startDate: string | null;
  startDateValue: number | null;
  endEventId: string | null;
  endDate: string | null;
  endDateValue: number | null;
}

interface CheckedBound {
  eventId: string | null;
  date: string | null;
  dateValue: number | null;
  position: number;
}

function invalid(message: string): never {
  throw new BadRequestException(message);
}

/**
 * Checks a list of names for an entity called `mainName` and returns the
 * rows to store, in order. Throws BadRequestException naming the first
 * problem.
 */
export async function prepareNames(
  db: Tx,
  projectId: string,
  mainName: string,
  inputs: readonly EntityNameInput[],
): Promise<NameRowData[]> {
  if (inputs.length > MAX_ENTITY_NAMES) {
    invalid(`An entity can have at most ${MAX_ENTITY_NAMES} other names.`);
  }
  const project = await db.project.findUniqueOrThrow({
    where: { id: projectId },
    select: {
      timelineMode: true,
      timelineLabelPrefix: true,
      timelineLabelSuffix: true,
      timelineBeforeZeroPrefix: true,
      timelineBeforeZeroSuffix: true,
      timelineZeroSide: true,
    },
  });
  const mode = timelineMode(project.timelineMode);
  const labels = calendarLabels(project);

  const eventIds = [
    ...new Set(
      inputs
        .flatMap((n) => [n.start?.eventId, n.end?.eventId])
        .filter((id): id is string => typeof id === "string"),
    ),
  ];
  const events = eventIds.length
    ? await db.timelineEvent.findMany({
        where: { projectId, id: { in: eventIds } },
        select: eventDatesSelect,
      })
    : [];
  const eventsById = new Map(events.map((e) => [e.id, e]));

  const mainKey = referenceKey(mainName);
  const seen = new Set<string>();
  return inputs.map((input, position) => {
    const name = typeof input.name === "string" ? input.name.trim() : "";
    if (!name) invalid("Each other name needs text.");
    if (name.length > MAX_NAME_LENGTH) {
      invalid(
        `The other name "${name.slice(0, 40)}..." is longer than ${MAX_NAME_LENGTH} characters.`,
      );
    }
    if (!isReferenceSafeName(name)) {
      invalid(referenceSafeNameMessage(`The other name "${name}"`));
    }
    const key = referenceKey(name);
    if (key === mainKey) {
      invalid(`"${name}" is already this entity's main name.`);
    }
    if (seen.has(key)) {
      invalid(`"${name}" is listed twice. Each other name must be different.`);
    }
    seen.add(key);

    const check = (
      bound: EntityNameBoundInput | null | undefined,
      side: Side,
    ) => checkBound(bound, side, name, mode, labels, eventsById);
    const start = check(input.start, "start");
    const end = check(input.end, "end");
    if (start && end && end.position < start.position) {
      invalid(`The period of "${name}" ends before it starts.`);
    }
    return {
      ...(typeof input.id === "string" && { requestedId: input.id }),
      name,
      slug: slugify(name),
      position,
      secret: input.secret === true,
      startEventId: start?.eventId ?? null,
      startDate: start?.date ?? null,
      startDateValue: start?.dateValue ?? null,
      endEventId: end?.eventId ?? null,
      endDate: end?.date ?? null,
      endDateValue: end?.dateValue ?? null,
    };
  });
}

function checkBound(
  bound: EntityNameBoundInput | null | undefined,
  side: Side,
  name: string,
  mode: TimelineMode,
  labels: CalendarLabels,
  eventsById: Map<string, BoundEvent>,
): CheckedBound | null {
  if (!bound) return null;
  const which = `The ${side} of "${name}"`;
  const eventId = bound.eventId ?? null;
  const date =
    typeof bound.date === "string" ? bound.date.trim() || null : null;
  const dateValue = bound.dateValue ?? null;
  if (eventId === null && date === null && dateValue === null) return null;
  if (eventId !== null && (date !== null || dateValue !== null)) {
    invalid(`${which} is either an event (eventId) or a date, not both.`);
  }

  if (eventId !== null) {
    const event = eventsById.get(eventId);
    if (!event) invalid(`${which} names an event that is not in this world.`);
    const extent = eventExtent(event, mode);
    if (!extent) {
      invalid(
        `${which} is the event "${event.name}", which has no date on this timeline.`,
      );
    }
    return {
      eventId,
      date: null,
      dateValue: null,
      position: side === "start" ? extent.start : extent.end,
    };
  }

  if (mode === "custom") {
    if (dateValue === null || !Number.isFinite(dateValue)) {
      invalid(
        `${which} needs a dateValue, because this world uses a custom calendar.`,
      );
    }
    return {
      eventId: null,
      date: date ?? customDateLabel(dateValue, labels),
      dateValue,
      position: dateValue,
    };
  }
  const ms = date === null ? null : parseIsoDate(date);
  if (ms === null) {
    invalid(
      `${which} needs an ISO date (YYYY-MM-DD), because this world uses the standard calendar.`,
    );
  }
  return { eventId: null, date, dateValue: null, position: msToEraYear(ms) };
}

/**
 * Makes these rows an entity's other names. A name that matches a stored one,
 * ignoring case and spacing, updates that row and keeps its id, so the
 * history of an event delete can still find it; the other stored names are
 * deleted and the rest created.
 *
 * A bound an event delete left as a date keeps the event it lost (its
 * detached event id) while the save leaves it at the same place: the same
 * value in a custom calendar, the same day in a standard one, however the
 * date is written. Moving it, opening it, or linking it to an event clears
 * the marker, so undoing the event's delete leaves it alone.
 */
export async function writeNames(
  db: Tx,
  entityId: string,
  names: readonly NameRowData[],
): Promise<void> {
  const stored = await db.entityName.findMany({
    where: { entityId },
    select: {
      id: true,
      name: true,
      startEventId: true,
      startDate: true,
      startDateValue: true,
      startDetachedEventId: true,
      endEventId: true,
      endDate: true,
      endDateValue: true,
      endDetachedEventId: true,
    },
  });
  // A name sent with the id of one of the entity's names updates that row,
  // even when renamed; the others take over the unclaimed row with the same
  // text. An id the entity doesn't have is ignored.
  const storedById = new Map(stored.map((row) => [row.id, row]));
  const claimed = new Set<string>();
  const byId = names.map((name) => {
    const row = name.requestedId ? storedById.get(name.requestedId) : undefined;
    if (!row) return undefined;
    if (claimed.has(row.id)) {
      throw new BadRequestException(`Two names share the id of "${row.name}".`);
    }
    claimed.add(row.id);
    return row;
  });
  const unclaimedByKey = new Map(
    stored
      .filter((row) => !claimed.has(row.id))
      .map((row) => [referenceKey(row.name), row]),
  );
  const mode = stored.some(
    (row) => row.startDetachedEventId || row.endDetachedEventId,
  )
    ? timelineMode(
        (
          await db.entity.findUniqueOrThrow({
            where: { id: entityId },
            select: { project: { select: { timelineMode: true } } },
          })
        ).project.timelineMode,
      )
    : "standard";

  await writeOwnedRows(
    db.entityName,
    entityId,
    // eslint-disable-next-line @typescript-eslint/no-unused-vars -- requestedId is matched above, not stored
    names.map(({ requestedId, ...name }, index) => {
      const key = referenceKey(name.name);
      const before = byId[index] ?? unclaimedByKey.get(key);
      if (!byId[index]) unclaimedByKey.delete(key);
      return {
        ...name,
        id: before?.id,
        startDetachedEventId: keptDetachment(
          mode,
          before && {
            marker: before.startDetachedEventId,
            eventId: before.startEventId,
            date: before.startDate,
            dateValue: before.startDateValue,
          },
          {
            eventId: name.startEventId,
            date: name.startDate,
            dateValue: name.startDateValue,
          },
        ),
        endDetachedEventId: keptDetachment(
          mode,
          before && {
            marker: before.endDetachedEventId,
            eventId: before.endEventId,
            date: before.endDate,
            dateValue: before.endDateValue,
          },
          {
            eventId: name.endEventId,
            date: name.endDate,
            dateValue: name.endDateValue,
          },
        ),
      };
    }),
  );
}

/** The detached event id a saved bound keeps (see writeNames), or null. */
function keptDetachment(
  mode: TimelineMode,
  before:
    | {
        marker: string | null;
        eventId: string | null;
        date: string | null;
        dateValue: number | null;
      }
    | undefined,
  after: {
    eventId: string | null;
    date: string | null;
    dateValue: number | null;
  },
): string | null {
  // A marker counts only on a bound that is still unlinked; one left on a
  // linked bound (by an older release) is dropped here.
  if (!before?.marker || before.eventId !== null || after.eventId !== null) {
    return null;
  }
  if (mode === "custom") {
    return before.dateValue !== null && before.dateValue === after.dateValue
      ? before.marker
      : null;
  }
  const was = before.date === null ? null : parseIsoDate(before.date);
  const now = after.date === null ? null : parseIsoDate(after.date);
  return was !== null && was === now ? before.marker : null;
}

/**
 * Rejects a main name that matches one of the entity's other names. Used
 * when only the main name changes; prepareNames covers writes that send the
 * names too.
 */
export function assertMainNameNotAnOtherName(
  mainName: string,
  otherNames: readonly { name: string }[],
): void {
  const key = referenceKey(mainName);
  const clash = otherNames.find((n) => referenceKey(n.name) === key);
  if (clash) {
    invalid(
      `"${mainName.trim()}" is already one of this entity's other names. Remove it from the other names in the same change.`,
    );
  }
}
