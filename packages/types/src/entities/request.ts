import type { ExpectsValues } from "../api/types";
import type { EntityType } from "../entity-types";
import type { RecordKnowledgeChange } from "../knowledge";

export interface CharacterFields {
  /** @deprecated Use the entity's `statuses`, which tie each status to an event. */
  status?: string;
  species?: string;
  age?: string;
  /** Free text; null clears it. */
  gender?: string | null;
  /** Refused while the world has "Use pronouns" off. */
  pronouns?: string | null;
  role?: string;
  voiceNotes?: string;
  customFields?: Record<string, unknown>;
}

export interface LocationFields {
  region?: string;
  condition?: string;
  mapId?: string;
  /** A minor place on a map (see Location.waypoint). */
  waypoint?: boolean;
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
  /** A date in the world's months; see CreateTimelineEventRequest. */
  dateWritten?: string | null;
}

export interface EntityNameInput {
  /**
   * An existing name's id. The name is updated in place and keeps its id,
   * even when renamed. Without one, a name updates the stored name with the
   * same text, ignoring case and spacing, if there is one. An id that no
   * longer exists is ignored.
   */
  id?: string;
  name: string;
  secret?: boolean;
  /** Omit or null for a period open at the start. */
  start?: EntityNameBoundInput | null;
  end?: EntityNameBoundInput | null;
  /** Who knows it, saved with it; authors only. */
  knowledge?: RecordKnowledgeChange;
}

/**
 * One status change: a label and the timeline event where it takes effect.
 * Changes at the same event keep the order they are sent in.
 */
export interface EntityStatusInput {
  status: string;
  /**
   * The event where the status takes effect. Required for a new change. A
   * change sent by `id` without an event stays where it is: at its event, or
   * for a change whose event was deleted, at the date it kept.
   */
  eventId?: string | null;
  secret?: boolean;
  /**
   * An existing change's id. The change is updated in place and keeps its
   * id. Without one, a change takes over the stored change with the same
   * status at the same event, if any. An id that no longer exists is an
   * error unless an event is sent, which makes it a new change.
   */
  id?: string;
  /** Who knows it, saved with it; authors only. */
  knowledge?: RecordKnowledgeChange;
}

/**
 * A change to an entity's other names that leaves the names it does not
 * mention as they are. Send it instead of `names` (never both).
 */
export interface EntityNamesPatch {
  /** New names, added after the existing ones in the order sent. */
  add?: EntityNameInput[];
  /**
   * Changes to existing names, each by `id`. A field left out keeps its
   * stored value; `start` or `end` set to null opens that end of the period.
   */
  update?: (Partial<Omit<EntityNameInput, "id">> & { id: string })[];
  /** Ids of names to delete. */
  remove?: string[];
}

/**
 * A change to an entity's status changes that leaves the ones it does not
 * mention as they are. Send it instead of `statuses` (never both).
 */
export interface EntityStatusesPatch {
  /** New changes, each needing an eventId, added after the existing ones. */
  add?: EntityStatusInput[];
  /**
   * Changes to existing status changes, each by `id`. A field left out keeps
   * its stored value; an eventId moves the change to that event.
   */
  update?: {
    id: string;
    status?: string;
    secret?: boolean;
    eventId?: string;
    knowledge?: RecordKnowledgeChange;
  }[];
  /** Ids of status changes to delete. */
  remove?: string[];
}

export interface CreateEntityRequest {
  /** Hide it from players and the public wiki. Defaults to false. */
  secret?: boolean;
  type: EntityType;
  name: string;
  summary?: string;
  description?: string;
  backstory?: string;
  secrets?: string;
  notes?: string;
  /** Secret sections of the text; see SecretSectionInput. */
  sections?: import("../sections").SecretSectionInput[];
  /** Who knows it, saved with it; authors only. */
  knowledge?: RecordKnowledgeChange;
  imageUrl?: string;
  /** An icon name from the web app's icon picker. */
  icon?: string;
  /** One of the kinds the world defines for the type. */
  kind?: string;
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

export interface UpdateEntityRequest extends ExpectsValues {
  /** Hide it from players and the public wiki. Defaults to false. */
  secret?: boolean;
  name?: string;
  summary?: string;
  description?: string;
  backstory?: string;
  secrets?: string;
  notes?: string;
  /**
   * The text a player was shown for each field they send, as the API returned
   * it, with "" for an empty one. The save is refused with 409 when they
   * would read another text now. Ignored for authors.
   */
  shownTexts?: Record<string, string>;
  /** Secret sections of the text; see SecretSectionInput. */
  sections?: import("../sections").SecretSectionInput[];
  /** Who knows it, saved with it; authors only. */
  knowledge?: RecordKnowledgeChange;
  imageUrl?: string;
  /** An icon name from the web app's icon picker; null shows the type's icon. */
  icon?: string | null;
  /** One of the kinds the world defines for the type; null clears it. */
  kind?: string | null;
  tags?: string[];
  /** Replaces the other names, in this order; [] removes them all. */
  names?: EntityNameInput[];
  /** Replaces the status changes; [] removes them all. */
  statuses?: EntityStatusInput[];
  /** Adds, changes, or removes individual names; not allowed with `names`. */
  namesPatch?: EntityNamesPatch;
  /** Adds, changes, or removes individual status changes; not allowed with `statuses`. */
  statusesPatch?: EntityStatusesPatch;
  character?: CharacterFields;
  location?: LocationFields;
  organization?: OrganizationFields;
  item?: ItemFieldsUpdate;
  /**
   * Relabels the author confirmed for a change of the character's gender,
   * saved with it as one history entry. Refused without such a change.
   * Omitted or null: none.
   */
  relabels?: RelabelInput[] | null;
  /**
   * The character's stored gender the relabels were built from, null for
   * none. When sent with relabels and the stored gender differs, the save is
   * refused with a 409. Ignored without relabels.
   */
  relabelsFromGender?: string | null;
}

/**
 * One relationship label to change with a character's gender: the label on
 * the character's side, with the text the author saw (`from`) and its new
 * text (`to`). The save is refused when the stored text is no longer `from`.
 */
export interface RelabelInput {
  relationshipId: string;
  side: "source" | "target";
  from: string;
  to: string;
}

export interface EntityFilterParams {
  type?: EntityType;
  q?: string;
  tag?: string;
  include?: ("relationships" | "tags")[];
  page?: number;
  limit?: number;
}
