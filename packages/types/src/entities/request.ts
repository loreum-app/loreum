import type { EntityType } from "../entity-types";

export interface CharacterFields {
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
