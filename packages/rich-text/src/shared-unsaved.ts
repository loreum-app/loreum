import {
  ContentType,
  Item,
  XmlText,
  createID,
  createRelativePositionFromTypeIndex,
  decodeStateVector,
  encodeStateVector,
  getItem,
  getState,
  type AbstractStruct,
  type Doc,
  type ID,
} from "yjs";

/*
 * What authors changed in a text since the state that a write starts from.
 */

export interface Unsaved {
  /** The document that authors have open. */
  live: Doc;
  /** What the stored state has of each client. */
  stored: Map<number, number>;
}

/** What `live` has that `stored` lacks. Call it before `stored` is changed. */
export function unsavedIn(live: Doc, stored: Doc): Unsaved {
  return { live, stored: decodeStateVector(encodeStateVector(stored)) };
}

function structAt(doc: Doc, id: ID): AbstractStruct | null {
  const { store } = doc;
  return id.clock < getState(store, id.client) ? getItem(store, id) : null;
}

/**
 * How many characters authors typed and deleted in `text` before and after
 * `place`. A text that the live document doesn't have was changed by nobody.
 */
export function unsavedAround(
  { live, stored }: Unsaved,
  text: XmlText,
  place: number,
): { before: number; after: number } {
  const changes = { before: 0, after: 0 };
  const found = text._item && structAt(live, text._item.id);
  if (
    !(found instanceof Item) ||
    !(found.content instanceof ContentType) ||
    !(found.content.type instanceof XmlText)
  )
    return changes;

  let index = 0;
  for (let item = text._start; item; item = item.right) {
    if (item.deleted || !item.countable) continue;
    for (let at = 0; at < item.length;) {
      const { client, clock } = item.id;
      const struct = structAt(live, createID(client, clock + at));
      // The state and the live document may hold it in pieces of other sizes.
      const end = struct
        ? Math.min(item.length, struct.id.clock + struct.length - clock)
        : item.length;
      if (struct?.deleted)
        for (let i = at; i < end; i++)
          changes[index + i < place ? "before" : "after"]++;
      at = end;
    }
    index += item.length;
  }

  const next = createRelativePositionFromTypeIndex(text, place).item;
  let side: "before" | "after" = "before";
  for (let item = found.content.type._start; item; item = item.right) {
    const { client, clock } = item.id;
    const known = Math.min(
      item.length,
      Math.max(0, (stored.get(client) ?? 0) - clock),
    );
    if (
      next?.client === client &&
      next.clock >= clock &&
      next.clock < clock + item.length
    )
      side = "after";
    if (!item.deleted && item.countable) changes[side] += item.length - known;
  }
  return changes;
}
