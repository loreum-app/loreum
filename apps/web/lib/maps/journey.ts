import type { GalaxyCalendar, RecordJourneyRequest } from "@loreum/types";
import { chartCalendar } from "@/lib/timeline-chart/calendar";
import { formatIsoDate, roundCustomValue } from "@/lib/timeline-dates";
import {
  dateAt,
  dateLabel,
  daysBetween,
  monthsOf,
  shiftedDate,
  writtenDate,
  type DateCalendar,
  type WorldDate,
} from "@/lib/world-dates";
import { departureAt, whereaboutsAt } from "@loreum/references";
import type { MapModel } from "./model";

/*
 * The rules of the journey form. Dates are chart values (see
 * lib/world-dates): local midnight in epoch milliseconds in a standard
 * calendar and years in a custom one. Lengths are whole days in a calendar
 * with months, and otherwise in the world's own values. ./time converts dates
 * to and from map positions.
 */

/** Where the travelers set out from, or why the form can't tell. */
export interface JourneyStart {
  /** The one place every placed traveler is at; null when there is none. */
  fromPlaceId: string | null;
  /** One line per traveler who stops the journey, naming where they are. */
  problems: string[];
}

/**
 * Where a party is when it leaves at `at` (a map position), by the rule the
 * API also applies (departureAt in @loreum/references). The problems say
 * who is where, so the author can record separate journeys.
 */
export function journeyStart(
  model: MapModel,
  travelerIds: readonly string[],
  at: number,
): JourneyStart {
  const placeName = (id: string) => model.placesById.get(id)?.name ?? id;
  const name = (id: string) => model.travelersById.get(id)?.name ?? id;
  const departure = departureAt(model.counted, model.lives, travelerIds, at);
  return {
    fromPlaceId: departure.fromLocationId,
    problems: departure.problems.map((problem) => {
      switch (problem.kind) {
        case "dead":
          return `${name(problem.entityId)} is dead by then.`;
        case "on the way":
          return `${name(problem.entityId)} is on the way to ${placeName(problem.toLocationId)}.`;
        case "apart":
          return `${problem.entityIds.map(name).join(", ")} ${problem.entityIds.length === 1 ? "is" : "are"} at ${placeName(problem.locationId)}.`;
      }
    }),
  };
}

/** Who can join a journey leaving a place at a time. */
export interface TravelersAtPlace {
  /** Ids of travelers at the place then. */
  here: string[];
  /** Ids of travelers with no place yet; the journey gives them their first. */
  unplaced: string[];
}

/**
 * Splits `candidateIds` into those at `placeId` at `at` (a map position) and
 * those with no place yet, in the order given. Anyone elsewhere, on the way,
 * or dead can't leave from there, so they are in neither list.
 */
export function travelersAt(
  model: MapModel,
  candidateIds: readonly string[],
  placeId: string,
  at: number,
): TravelersAtPlace {
  const here: string[] = [];
  const unplaced: string[] = [];
  for (const id of candidateIds) {
    const where = whereaboutsAt(model.counted, model.lives, id, at);
    if (where.kind === "at" && where.locationId === placeId) here.push(id);
    else if (where.kind === "nowhere") unplaced.push(id);
  }
  return { here, unplaced };
}

/**
 * When a journey of `length` that leaves on `leaves` arrives, as exact as the
 * day it leaves: ten days after "Frostfall 1182" is a month.
 */
export function arrivalAfter(
  leaves: WorldDate,
  length: number,
  calendar: DateCalendar,
): WorldDate {
  if (!monthsOf(calendar)) {
    return { value: roundCustomValue(leaves.value + length), written: null };
  }
  const written = writtenDate(leaves, calendar);
  const days = Math.round(length);
  const firstDay = dateAt(leaves.value, "day", calendar);
  const arrival = shiftedDate(firstDay, days, "day", calendar) ?? firstDay;
  if (written?.precision === "day") return arrival;
  if (written?.precision === "part") {
    return dateAt(arrival.value, "month", calendar);
  }
  // A plain number between whole years is where a day is.
  if (!written && !Number.isInteger(leaves.value)) return arrival;
  return dateAt(arrival.value, "year", calendar);
}

/** How long a journey between two chart values takes. */
export function lengthBetween(
  leaves: number,
  arrives: number,
  calendar: DateCalendar,
): number {
  return (
    daysBetween(leaves, arrives, calendar) ?? roundCustomValue(arrives - leaves)
  );
}

/**
 * The length a journey of `distance` takes at `pace` (distance per day, or
 * per calendar unit): whole days, at least one, in a calendar with months, and
 * two decimal places in a world that counts in plain numbers. Null without a positive pace.
 */
export function suggestedLength(
  distance: number,
  pace: number,
  calendar: DateCalendar,
): number | null {
  if (!(pace > 0) || !Number.isFinite(distance)) return null;
  const length = distance / pace;
  return monthsOf(calendar)
    ? Math.max(1, Math.ceil(length))
    : Math.round(length * 100) / 100;
}

/** A journey's dates as the API takes them, in the world's calendar. */
export function journeyDates(
  leaves: WorldDate,
  arrives: WorldDate,
  calendar: GalaxyCalendar,
): Pick<
  RecordJourneyRequest,
  | "date"
  | "endDate"
  | "dateValue"
  | "endDateValue"
  | "dateWritten"
  | "endDateWritten"
> {
  const dates = chartCalendar(calendar);
  return {
    ...(dates.mode === "standard"
      ? {
          date: formatIsoDate(leaves.value),
          endDate: formatIsoDate(arrives.value),
        }
      : {
          date: dateLabel(leaves, dates),
          dateValue: leaves.value,
          endDateValue: arrives.value,
        }),
    ...(leaves.written && { dateWritten: leaves.written }),
    ...(arrives.written && { endDateWritten: arrives.written }),
  };
}

const PACE_KEY = (mapId: string) => `loreum.map-pace.${mapId}`;

/** The travel pace the author last used on a map, from this browser. */
export function loadPace(mapId: string): number | null {
  try {
    const stored = Number(window.localStorage.getItem(PACE_KEY(mapId)));
    return stored > 0 ? stored : null;
  } catch {
    // Storage can be turned off; the form then starts without a pace.
    return null;
  }
}

export function savePace(mapId: string, pace: number): void {
  try {
    window.localStorage.setItem(PACE_KEY(mapId), String(pace));
  } catch {
    // Remembering the pace is a convenience; the journey saves without it.
  }
}
