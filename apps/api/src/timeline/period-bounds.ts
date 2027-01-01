import { BadRequestException } from "@nestjs/common";
import { endsBeforeStart, type Moment, type Period } from "@loreum/references";
import type { EntityNameBound, EntityNameBoundInput } from "@loreum/types";
import type { Tx } from "../audit/record-snapshot";
import {
  dateMoment,
  eventDatesSelect,
  eventMoments,
  parseIsoDate,
  shownWritten,
  startOf,
  endOf,
  storedDateLabel,
  type EventDates,
  type StatusCalendar,
  type StoredDate,
} from "./era-calendar";
import { requestedBoundDate } from "./requested-date";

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
  ...eventDatesSelect,
} as const;

/** One end of a stored period, as read from its row. */
export interface StoredBound extends StoredDate {
  event: BoundEvent | null;
  /** The event an event delete detached this end from, if it still applies. */
  detachedEventId: string | null;
}

/** One end of a period that passed checkBound, in the form to store. */
export interface CheckedBound extends StoredDate {
  eventId: string | null;
  at: Moment;
}

/** Both ends of a period; null for an open one. */
export interface PeriodMoments {
  start: Moment | null;
  end: Moment | null;
}

/**
 * A period in positions: from the first day its start can be to the last day
 * its end can be.
 */
export function periodPositions({ start, end }: PeriodMoments): Period {
  return { start: start?.first ?? null, end: end?.last ?? null };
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
    const own = endOf(bound.event);
    const date =
      side === "end" && bound.event.endDate ? own : startOf(bound.event);
    return {
      eventId: bound.event.id,
      eventName: bound.event.name,
      eventDate: date.date,
      eventDateWritten: shownWritten(date, calendar),
      date: null,
      dateValue: null,
      dateWritten: null,
    };
  }
  if (bound.date === null && bound.dateValue === null) return null;
  return {
    eventId: null,
    eventName: null,
    eventDate: null,
    eventDateWritten: null,
    date: storedDateLabel(bound, calendar),
    dateValue: bound.dateValue,
    dateWritten: shownWritten(bound, calendar),
  };
}

/**
 * When one end of a period is, null when the end is open, or undefined when it
 * can't be placed in this calendar (a standard-calendar date that is not ISO,
 * or a custom-calendar end without a value). An event end starts a period
 * where the event starts and ends it where the event ends.
 */
export function boundMoment(
  bound: StoredBound,
  side: BoundSide,
  calendar: Pick<StatusCalendar, "mode" | "months">,
): Moment | null | undefined {
  if (bound.event) return eventMoments(bound.event, calendar)?.[side];
  if (bound.date === null && bound.dateValue === null) return null;
  return dateMoment(bound, calendar) ?? undefined;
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
  calendar: StatusCalendar,
  eventsById: Map<string, BoundEvent>,
  stored: StoredDate | null,
): CheckedBound | null {
  if (!bound) return null;
  const which = `The ${side} of ${subject}`;
  const eventId = bound.eventId ?? null;
  const date = requestedBoundDate(bound, stored, calendar, which);
  if (eventId === null && date === null) return null;
  if (eventId !== null && date !== null) {
    invalid(`${which} is either an event (eventId) or a date, not both.`);
  }

  if (eventId !== null) {
    const event = eventsById.get(eventId);
    if (!event) invalid(`${which} names an event that is not in this world.`);
    const moments = eventMoments(event, calendar);
    if (!moments) {
      invalid(
        `${which} is the event "${event.name}", which has no date on this timeline.`,
      );
    }
    return {
      eventId,
      date: null,
      dateValue: null,
      dateWritten: null,
      at: moments[side],
    };
  }
  return { eventId: null, ...date!, at: dateMoment(date!, calendar)! };
}

/** Refuses a period that ends before it starts. An open side never does. */
export function assertPeriodOrder(
  start: Moment | null,
  end: Moment | null,
  subject: string,
): void {
  if (start && end && endsBeforeStart(start, end)) {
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
  { mode }: Pick<StatusCalendar, "mode">,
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
