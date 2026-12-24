import { useCallback, useSyncExternalStore } from "react";

/**
 * A reader's choice about each map, kept in this browser only. Returns a hook
 * that reads one map's choice and a setter that saves a new one. The server
 * renders `fallback`, and the browser then applies the stored choice. When
 * storage is turned off, a choice holds until the page is left.
 *
 * `parse` reads stored text, which can be missing, from an older release, or
 * not JSON, and gives the fallback for whatever it can't read.
 */
export function storedMapChoice<Choice>(
  prefix: string,
  parse: (stored: string | null) => Choice,
  fallback: Choice,
): (mapId: string) => [Choice, (choice: Choice) => void] {
  const listeners = new Set<() => void>();
  // useSyncExternalStore compares snapshots by identity, so the parsed choice
  // is kept until the stored text changes.
  let cached: { mapId: string; stored: string | null; choice: Choice } | null =
    null;

  const readStored = (mapId: string): string | null => {
    try {
      return window.localStorage.getItem(prefix + mapId);
    } catch {
      return null;
    }
  };
  const snapshot = (mapId: string): Choice => {
    const stored = readStored(mapId);
    if (cached?.mapId !== mapId || cached.stored !== stored) {
      cached = { mapId, stored, choice: parse(stored) };
    }
    return cached.choice;
  };
  const subscribe = (listener: () => void) => {
    listeners.add(listener);
    window.addEventListener("storage", listener);
    return () => {
      listeners.delete(listener);
      window.removeEventListener("storage", listener);
    };
  };

  return function useStoredMapChoice(mapId) {
    const choice = useSyncExternalStore(
      subscribe,
      () => snapshot(mapId),
      () => fallback,
    );
    const setChoice = useCallback(
      (next: Choice) => {
        try {
          window.localStorage.setItem(prefix + mapId, JSON.stringify(next));
        } catch {
          // Storage is turned off: the cache keeps the choice for this page.
        }
        // Without storage the stored text stays null, so the snapshot keeps
        // returning this choice until the map changes.
        cached = { mapId, stored: readStored(mapId), choice: next };
        for (const listener of listeners) listener();
      },
      [mapId],
    );
    return [choice, setChoice];
  };
}
