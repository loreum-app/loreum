import { useCallback, useSyncExternalStore } from "react";

/*
 * Whether a writer has hidden a plotline's guidance, remembered in this
 * browser for each plotline.
 */

const storageKey = (plotlineId: string) =>
  `loreum.plot-guidance-hidden.${plotlineId}`;

const listeners = new Set<() => void>();

/** Choices made while storage is turned off, which last until a reload. */
const unstored = new Map<string, boolean>();

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  window.addEventListener("storage", listener);
  return () => {
    listeners.delete(listener);
    window.removeEventListener("storage", listener);
  };
}

function isHidden(plotlineId: string): boolean {
  const choice = unstored.get(plotlineId);
  if (choice !== undefined) return choice;
  try {
    return window.localStorage.getItem(storageKey(plotlineId)) !== null;
  } catch {
    return false;
  }
}

/** Whether the guidance is hidden, and a setter that saves the choice. */
export function useGuidanceHidden(
  plotlineId: string,
): [boolean, (hidden: boolean) => void] {
  const hidden = useSyncExternalStore(
    subscribe,
    () => isHidden(plotlineId),
    () => false,
  );
  const setHidden = useCallback(
    (next: boolean) => {
      try {
        const key = storageKey(plotlineId);
        if (next) window.localStorage.setItem(key, "1");
        else window.localStorage.removeItem(key);
        unstored.delete(plotlineId);
      } catch {
        unstored.set(plotlineId, next);
      }
      for (const listener of listeners) listener();
    },
    [plotlineId],
  );
  return [hidden, setHidden];
}
