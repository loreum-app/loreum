import type { CollabUnsavedReason } from "@loreum/types";
import type { Doc } from "yjs";
import type { TextRoom } from "./room";

/** Why a text can't be saved, with a sentence for its authors. */
export interface Unsaved {
  reason: CollabUnsavedReason;
  message: string;
}

/** What a save did with the document. */
export interface SaveResult {
  /**
   * Why readers don't see the changes, when the text can't be saved as it is.
   * The changes are stored all the same, and the next save that fits holds
   * them. Null when the text was saved.
   */
  unsaved: Unsaved | null;
  /** Secret sections that this save gave a new id, and shared with nobody. */
  separated: string[];
}

/**
 * Loads and stores the documents of text rooms. One process calls save for a
 * room one call at a time, but another process may have the same room open, so
 * an implementation merges with what is stored and never overwrites it.
 *
 * Any method but closed can throw RoomGone, and save and refresh can throw
 * RoomRestarted. After any other error the document stays in memory and the
 * call is made again later.
 */
export abstract class RoomDocuments {
  /**
   * The epoch of the text's document, which is made first when the text has
   * none (see CollabTicket.epoch). Throws TextTooComplex and
   * TextFromLaterRelease.
   */
  abstract open(room: TextRoom): Promise<string>;

  /**
   * Fills `document`, which is empty, when the room opens. Resolves to its
   * epoch, and whether the text was saved with everything in the document.
   */
  abstract load(
    room: TextRoom,
    document: Doc,
  ): Promise<{ epoch: string; stored: boolean }>;

  /**
   * Stores the live document, and resolves once that is committed: people are
   * then told their text is saved. It may also change `document`, such as to
   * merge in what someone else wrote; the change reaches everyone in the
   * room, and unless its transaction's origin is SERVER_CHANGE, it also
   * starts another save.
   *
   * `contributorIds` are the users whose changes this save is the first to
   * store, in the order they last typed.
   */
  abstract save(
    room: TextRoom,
    document: Doc,
    contributorIds: string[],
  ): Promise<SaveResult>;

  /**
   * Merges into the open `document` what was written to the text outside it:
   * by a form, MCP, an undo, a rename, or another process. Does nothing when
   * nothing was.
   */
  abstract refresh(room: TextRoom, document: Doc): Promise<void>;

  /**
   * Called after the last person left and this process dropped the document,
   * once it was stored or after save or refresh ended the room. The room may
   * be open in another process, or have opened again here.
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
 * The open document can't be merged with the stored one any more, which has
 * another epoch or can't be read by this release. What the open one held is
 * stored apart. The room closes, and people connect again.
 */
export class RoomRestarted extends Error {}

/** A later release stored the document, with content this one may not know. */
export class TextFromLaterRelease extends Error {}

/** The text can't be shown with formatting, so it is edited in its form. */
export class TextTooComplex extends Error {}
