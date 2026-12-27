import type { EntityType } from "../entity-types";

export type Significance = "minor" | "moderate" | "major" | "critical";

export interface TimelineEvent {
  /** Hidden from players and the public wiki. */
  secret: boolean;
  id: string;
  projectId: string;
  name: string;
  description: string | null;
  /** The text's secret sections. Only authors get them. */
  sections?: import("../sections").SecretSection[];
  date: string;
  dateValue?: number | null;
  endDate?: string | null;
  endDateValue?: number | null;
  sortOrder: number;
  periodStart: string | null;
  periodEnd: string | null;
  significance: Significance;
  eraId?: string | null;
  /** The location entity where the event is set. */
  locationId?: string | null;
  /** For a journey, the location it left from; locationId is where it arrived. */
  travelledFromId?: string | null;
  createdAt: string;
  // Populated when included
  era?: Pick<
    Era,
    "id" | "name" | "slug" | "color" | "startDate" | "endDate"
  > | null;
  /** Where the event is set; populated when included. */
  location?: { id: string; name: string; slug: string } | null;
  /** Where a journey left from; populated when included. */
  travelledFrom?: { id: string; name: string; slug: string } | null;
  entities: TimelineEventEntityLink[];
  /**
   * Status changes that take effect at this event, by entity name. The
   * entity need not be linked to the event.
   */
  statusChanges?: TimelineEventStatusChange[];
  tags?: import("../tags").Tag[];
  timelineEventTags?: { tag: import("../tags").Tag }[];
  /** Lore articles about the event, by title. */
  loreArticles?: import("../lore").TimelineLoreArticle[];
}

/**
 * A named span of the timeline. `startDate` and `endDate` are calendar years
 * in standard-calendar worlds (2040 is the start of 1 January 2040; a fraction
 * is part of that year) and positions on the number line in custom-calendar
 * worlds.
 */
export interface Era {
  /** Hidden from players and the public wiki. */
  secret: boolean;
  id: string;
  name: string;
  slug: string;
  description: string | null;
  color: string | null;
  startDate: number;
  endDate: number;
  /**
   * Set for a player when the era runs past the date the world's story is
   * shown up to. `endDate` is then that date, and the era hasn't ended there.
   */
  ongoing?: true;
  sortOrder: number;
  /** Lore articles about the era, by title. */
  loreArticles?: import("../lore").TimelineLoreArticle[];
}

export interface TimelineEventEntityLink {
  entityId: string;
  role: string | null;
  entity: {
    id: string;
    name: string;
    slug: string;
    type: EntityType;
    /**
     * The entity's other name that applies at the event's date, when it is
     * not the main name; null or absent when the main name applies.
     */
    displayName?: string | null;
    /** The entity's age at the event's date, from its status changes. */
    age?: import("../relationships").EntityAge | null;
  };
}

/** A status an entity takes on at an event. */
export interface TimelineEventStatusChange {
  id: string;
  status: string;
  secret: boolean;
  entity: { id: string; name: string; slug: string; type: EntityType };
}
