import type { RecordLabel, WorldPerson } from "../comments";

/**
 * PRIVATE: only the writer; the owner and Authors/GMs can't read it.
 * GM: the writer, the owner, and the Authors/GMs.
 * PARTY: everyone in the world.
 */
export type NoteAudience = "PRIVATE" | "GM" | "PARTY";

export interface MemberNoteView {
  id: string;
  audience: NoteAudience;
  title: string;
  /** Markdown, with [[links]]. */
  body: string;
  author: WorldPerson;
  /** Party notes: the last person to change it, when not the writer. */
  lastEditedBy: WorldPerson | null;
  /**
   * Session notes: the event the session covered. Null for other notes, and
   * when the viewer can't read the event or it was deleted.
   */
  event: RecordLabel | null;
  /** Session notes: whether the note names an event at all. */
  isSessionNote: boolean;
  /** Session notes: the day it was played, as YYYY-MM-DD. */
  sessionDate: string | null;
  /** Whether an Author/GM copied the note into the world, and the copy isn't undone. */
  isAddedToWorld: boolean;
  /** Where the note was copied, when it is added and the viewer can read the record. */
  addedToWorld: RecordLabel | null;
  /** ISO dates. */
  createdAt: string;
  updatedAt: string;
  canEdit: boolean;
  canDelete: boolean;
  /** Authors/GMs, on a session note they can read. */
  canAddToWorld: boolean;
}

/** A note in a list; GET /projects/:slug/notes/:id has its text. */
export type MemberNoteSummary = Omit<MemberNoteView, "body">;

/** GET /projects/:slug/notes, one page */
export interface MemberNotesResponse {
  notes: MemberNoteSummary[];
  /** How many notes there are on all pages. */
  total: number;
  /** Whether the viewer may write notes at all (not while read-only). */
  canWrite: boolean;
  /** Whether the viewer may write party and session notes. */
  canWriteParty: boolean;
}

export interface CreateMemberNoteRequest {
  title: string;
  body: string;
  /** Defaults to PRIVATE. */
  audience?: NoteAudience;
  /** Makes it a session note about this timeline event. */
  timelineEventId?: string | null;
  /** YYYY-MM-DD. */
  sessionDate?: string | null;
}

export interface UpdateMemberNoteRequest {
  title?: string;
  body?: string;
  /** The writer only. */
  audience?: NoteAudience;
  timelineEventId?: string | null;
  sessionDate?: string | null;
  /**
   * The note's updatedAt as the editor loaded it. When someone else saved
   * the note since, the API refuses the change with 409 instead of
   * overwriting theirs.
   */
  baseUpdatedAt?: string;
}

/** POST /projects/:slug/notes/:id/add-to-world */
export interface AddNoteToWorldRequest {
  /** "event": append to the session's event description; "lore": a new lore article. */
  to: "event" | "lore";
}
