export type FamilyView = "tree" | "list";

export interface FamilyAddress {
  /** The slug of the person at the center. */
  person: string | null;
  /** Null when the address leaves the view to the size of the window. */
  view: FamilyView | null;
}

/** Reads `?person=<slug>&view=list` from an address's query. */
export function parseFamilyAddress(search: string): FamilyAddress {
  const params = new URLSearchParams(search);
  const view = params.get("view");
  return {
    person: params.get("person") || null,
    view: view === "tree" || view === "list" ? view : null,
  };
}

const listeners = new Set<() => void>();

/** For useSyncExternalStore with readFamilyQuery. */
export function subscribeToFamilyQuery(onChange: () => void): () => void {
  listeners.add(onChange);
  window.addEventListener("popstate", onChange);
  return () => {
    listeners.delete(onChange);
    window.removeEventListener("popstate", onChange);
  };
}

export const readFamilyQuery = () => window.location.search;

/**
 * Changes the address without loading the page. Another person at the center
 * is a step that Back returns from; another view isn't.
 */
export function writeFamilyAddress(change: {
  person?: string;
  view?: FamilyView;
}) {
  const params = new URLSearchParams(window.location.search);
  if (change.person !== undefined) params.set("person", change.person);
  if (change.view !== undefined) params.set("view", change.view);
  const address = `${window.location.pathname}?${params}`;
  if (change.person !== undefined) {
    window.history.pushState(null, "", address);
  } else {
    window.history.replaceState(null, "", address);
  }
  for (const listener of listeners) listener();
}
