import { Injectable } from "@nestjs/common";
import type { Doc } from "yjs";
import type { TextRoom } from "./room";

/**
 * Loads and stores the documents of text rooms. One process calls save for a
 * room one call at a time, but another process may have the same room open, so
 * an implementation merges with what is stored and never overwrites it.
 */
export abstract class RoomDocuments {
  /**
   * Fills `document`, which is empty, when the room opens. Throws RoomGone
   * when the record no longer exists.
   */
  abstract load(room: TextRoom, document: Doc): Promise<void>;

  /**
   * Stores the live document, and resolves once that is committed: people are
   * then told their text is saved. It may also change `document`, such as to
   * merge in what someone else wrote; the change reaches everyone in the
   * room, and unless its transaction's origin is SERVER_CHANGE, it also
   * starts another save.
   *
   * `contributorIds` are the users whose changes this save is the first to
   * store, in the order they last typed.
   *
   * Throws RoomGone when the text can never be stored. After any other error
   * the document stays in memory and the save is tried again.
   */
  abstract save(
    room: TextRoom,
    document: Doc,
    contributorIds: string[],
  ): Promise<void>;

  /**
   * Called after the last person left and this process dropped the document,
   * once it was stored or after save threw RoomGone. The room may be open in
   * another process, or have opened again here.
   */
  abstract closed(room: TextRoom): Promise<void>;
}

/**
 * The transaction origin for a change that save makes and stores itself, in
 * the form Hocuspocus reads.
 */
export const SERVER_CHANGE = { source: "local", skipStoreHooks: true } as const;

/**
 * The text can't be stored, now or later: the record was deleted, or its
 * world is read-only. The room closes and what it held unsaved is dropped;
 * each person's browser still has their copy.
 */
export class RoomGone extends Error {}

/**
 * Refuses every text room, so nobody types into a text that no code stores.
 * Rooms of records work.
 */
@Injectable()
export class NoRoomDocuments extends RoomDocuments {
  load(): Promise<void> {
    return Promise.reject(new Error("Storing co-edited texts is not built"));
  }
  save(): Promise<void> {
    return this.load();
  }
  closed(): Promise<void> {
    return Promise.resolve();
  }
}
