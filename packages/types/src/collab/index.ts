/*
 * Live co-editing: the socket at COLLAB_PATH, its rooms, and what the server
 * tells the people in them. A room is a text that several authors edit at
 * once, or a record they look at together; only the owner and Authors/GMs
 * join those. A page of any member also has a room of its own, which tells it
 * when to load again.
 */

/** Path of the socket on the API's origin. */
export const COLLAB_PATH = "/v1/collab";

/** The texts that can be edited together, by record. */
export const COLLAB_TEXT_FIELDS = {
  Entity: ["description", "backstory", "notes"],
  LoreArticle: ["content"],
  Scene: ["content"],
  Plotline: ["description", "thematicStatement"],
  Work: ["synopsis"],
} as const satisfies Partial<Record<CollabModel, readonly string[]>>;

/**
 * The name of the text in its Yjs document: `doc.getXmlFragment(...)`, and the
 * `field` of TipTap's Collaboration extension.
 */
export const COLLAB_FRAGMENT = "text";

/**
 * Which kinds of content a shared text can hold. Raise it when an editor of
 * the release before would delete or refuse something that this release's
 * editor writes. A browser with another number can't join a text, and an API
 * doesn't open a text that a later release stored.
 */
export const COLLAB_SCHEMA_VERSION = 1;

/** The records that have a room of their own. A style guide's id is its world's. */
export const COLLAB_MODELS = [
  "Entity",
  "LoreArticle",
  "Scene",
  "Plotline",
  "Work",
  "TimelineEvent",
  "Relationship",
  "StyleGuide",
  "Quest",
  "Conversation",
  "Map",
] as const;

export type CollabModel = (typeof COLLAB_MODELS)[number];

/**
 * The pages a player can be told to load again: an entity's, a lore
 * article's, a plotline's, and a work's by the record's id, and the timeline,
 * the relationships, and the storyboard of the world, which have none.
 */
export const COLLAB_PAGES = [
  "Entity",
  "LoreArticle",
  "Timeline",
  "Relationships",
  "Storyboard",
  "Plotline",
  "Work",
] as const;

export type CollabPageKind = (typeof COLLAB_PAGES)[number];

/**
 * Body of `POST /projects/:slug/collab/page-tickets`. An author's page may be
 * any page, and leaves out `page`. A player's page names one that they can
 * open.
 */
export interface CollabPageTicketRequest {
  page?: { kind: CollabPageKind; id?: string };
}

/** "read" when the Author/GM or the world is read-only. */
export type CollabMode = "edit" | "read";

/** Body of `POST /projects/:slug/collab/tickets`. */
export interface CollabTicketRequest {
  model: CollabModel;
  id: string;
  /** The text to edit (COLLAB_TEXT_FIELDS), or absent for the record's room. */
  field?: string;
  /** The page's own COLLAB_SCHEMA_VERSION. Required with `field`. */
  schemaVersion?: number;
}

/**
 * Why a text can't be edited together, as `error` of a 409 answer to a ticket
 * request:
 * - schema_changed: the page is from another release. Ask for a reload, and
 *   merge nothing.
 * - too_complex: the text can't be shown with formatting, or has too many
 *   paragraphs, list items, or table cells. Edit it in the record's own form,
 *   which is what saves it.
 */
export type CollabTextRefusal = "schema_changed" | "too_complex";

/**
 * Lets the signed-in person join one room, once, within a minute. `room` is
 * the Hocuspocus document name and `ticket` its token; ask for a new ticket
 * for every connection.
 */
export interface CollabTicket {
  room: string;
  ticket: string;
  /**
   * Who joins with it. Another account can have signed in from another tab
   * since the page loaded, and must not send what this page's author typed.
   */
  userId: string;
  mode: CollabMode;
  /**
   * Which document the text has; null for a record's room. A copy kept from
   * another epoch has no history in common with it, so merging the two would
   * repeat the text: show that copy as a recovered draft. Compare it before
   * the copy is loaded into a document that joins.
   */
  epoch: string | null;
}

/** One connection in a room. Someone with two tabs open is there twice. */
export interface CollabPerson {
  connectionId: string;
  userId: string;
  name: string;
  avatarUrl: string | null;
  mode: CollabMode;
  /** In a record's room: whether they have one of its forms or texts open. */
  editing?: boolean;
}

/**
 * What the server sends to a room, as JSON in Hocuspocus stateless messages.
 * - roster: everyone in the room, sent whenever it changes. `you` is the
 *   receiving connection.
 * - saving, then saved: every change the server had acknowledged on this
 *   socket when "saving" arrived is stored once "saved" arrives with the same
 *   number. A save that fails is tried again with a new number. Changes made
 *   before the first sync count as acknowledged once that sync is, which is
 *   when the provider reports no unsynced changes.
 * - unsaved, in place of "saved": the server keeps the changes, also after a
 *   restart, but readers don't see them, because the text is too long
 *   ("too_long"), can't be converted ("too_complex"), or the API refuses it
 *   ("refused"), such as a new secret section over the limit. They are saved
 *   with the first later save that fits. `message` says it to the authors in
 *   a sentence. Also sent to someone who joins a text that holds such
 *   changes, with the number of the last save, which can be 0 and can come
 *   before the first sync.
 * - sections-separated: nobody can read these secret sections, by id, though
 *   no author decided that. Each is a copy of another section, lost its own
 *   identity, or came back after it was removed and no longer has its
 *   readers. Sent to those who may edit: when a section is added to the list,
 *   and to each on joining, until someone answers with "sections-seen" or
 *   shares the section. Always holds the whole list. A section can be missing
 *   from the text for now.
 * - changed: the page should load what it shows again. Sent to a page's own
 *   room on joining, because a change can have been missed before, and
 *   afterwards when something changed. An author's page hears of every change
 *   in the world. A player's page hears of a change only when what the player
 *   may read of that page is different, so silence and the notice say nothing
 *   about hidden records. With `texts`, only texts that are written together
 *   changed, of the records with these ids: a page that shows none of them has
 *   nothing to load. Only authors' pages get it.
 */
export type CollabNotice =
  | { type: "roster"; you: string; people: CollabPerson[] }
  | { type: "saving"; save: number }
  | { type: "saved"; save: number }
  | {
      type: "unsaved";
      save: number;
      reason: CollabUnsavedReason;
      message: string;
    }
  | { type: "sections-separated"; ids: string[] }
  | { type: "changed"; texts?: string[] };

/**
 * What a client sends to a room, as JSON in a Hocuspocus stateless message.
 * To a text's room:
 * - sections-seen: an author has seen the "sections-separated" notice about
 *   these sections, so that it isn't sent again.
 * - save-now: the server saves what isn't stored yet, without waiting for
 *   typing to stop, and then answers this connection with "saving" and
 *   "saved" (or "unsaved"), also when there was nothing to save. No answer
 *   comes when the save fails; it is tried again and announced as usual. A
 *   page asks when its author is done, and after each sync, because a save
 *   that ended while it was away was not announced to it.
 *
 * To a record's room:
 * - editing: whether this page has one of the record's forms or texts open.
 *
 * All are ignored from someone who may not edit.
 */
export type CollabRequest =
  | { type: "sections-seen"; ids: string[] }
  | { type: "save-now" }
  | { type: "editing"; editing: boolean };

export type CollabUnsavedReason = "too_long" | "too_complex" | "refused";

/**
 * A person's awareness state as others receive it. The server writes `user`
 * and keeps nothing else a client sends but the cursor of a text room.
 */
export interface CollabAwarenessState {
  user: CollabPerson;
  cursor?: { anchor: unknown; head: unknown } | null;
}

/** Codes the server closes a socket with, besides the WebSocket standard's. */
export const COLLAB_CLOSE = {
  /**
   * Connect again with new tickets: the API is restarting or moving to
   * another release, the text was started again (its new ticket has another
   * epoch), or the client sent a change that builds on one the server doesn't
   * have, which the sync of a new connection repairs. The reason
   * COLLAB_CONTENT_REMOVED tells the one case where the change itself is at
   * fault.
   */
  restart: 1012,
  /**
   * What this person may do here changed, or the record is gone. Ask for new
   * tickets; their answers say what is left.
   */
  accessChanged: 4403,
  /** The text has grown past what the server holds. */
  tooLarge: 4413,
  /** Too many messages, too much work, or too many refused tickets. */
  limit: 4429,
} as const;

/**
 * The reason beside COLLAB_CLOSE.restart when the server removed content that
 * no editor writes from this client's last change. A client whose every sync
 * is answered with it can't get its changes saved by connecting again.
 */
export const COLLAB_CONTENT_REMOVED = "content removed";

/**
 * Why a room refused a ticket, as the provider's `authenticationFailed`
 * reason:
 * - ticket: used, expired, or for another room
 * - access: the person may no longer read the world's preparation
 * - gone: the record no longer exists
 * - full: the room or the person's own connections are at their limit
 * - unavailable: a failure on the server; try again later
 */
export type CollabRefusal =
  "ticket" | "access" | "gone" | "full" | "unavailable";
