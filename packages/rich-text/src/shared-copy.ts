import {
  Doc,
  applyUpdate,
  encodeSnapshot,
  encodeStateAsUpdate,
  encodeStateVector,
  snapshot,
} from "yjs";

/*
 * Changes that a server makes to a shared document. Two processes may make
 * the same change to the same state, and Yjs keeps the words of both when the
 * changes come from two clients. So the client is worked out from the state
 * and the change, and the two updates are the same one.
 */

/**
 * Increase this whenever a repair or a write does something else for the same
 * document. One client with two different changes would leave documents that
 * never agree.
 */
const CHANGE_VERSION = 3;

/**
 * Makes a change in a copy of `doc`, and returns the update for `doc`. `key`
 * tells the change from others that could be made to the same state.
 */
export function changeInCopy<T>(
  doc: Doc,
  key: string,
  change: (copy: Doc) => T,
): { result: T; update: Uint8Array } {
  const copy = new Doc();
  applyUpdate(copy, encodeStateAsUpdate(doc));
  const state = encodeSnapshot(snapshot(doc));
  const bytes = new TextEncoder().encode(key);
  const seed = new Uint8Array(state.length + bytes.length);
  seed.set(state);
  seed.set(bytes, state.length);
  let client = digest(seed, CHANGE_VERSION) >>> 0;
  while (copy.store.clients.has(client)) client = (client + 1) >>> 0;
  copy.clientID = client;
  const result = copy.transact(() => change(copy));
  return { result, update: encodeStateAsUpdate(copy, encodeStateVector(doc)) };
}

/** A number that is the same for the same bytes; not a safe hash. */
export function digest(bytes: Uint8Array, seed: number): number {
  let [a, b] = [0xdeadbeef ^ seed, 0x41c6ce57 ^ seed];
  for (const byte of bytes) {
    a = Math.imul(a ^ byte, 2654435761);
    b = Math.imul(b ^ byte, 1597334677);
  }
  a =
    Math.imul(a ^ (a >>> 16), 2246822507) ^
    Math.imul(b ^ (b >>> 13), 3266489909);
  b =
    Math.imul(b ^ (b >>> 16), 2246822507) ^
    Math.imul(a ^ (a >>> 13), 3266489909);
  return 4294967296 * (2097151 & b) + (a >>> 0);
}
