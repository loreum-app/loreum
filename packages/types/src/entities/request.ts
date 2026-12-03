import type { EntityType } from "../entity-types";

export interface CharacterFields {
  /** @deprecated Use the entity's `statuses`, which tie each status to an event. */
  status?: string;
  species?: string;
  age?: string;
  role?: string;
  voiceNotes?: string;
  customFields?: Record<string, unknown>;
}

export interface LocationFields {
  region?: string;
  condition?: string;
  mapId?: string;
  customFields?: Record<string, unknown>;
}

export interface OrganizationFields {
  ideology?: string;
  territory?: string;
  /** @deprecated Use the entity's `statuses`, which tie each status to an event. */
  status?: string;
  parentOrgId?: string;
  customFields?: Record<string, unknown>;
}

export interface ItemFields {
  itemTypeId?: string;
  fields?: Record<string, unknown>;
}

export interface ItemFieldsUpdate {
  /** null clears the custom type, leaving the item untyped. */
  itemTypeId?: string | null;
  fields?: Record<string, unknown>;
}

/**
 * One end of an other name's period: a timeline event id, or a date in the
 * world's calendar format. Send one or the other.
 */
export interface EntityNameBoundInput {
  eventId?: string | null;
  /** ISO date (YYYY-MM-DD) for the standard calendar; a label for a custom one. */
  date?: string | null;
  /** The position on a custom calendar; required there. */
  dateValue?: number | null;
}

export interface EntityNameInput {
  name: string;
  secret?: boolean;
  /** Omit or null for a period open at the start. */
  start?: EntityNameBoundInput | null;
  end?: EntityNameBoundInput | null;
}

/**
 * One status change: a label and the timeline event where it takes effect.
 * Changes at the same event keep the order they are sent in.
 */
export interface EntityStatusInput {
  status: string;
  /**
   * The event where the status takes effect. Required, except for a change
   * whose event was deleted: send its `id` without an event to keep it, with
   * its kept date, until it gets a new event.
   */
  eventId?: string | null;
  secret?: boolean;
  /** An existing change's id; needed only to keep a change without an event. */
  id?: string;
}

export interface CreateEntityRequest {
  type: EntityType;
  name: string;
  summary?: string;
  description?: string;
  backstory?: string;
  secrets?: string;
  notes?: string;
  imageUrl?: string;
  tags?: string[];
  /** Other names in order. */
  names?: EntityNameInput[];
  /** Status changes; each needs an eventId. */
  statuses?: EntityStatusInput[];
  character?: CharacterFields;
  location?: LocationFields;
  organization?: OrganizationFields;
  item?: ItemFields;
}

export interface UpdateEntityRequest {
  name?: string;
  summary?: string;
  description?: string;
  backstory?: string;
  secrets?: string;
  notes?: string;
  imageUrl?: string;
  tags?: string[];
  /** Replaces the other names, in this order; [] removes them all. */
  names?: EntityNameInput[];
  /** Replaces the status changes; [] removes them all. */
  statuses?: EntityStatusInput[];
  character?: CharacterFields;
  location?: LocationFields;
  organization?: OrganizationFields;
  item?: ItemFieldsUpdate;
}

export interface EntityFilterParams {
  type?: EntityType;
  q?: string;
  tag?: string;
  include?: ("relationships" | "tags")[];
  page?: number;
  limit?: number;
}
