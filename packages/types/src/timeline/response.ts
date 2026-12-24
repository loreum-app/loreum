import { TimelineEvent } from "./types";

export interface TimelineEventResponse extends TimelineEvent {}

export interface TimelineEventListResponse {
  events: TimelineEvent[];
}

/** A record of the world, as a deletion impact names it. */
interface NamedRecord {
  name: string;
  slug: string;
}

/** Who would start to see a record: players, the public, or both. */
export type RevealAudience = "players" | "public" | "both";

/**
 * What players or the public would start to see if an event were deleted.
 *
 * Map regions, relationships, other names, and status changes are listed
 * when only a secret event hides them: they start, end, or happen at it, and
 * keep its date. Lore articles, scenes, and plot points are listed when only
 * their link to an event after the story cutoff hides them: they have no
 * date of their own.
 */
export interface EventDeletionImpact {
  /** Regions with borders that start at the event. */
  mapRegions: {
    id: string;
    name: string;
    map: NamedRecord;
    seenBy: RevealAudience;
  }[];
  relationships: {
    id: string;
    /** What the source is to the target. */
    label: string;
    source: NamedRecord;
    target: NamedRecord;
    seenBy: RevealAudience;
  }[];
  /** Other names of entities. */
  names: {
    id: string;
    name: string;
    entity: NamedRecord;
    seenBy: RevealAudience;
  }[];
  statuses: {
    id: string;
    status: string;
    entity: NamedRecord;
    seenBy: RevealAudience;
  }[];
  loreArticles: {
    id: string;
    title: string;
    slug: string;
    seenBy: RevealAudience;
  }[];
  scenes: {
    id: string;
    /** Null for a scene without one. */
    title: string | null;
    work: { title: string; slug: string };
    seenBy: RevealAudience;
  }[];
  /** Linked to the event, or to one of the scenes. */
  plotPoints: {
    id: string;
    title: string;
    plotline: NamedRecord;
    seenBy: RevealAudience;
  }[];
}
