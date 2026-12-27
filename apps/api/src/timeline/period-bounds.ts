import { BadRequestException } from "@nestjs/common";
import type { EntityNameBound, EntityNameBoundInput } from "@loreum/types";
import type { Tx } from "../audit/record-snapshot";
import { dateLabel, type StatusCalendar } from "../entities/entity-statuses";
import {
  type CalendarLabels,
  customDateLabel,
  eventExtent,
  msToEraYear,
  parseIsoDate,
  type EventDates,
  type TimelineMode,
} from "./era-calendar";

/*
 * One end of a period: a timeline event of the same world, a date in the
 * world's calendar format, or open. Other names and relationships share
 * these rules.
 */

export type BoundSide = "start" | "end";

export interface BoundEvent extends EventDates {
  id: string;
  name: string;
}

export const boundEventSelect = {
  id: true,
  name: true,
  date: true,
  dateValue: true,
  endDate: true,
  endDateValue: true,
} as const;

/** One end of a stored period, as read from its row. */
export interface StoredBound {
  event: BoundEvent | null;
  date: string | null;
  dateValue: number | null;
  /** The event an event delete detached this end from, if it still applies. */
  detachedEventId: string | null;
}

/** One end of a period that passed checkBound, in the form to store. */
export interface CheckedBound {
  eventId: string | null;
  date: string | null;
  dateValue: number | null;
  position: number;
}

/** A period's start or end that a write refused. */
export class InvalidPeriod extends BadRequestException {}

function invalid(message: string): never {
  throw new InvalidPeriod(message);
}

/**
 * The API's shape of one end of a stored period, null when the end is open. A
 * date in a custom calendar is labelled with the world's current labels.
 */
export function boundView(
  bound: StoredBound,
  side: BoundSide,
  calendar: StatusCalendar,
): EntityNameBound | null {
  if (bound.event) {
    return {
      eventId: bound.event.id,
      eventName: bound.event.name,
      eventDate:
        side === "end" && bound.event.endDate
          ? bound.event.endDate
          : bound.event.date,
      date: null,
      dateValue: null,
    };
  }
  if (bound.date === null && bound.dateValue === null) return null;
  return {
    eventId: null,
    eventName: null,
    eventDate: null,
    date: dateLabel(bound.date, bound.dateValue, calendar),
    dateValue: bound.dateValue,
  };
}

/**
 * The position of one end of a period, null when the end is open, or
 * undefined when it can't be placed in this calendar (a standard-calendar
 * date that is not ISO, or a custom-calendar end without a value). An event
 * end starts a period where the event starts and ends it where the event
 * ends.
 */
export function boundPosition(
  bound: StoredBound,
  side: BoundSide,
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

/**
 * Checks one end of a period from a request. `subject` names what the period
 * belongs to and completes the sentences of the errors, for example
 * `"Darth Vader"`. Returns null for an open end and throws
 * BadRequestException naming the first problem otherwise.
 */
export function checkBound(
  bound: EntityNameBoundInput | null | undefined,
  side: BoundSide,
  subject: string,
  mode: TimelineMode,
  labels: CalendarLabels,
  eventsById: Map<string, BoundEvent>,
): CheckedBound | null {
  if (!bound) return null;
  const which = `The ${side} of ${subject}`;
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

/** Refuses a period that ends before it starts. An open side never does. */
export function assertPeriodOrder(
  start: CheckedBound | null,
  end: CheckedBound | null,
  subject: string,
): void {
  if (start && end && end.position < start.position) {
    invalid(`The period of ${subject} ends before it starts.`);
  }
}

/** The events the inputs' bounds name, from this world, by id. */
export async function loadBoundEvents(
  db: Tx,
  projectId: string,
  inputs: readonly (EntityNameBoundInput | null | undefined)[],
): Promise<Map<string, BoundEvent>> {
  const eventIds = [
    ...new Set(
      inputs
        .map((bound) => bound?.eventId)
        .filter((id): id is string => typeof id === "string"),
    ),
  ];
  const events = eventIds.length
    ? await db.timelineEvent.findMany({
        where: { projectId, id: { in: eventIds } },
        select: boundEventSelect,
      })
    : [];
  return new Map(events.map((e) => [e.id, e]));
}

/**
 * The detached event id a saved bound keeps, or null. A bound an event delete
 * left as a date keeps the event it lost while the save leaves it at the same
 * place: the same value in a custom calendar, the same day in a standard one,
 * however the date is written.
 */
export function keptDetachment(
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
