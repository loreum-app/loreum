import type { ExpectsValues } from "../api/types";
import { Significance } from "./types";
import type { RecordKnowledgeChange } from "../knowledge";

export interface CreateTimelineEventRequest {
  /** Hide it from players and the public wiki. Defaults to false. */
  secret?: boolean;
  name: string;
  description?: string;
  /** Secret sections of the text; see SecretSectionInput. */
  sections?: import("../sections").SecretSectionInput[];
  /** Who knows it, saved with it; authors only. */
  knowledge?: RecordKnowledgeChange;
  /** Can be left out when dateWritten is sent. */
  date?: string;
  /**
   * A date less exact than a day, or one in the world's own months: as it is
   * stored ("1182/m11") or as people type it ("Frostfall 1182"). It decides
   * over `dateValue` and `date`.
   */
  dateWritten?: string | null;
  dateValue?: number | null;
  endDate?: string | null;
  endDateValue?: number | null;
  endDateWritten?: string | null;
  /** Orders events that start at the same place, and undated events. Defaults to after every existing event. */
  sortOrder?: number;
  periodStart?: string;
  periodEnd?: string;
  significance?: Significance;
  entitySlugs?: string[];
  /** Slug of the location entity where the event is set. */
  locationSlug?: string;
  /**
   * Slug of the location a journey leaves from; the event's location is
   * where it arrives. Needs a location and an end date.
   */
  travelledFromSlug?: string;
  tags?: string[];
}

export interface UpdateTimelineEventRequest extends ExpectsValues {
  /** Hide it from players and the public wiki. Defaults to false. */
  secret?: boolean;
  name?: string;
  description?: string;
  /** Secret sections of the text; see SecretSectionInput. */
  sections?: import("../sections").SecretSectionInput[];
  /** Who knows it, saved with it; authors only. */
  knowledge?: RecordKnowledgeChange;
  date?: string;
  /**
   * A date less exact than a day, or one in the world's own months: as it is
   * stored ("1182/m11") or as people type it ("Frostfall 1182"). It decides
   * over `dateValue` and `date`.
   */
  dateWritten?: string | null;
  dateValue?: number | null;
  endDate?: string | null;
  endDateValue?: number | null;
  endDateWritten?: string | null;
  sortOrder?: number;
  periodStart?: string;
  periodEnd?: string;
  significance?: Significance;
  entitySlugs?: string[];
  /** Slug of the location entity where the event is set; null clears it. */
  locationSlug?: string | null;
  /** Slug of the location a journey leaves from; null clears it. */
  travelledFromSlug?: string | null;
  tags?: string[];
}

export interface TimelineFilterParams {
  entity?: string;
  significance?: Significance;
  tag?: string;
  sort?: string;
}
