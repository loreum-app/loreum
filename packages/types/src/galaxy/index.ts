import type { WorldCalendar } from "@loreum/references";
import type { EntityType } from "../entity-types";
import type { ImageCrop } from "../images";
import type {
  EntityLife,
  Relationship,
  RelationshipCore,
} from "../relationships";
import type { Significance } from "../timeline";

export interface GalaxyCalendar {
  timelineMode: "standard" | "custom";
  timelineStart: number | null;
  timelineEnd: number | null;
  timelineLabelPrefix: string | null;
  timelineLabelSuffix: string | null;
  timelineBeforeZeroPrefix: string | null;
  timelineBeforeZeroSuffix: string | null;
  timelineZeroSide: "before" | "after";
  /** The world's own months, weeks, seasons, and moons; null for none. */
  timelineCalendar: WorldCalendar | null;
  /**
   * The range the time slider opens at, set by the world's owner; null opens
   * it at the whole timeline. A reader's own choice overrides it.
   */
  mapRange: { start: number; end: number } | null;
}

/** Positions are era years in standard calendars and values in custom ones. */
export interface GalaxyEntity {
  id: string;
  slug: string;
  name: string;
  type: EntityType;
  /** A custom (item) type; color is the owner's chosen color, null for none. */
  itemType: { slug: string; name: string; color: string | null } | null;
  summary: string | null;
  imageUrl: string | null;
  imageCrop: ImageCrop | null;
  tags: string[];
  otherNames: string[];
  gender: string | null;
  /** Null while the world has "Use pronouns" off. */
  pronouns: string | null;
  /** From lifeOf over the audience's status rows; { start: null, end: null, endDate: null } when none resolves. */
  life: EntityLife;
  /** Placeable status changes only, in timeline order. */
  statuses: { status: string; position: number }[];
}

/**
 * A relationship as relationshipCore returns it, with its two entities' ids.
 * It keeps every RelationshipCore field so the web app's sideRows and
 * namePeriod take it unchanged; the map doesn't read `bidirectional`.
 */
export type GalaxyRelationship = RelationshipCore &
  Pick<Relationship, "sourceEntityId" | "targetEntityId">;

export interface GalaxyEvent {
  id: string;
  name: string;
  start: number;
  end: number;
  /**
   * What the author wrote as its first and last date, when that names a
   * month, a season, a year, or a day of the world's own calendar. Absent
   * otherwise.
   */
  startWritten?: string;
  endWritten?: string;
  significance: Significance;
  eraId: string | null;
  entityIds: string[];
}

export interface GalaxyEra {
  id: string;
  slug: string;
  name: string;
  color: string | null;
  start: number;
  end: number;
}

export interface GalaxyPayload {
  world: { name: string; slug: string; description: string | null };
  calendar: GalaxyCalendar;
  range: { start: number; end: number } | null;
  /** By name. */
  entities: GalaxyEntity[];
  /** Newest first, as the workspace list orders them. */
  relationships: GalaxyRelationship[];
  /** Placeable events only, in timeline order. */
  events: GalaxyEvent[];
  /** By sortOrder. */
  eras: GalaxyEra[];
}
