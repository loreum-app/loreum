import type { GalaxyCalendar, RecordJourneyRequest } from "@loreum/types";
import {
  customDateLabel,
  eraYearToValue,
  formatIsoDate,
  parseIsoDate,
  roundCustomValue,
  shiftLocalDate,
} from "@/lib/timeline-dates";
import { valueToEraYear } from "@/lib/timeline-chart/calendar";
import { whereaboutsAt, type MapModel } from "./model";

/*
 * The rules of the journey form. Dates are chart values (see
 * lib/timeline-chart/calendar): local midnight in epoch milliseconds in a
 * standard calendar, where lengths are whole days, and the world's own
 * values in a custom one, where lengths are in those values.
 */

const DAY_MS = 24 * 60 * 60 * 1000;

type Mode = GalaxyCalendar["timelineMode"];

/** Where the travelers set out from, or why the form can't tell. */
export interface JourneyStart {
  /** The one place every placed traveler is at; null when there is none. */
  fromPlaceId: string | null;
  /** One line per traveler who stops the journey, naming where they are. */
  problems: string[];
}

/**
 * Where a party is when it leaves at `at` (a map position). Travelers with
 * no place yet join the others. Everyone else must be at one place: a
 * traveler who is dead, on the way somewhere, or at another place stops the
 * journey, and the problems say who is where so the author can record
 * separate journeys.
 */
export function journeyStart(
  model: MapModel,
  travelerIds: readonly string[],
  at: number,
): JourneyStart {
  const placeName = (id: string) => model.placesById.get(id)?.name ?? id;
  const name = (id: string) => model.travelersById.get(id)?.name ?? id;
  const byPlace = new Map<string, string[]>();
  const problems: string[] = [];
  for (const id of travelerIds) {
    const where = whereaboutsAt(model, id, at);
    if (where.kind === "dead") {
      problems.push(`${name(id)} is dead by then.`);
    } else if (where.kind === "on the way") {
      problems.push(
        `${name(id)} is on the way to ${placeName(where.toPlaceId)}.`,
      );
    } else if (where.kind === "at") {
      byPlace.set(where.placeId, [...(byPlace.get(where.placeId) ?? []), id]);
    }
  }
  if (byPlace.size > 1) {
    for (const [placeId, ids] of byPlace) {
      problems.push(
        `${ids.map(name).join(", ")} ${ids.length === 1 ? "is" : "are"} at ${placeName(placeId)}.`,
      );
    }
  }
  const [only] = byPlace.keys();
  return {
    fromPlaceId: problems.length === 0 && byPlace.size === 1 ? only! : null,
    problems,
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
    const where = whereaboutsAt(model, id, at);
    if (where.kind === "at" && where.placeId === placeId) here.push(id);
    else if (where.kind === "nowhere") unplaced.push(id);
  }
  return { here, unplaced };
}

/** The chart value for a map position, at the start of its day in a standard calendar. */
export function chartValueAt(position: number, mode: Mode): number {
  if (mode === "custom") return roundCustomValue(position);
  return parseIsoDate(formatIsoDate(eraYearToValue(position)))!;
}

/** The map position of a chart value. */
export function positionOf(value: number, mode: Mode): number {
  return mode === "custom" ? value : valueToEraYear(value);
}

/** When a journey of `length` that leaves at `leaves` arrives. */
export function arrivalAfter(
  leaves: number,
  length: number,
  mode: Mode,
): number {
  return mode === "custom"
    ? roundCustomValue(leaves + length)
    : shiftLocalDate(leaves, Math.round(length), "day");
}

/** How long a journey from `leaves` to `arrives` takes. */
export function lengthBetween(
  leaves: number,
  arrives: number,
  mode: Mode,
): number {
  return mode === "custom"
    ? roundCustomValue(arrives - leaves)
    : Math.round((arrives - leaves) / DAY_MS);
}

/**
 * The length a journey of `distance` takes at `pace` (distance per day, or
 * per calendar unit): whole days, at least one, in a standard calendar, and
 * two decimal places in a custom one. Null without a positive pace.
 */
export function suggestedLength(
  distance: number,
  pace: number,
  mode: Mode,
): number | null {
  if (!(pace > 0) || !Number.isFinite(distance)) return null;
  const length = distance / pace;
  return mode === "custom"
    ? Math.round(length * 100) / 100
    : Math.max(1, Math.ceil(length));
}

/** A journey's dates as the API takes them, in the world's calendar. */
export function journeyDates(
  leaves: number,
  arrives: number,
  calendar: GalaxyCalendar,
): Pick<
  RecordJourneyRequest,
  "date" | "endDate" | "dateValue" | "endDateValue"
> {
  if (calendar.timelineMode === "custom") {
    return {
      date: customDateLabel(leaves, calendar),
      dateValue: leaves,
      endDateValue: arrives,
    };
  }
  return { date: formatIsoDate(leaves), endDate: formatIsoDate(arrives) };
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
