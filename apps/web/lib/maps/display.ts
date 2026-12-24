import { storedMapChoice } from "./stored-choice";

/** What a map draws besides its pins; the reader's choice, kept per map. */
export interface MapDisplay {
  /** Roads drawn between places. */
  routes: boolean;
  /** Journeys' routes and the travelers moving along them. */
  journeys: boolean;
  /** The names beside pins. */
  placeNames: boolean;
  /** The travelers listed under pins and on the road. */
  peopleNames: boolean;
}

export const DEFAULT_MAP_DISPLAY: MapDisplay = {
  routes: true,
  journeys: true,
  placeNames: true,
  peopleNames: true,
};

/**
 * The choices in stored text. A choice that is missing or isn't a boolean,
 * or text that isn't JSON, takes the default.
 */
export function parseDisplay(stored: string | null): MapDisplay {
  let parsed: unknown = null;
  try {
    parsed = stored === null ? null : JSON.parse(stored);
  } catch {
    // Unreadable text shows everything.
  }
  const choice = (key: keyof MapDisplay): boolean => {
    const value =
      typeof parsed === "object" && parsed !== null
        ? Object.getOwnPropertyDescriptor(parsed, key)?.value
        : undefined;
    return typeof value === "boolean" ? value : DEFAULT_MAP_DISPLAY[key];
  };
  return {
    routes: choice("routes"),
    journeys: choice("journeys"),
    placeNames: choice("placeNames"),
    peopleNames: choice("peopleNames"),
  };
}

/** What the reader chose to show on a map (see storedMapChoice). */
export const useMapDisplay = storedMapChoice(
  "loreum.map-display.",
  parseDisplay,
  DEFAULT_MAP_DISPLAY,
);
