/*
 * Who knows what: which characters, players, or whole parties a hidden record
 * is known to, and from when. A grant widens what a player sees and never
 * affects the public wiki.
 */

/** What a grant can be about; the `:kind` of the knowledge routes. */
export const KNOWLEDGE_KINDS = [
  "entity",
  "lore",
  "event",
  "era",
  "relationship",
  "name",
  "status",
  "quest",
  "section",
] as const;

export type KnowledgeKind = (typeof KNOWLEDGE_KINDS)[number];

export type KnowledgeAudience = "CHARACTER" | "MEMBER" | "ALL_PLAYERS";

/**
 * The moment a grant holds from. With neither an event nor a date, its event
 * was deleted by an older release: the grant is never active until an author
 * chooses another start, and a save may send it back unchanged.
 */
export interface KnowledgeFrom {
  /** The event, or null for a date an event left behind when it was deleted. */
  eventId: string | null;
  /** The event's name, the date as the world writes dates, or "a deleted event". */
  label: string;
  /**
   * The event's date, or the kept date: ISO in a standard calendar, and the
   * position as text in a custom one.
   */
  date: string | null;
  /** See TimelineEvent.dateWritten. */
  dateWritten: string | null;
}

export interface KnowledgeGrant {
  id: string;
  audience: KnowledgeAudience;
  character: { id: string; name: string; slug: string } | null;
  member: { id: string; name: string } | null;
  /** Null when it was known from the start. */
  from: KnowledgeFrom | null;
  /** Worked out from `from` and the players' present. */
  active: boolean;
  /** How they learned it, for the authors. */
  note: string | null;
}

/**
 * GET /projects/:slug/knowledge/:kind/:id. For a quest, `secret` means it is
 * not shown to players. A section is always secret.
 */
export interface Knowledge {
  secret: boolean;
  grants: KnowledgeGrant[];
}

/**
 * The longest note a save may write. A longer one stored before the limit
 * stays while it is sent back unchanged.
 */
export const KNOWLEDGE_NOTE_MAX = 500;

/** Whom a grant is for: one character, one player, or all players. */
export interface KnowledgeRecipient {
  audience: KnowledgeAudience;
  character?: { id: string } | null;
  member?: { id: string } | null;
}

/**
 * A grant as a save sends it. Only the ids of the character, member, and
 * event count. The API matches a grant to the stored one by its recipient,
 * gives a new one its id, and works out `active`, so both may be left out.
 */
export interface KnowledgeGrantInput extends KnowledgeRecipient {
  id?: string;
  from?: {
    eventId?: string | null;
    /** An ISO date; in a custom calendar, the position or a date as text. */
    date?: string | null;
    dateWritten?: string | null;
  } | null;
  active?: boolean;
  note?: string | null;
}

/**
 * PATCH /projects/:slug/knowledge/:kind/:id. Only what the author changed, so
 * two authors' changes don't undo each other.
 */
export interface KnowledgeChange {
  /** For a quest, the opposite of "shown to players". */
  secret?: boolean;
  /** Adds a recipient, or replaces the grant they have. */
  set?: KnowledgeGrantInput[];
  /** Takes the knowledge away. Someone who has no grant is ignored. */
  remove?: KnowledgeRecipient[];
}

/**
 * The same change in the `knowledge` field of a record, an other name, or a
 * status change, which have their own `secret`. It is saved together with the
 * record, as one history entry.
 */
export type RecordKnowledgeChange = Omit<KnowledgeChange, "secret">;

/**
 * One thing a character knows, from GET knowledge/characters/:id, which lists
 * them in story order: what was known from the start first, then by when it
 * was learned. Grants to a player or to all players are not listed.
 */
export interface CharacterKnowledgeItem {
  kind: KnowledgeKind;
  /** The id of the record, name, status change, or section. */
  id: string;
  /** What to call it, such as an article's title or the other name. */
  label: string;
  /**
   * The record whose page shows it: for a name, a status change, or a
   * section, the record it belongs to. Null for an era or a relationship.
   */
  record: {
    model: "Entity" | "LoreArticle" | "TimelineEvent" | "Quest";
    name: string;
    slug: string | null;
    /** For an entity only. */
    entityType: string | null;
    itemTypeSlug: string | null;
  } | null;
  from: KnowledgeFrom | null;
  active: boolean;
  note: string | null;
}

/**
 * PATCH /projects/:slug/players-now: an event, a date (ISO in a standard
 * calendar, the position as text in a custom one), a date in the world's months
 * (see CreateTimelineEventRequest.dateWritten), or `{ eventId: null }` to clear
 * it.
 */
export type SetPlayersNowRequest =
  { eventId: string | null } | { date: string } | { dateWritten: string };

/** The players' present as a world stores it; only authors receive it. */
export interface PlayersNow {
  /**
   * Whether it is set. True with the other three null when its event was
   * deleted by an older release: no grant with a start is active until an
   * author sets or clears it.
   */
  playersNowSet?: boolean;
  playersNowEventId?: string | null;
  playersNowDate?: string | null;
  playersNowValue?: number | null;
  playersNowWritten?: string | null;
}

/**
 * Sent beside VIEW_AS_HEADER: the id of the event that stands in for the
 * players' present for that request. It changes nothing.
 */
export const VIEW_AS_AT_HEADER = "x-loreum-view-as-at";
