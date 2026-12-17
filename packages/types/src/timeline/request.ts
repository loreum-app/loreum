import { Significance } from "./types";

export interface CreateTimelineEventRequest {
  name: string;
  description?: string;
  date: string;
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

export interface UpdateTimelineEventRequest {
  name?: string;
  description?: string;
  date?: string;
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
