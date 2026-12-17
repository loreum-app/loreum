import { useCallback, useSyncExternalStore } from "react";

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

const DISPLAY_KEY = (mapId: string) => `loreum.map-display.${mapId}`;

/** The stored text, or null when there is none or storage is turned off. */
function readStored(mapId: string): string | null {
  try {
    return window.localStorage.getItem(DISPLAY_KEY(mapId));
  } catch {
    return null;
  }
}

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

const listeners = new Set<() => void>();

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  window.addEventListener("storage", listener);
  return () => {
    listeners.delete(listener);
    window.removeEventListener("storage", listener);
  };
}

// useSyncExternalStore compares snapshots by identity, so the parsed
// choices are kept until the stored text changes.
let cached: { mapId: string; stored: string | null; display: MapDisplay } = {
  mapId: "",
  stored: null,
  display: DEFAULT_MAP_DISPLAY,
};

function snapshot(mapId: string): MapDisplay {
  const stored = readStored(mapId);
  if (cached.mapId !== mapId || cached.stored !== stored) {
    cached = { mapId, stored, display: parseDisplay(stored) };
  }
  return cached.display;
}

/**
 * What the reader chose to show on a map, remembered in this browser, and a
 * setter that saves a new choice. The server renders the defaults, and the
 * browser then applies the stored choice. When storage is turned off the
 * choice holds until the page is left.
 */
export function useMapDisplay(
  mapId: string,
): [MapDisplay, (display: MapDisplay) => void] {
  const display = useSyncExternalStore(
    subscribe,
    () => snapshot(mapId),
    () => DEFAULT_MAP_DISPLAY,
  );
  const setDisplay = useCallback(
    (next: MapDisplay) => {
      try {
        window.localStorage.setItem(DISPLAY_KEY(mapId), JSON.stringify(next));
      } catch {
        // Storage is turned off: the cache keeps the choice for this page.
      }
      // Without storage the stored text stays null, so the snapshot keeps
      // returning this choice until the map changes.
      cached = { mapId, stored: readStored(mapId), display: next };
      for (const listener of listeners) listener();
    },
    [mapId],
  );
  return [display, setDisplay];
}
