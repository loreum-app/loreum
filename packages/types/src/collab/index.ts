/*
 * Live co-editing: the socket at COLLAB_PATH, its rooms, and what the server
 * tells the people in them. A room is a text that several authors edit at
 * once, or a record they look at together. Only the owner and Authors/GMs
 * join rooms.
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
] as const;

export type CollabModel = (typeof COLLAB_MODELS)[number];

/** "read" when the Author/GM or the world is read-only. */
export type CollabMode = "edit" | "read";

/** Body of `POST /projects/:slug/collab/tickets`. */
export interface CollabTicketRequest {
  model: CollabModel;
  id: string;
  /** The text to edit (COLLAB_TEXT_FIELDS), or absent for the record's room. */
  field?: string;
}

/**
 * Lets the signed-in person join one room, once, within a minute. `room` is
 * the Hocuspocus document name and `ticket` its token; ask for a new ticket
 * for every connection.
 */
export interface CollabTicket {
  room: string;
  ticket: string;
  mode: CollabMode;
}

/** One connection in a room. Someone with two tabs open is there twice. */
export interface CollabPerson {
  connectionId: string;
  userId: string;
  name: string;
  avatarUrl: string | null;
  mode: CollabMode;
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
 */
export type CollabNotice =
  | { type: "roster"; you: string; people: CollabPerson[] }
  | { type: "saving"; save: number }
  | { type: "saved"; save: number };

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
   * another release, or the client sent a change that builds on one the
   * server doesn't have, which the sync of a new connection repairs.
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
