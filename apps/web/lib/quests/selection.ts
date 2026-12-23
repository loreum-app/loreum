import { samePath, type PathKey } from "./flow";

/** What the panel beside the flowchart shows. */
export type Selection =
  | { kind: "none" }
  | { kind: "cards"; ids: string[]; openPath: PathKey | null }
  /** One path, picked by its line. Delete disconnects it. */
  | { kind: "path"; path: PathKey }
  | { kind: "details" };

export const NOTHING_SELECTED: Selection = { kind: "none" };

/** Selects cards. The open path stays while the same cards are selected. */
export function selectCards(current: Selection, ids: string[]): Selection {
  // The flowchart also reports that no card is selected when a line is.
  if (ids.length === 0) {
    return current.kind === "cards" ? NOTHING_SELECTED : current;
  }
  if (
    current.kind === "cards" &&
    current.ids.length === ids.length &&
    ids.every((id) => current.ids.includes(id))
  ) {
    return current;
  }
  return { kind: "cards", ids, openPath: null };
}

/** Selects or unselects single cards, leaving the others as they are. */
export function toggleCards(
  current: Selection,
  changes: { id: string; selected: boolean }[],
): Selection {
  const ids = new Set(current.kind === "cards" ? current.ids : []);
  for (const { id, selected } of changes) {
    if (selected) ids.add(id);
    else ids.delete(id);
  }
  return selectCards(current, [...ids]);
}

/** Opens a path's fields in its card's panel. */
export function openPath({ nodeId, key }: PathKey): Selection {
  return { kind: "cards", ids: [nodeId], openPath: { nodeId, key } };
}

/** The path whose fields are open and whose line is highlighted. */
export function openPathOf(selection: Selection): PathKey | null {
  if (selection.kind === "path") return selection.path;
  return selection.kind === "cards" ? selection.openPath : null;
}

/** Selects the path's line, unless it already is. */
export function selectPath(current: Selection, path: PathKey): Selection {
  return current.kind === "path" && samePath(current.path, path)
    ? current
    : { kind: "path", path };
}
