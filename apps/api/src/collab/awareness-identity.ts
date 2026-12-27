import type { CollabAwarenessState } from "@loreum/types";
import type { Seat } from "./collab-socket";
import { isTextRoom } from "./room";

/**
 * Rewrites an awareness update so that a client speaks only for itself. Each
 * connection has one awareness client, whose state keeps only a cursor and
 * gets the person's identity from the server; states and removals of other
 * clients are dropped. `states` and `removed` are changed in place.
 */
export function enforceIdentity(
  seat: Seat,
  others: readonly Seat[],
  states: Map<number, Record<string, unknown>>,
  removed: Set<number>,
): void {
  for (const clientId of removed) {
    if (clientId !== seat.awarenessClient) removed.delete(clientId);
  }
  for (const [clientId, state] of states) {
    if (!speaksFor(seat, others, clientId)) {
      states.delete(clientId);
      continue;
    }
    const own: CollabAwarenessState = { user: seat.person! };
    if (isTextRoom(seat.room)) own.cursor = cursorOf(state.cursor);
    states.set(clientId, { ...own });
  }
}

/**
 * Whether the connection speaks for this client, claiming it if the
 * connection has none yet. A client keeps its id when it reconnects, so a
 * person takes it over from their own older connection, which the server may
 * not have found dead yet.
 */
function speaksFor(
  seat: Seat,
  others: readonly Seat[],
  clientId: number,
): boolean {
  if (seat.awarenessClient !== null) return seat.awarenessClient === clientId;
  const holder = others.find((other) => other.awarenessClient === clientId);
  if (holder) {
    if (holder.session.userId !== seat.session.userId) return false;
    holder.awarenessClient = null;
  }
  seat.awarenessClient = clientId;
  return true;
}

const MAX_TYPE_NAME = 100;

/** A cursor as y-prosemirror sends it, or null for anything else. */
function cursorOf(value: unknown): CollabAwarenessState["cursor"] {
  if (!isObject(value)) return null;
  const anchor = positionOf(value.anchor);
  const head = positionOf(value.head);
  return anchor && head ? { anchor, head } : null;
}

/** The fields of Yjs' relative position in JSON, checked one by one. */
function positionOf(value: unknown): object | null {
  if (!isObject(value)) return null;
  const type = idOf(value.type);
  const item = idOf(value.item);
  const { tname = null, assoc = 0 } = value;
  if (type === undefined || item === undefined) return null;
  if (
    tname !== null &&
    (typeof tname !== "string" || tname.length > MAX_TYPE_NAME)
  ) {
    return null;
  }
  if (!Number.isSafeInteger(assoc)) return null;
  return { type, tname, item, assoc };
}

/** An item's id, null for none, or undefined when it is malformed. */
function idOf(
  value: unknown,
): { client: number; clock: number } | null | undefined {
  if (value === undefined || value === null) return null;
  if (!isObject(value)) return undefined;
  const { client, clock } = value;
  return isCount(client) && isCount(clock) ? { client, clock } : undefined;
}

function isCount(value: unknown): value is number {
  return Number.isSafeInteger(value) && (value as number) >= 0;
}

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}
