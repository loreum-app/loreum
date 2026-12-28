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
  /**
   * The date as its author wrote it, when it names a month, a season, a year,
   * or a day of the world's calendar: "1182/m11/14", "1182/m11", or, in a
   * standard calendar, "2040-03". Null for plain numbers and full ISO dates.
   * `date` and `dateValue` then give its first day.
   */
  dateWritten?: string | null;
  endDateWritten?: string | null;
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
  /** The bounds as their author wrote them; see TimelineEvent.dateWritten. */
  startWritten?: string | null;
  endWritten?: string | null;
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

/** A part of a calendar review: the first items, and how many there are. */
export interface CalendarReviewList<T> {
  total: number;
  items: T[];
}

/** Something a calendar review names, such as an event or another name. */
export interface CalendarReviewRecord {
  kind:
    | "cutoff"
    | "entity"
    | "era"
    | "event"
    | "grant"
    | "lore"
    | "name"
    | "plotPoint"
    | "playersNow"
    | "quest"
    | "region"
    | "relationship"
    | "scene"
    | "section"
    | "status";
  id: string;
  /** In words, such as "Mira, Ward of, Orrin" for a relationship. */
  label: string;
}

/**
 * What a change of a world's months does to its dates and its readers. It
 * names hidden records, so only authors receive it.
 */
export interface CalendarReview {
  /**
   * Sent back as `acceptedPreview` to save the change. Null when there is
   * nothing to accept. It changes with the calendar and with the dates.
   */
  digest: string | null;
  /** Dates that lose their day, month, or season, or move to another month. */
  dates: CalendarReviewList<{
    record: CalendarReviewRecord;
    before: string;
    after: string;
  }>;
  /** Periods that would end before they start; the change is refused. */
  endsBeforeStart: CalendarReviewList<{ record: CalendarReviewRecord }>;
  /**
   * Memberships of one character in one organization that would overlap; the
   * change is refused.
   */
  overlaps: CalendarReviewList<{
    record: CalendarReviewRecord;
    other: CalendarReviewRecord;
  }>;
  /** What readers would start or stop seeing. */
  readers: CalendarReviewList<{
    record: CalendarReviewRecord;
    /**
     * The whole record, or only when it ends: a record that runs past the
     * story cutoff is shown as still going on.
     */
    part: "record" | "end";
    audience: "public" | "players";
    change: "shown" | "hidden";
  }>;
  /**
   * Plain numbers, when the world gets its first months: from then on each
   * counts as a year.
   */
  plainDates: CalendarReviewList<{
    record: CalendarReviewRecord;
    date: string;
  }>;
}

/** What to do with the dates of a month that a change removes. */
export interface CalendarDateChange {
  /** The id of the removed month, or of removed days outside months. */
  from: string;
  /**
   * The month its dates move to, by id. A day that the month doesn't have
   * becomes the month. Null, the default, keeps only their year.
   */
  to: string | null;
}
