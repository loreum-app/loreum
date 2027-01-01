import type { EntityType } from "../entity-types";

export interface Character {
  status: string | null;
  species: string | null;
  age: string | null;
  gender: string | null;
  /** Always null while the world has "Use pronouns" off. */
  pronouns: string | null;
  role: string | null;
  customFields?: Record<string, unknown>;
}

export interface Location {
  region: string | null;
  condition: string | null;
  mapId: string | null;
  /**
   * A minor place on a map, such as a camp on a journey: drawn as a dot on
   * maps and left out of lists of places unless asked for.
   */
  waypoint: boolean;
  customFields?: Record<string, unknown>;
}

export interface Organization {
  ideology: string | null;
  territory: string | null;
  status: string | null;
  parentOrgId: string | null;
  customFields?: Record<string, unknown>;
}

export interface Item {
  itemType: {
    id: string;
    name: string;
    slug: string;
    /** Whether the type's records are characters; see ItemType. */
    actsAsCharacter?: boolean;
  } | null;
  fields: Record<string, unknown>;
}

/**
 * One end of the period an other name holds for: a timeline event, or a date
 * in the world's calendar format (an ISO date in `date` for the standard
 * calendar; a number in `dateValue`, labelled by `date`, for a custom one).
 */
export interface EntityNameBound {
  /** Set when the end is a timeline event; the date fields are then null. */
  eventId: string | null;
  eventName: string | null;
  /** The event's date (its end date for the end of a period), for display. */
  eventDate: string | null;
  /** The event's date as its author wrote it; see TimelineEvent.dateWritten. */
  eventDateWritten: string | null;
  date: string | null;
  dateValue: number | null;
  /** See TimelineEvent.dateWritten. */
  dateWritten: string | null;
}

/** Another name an entity is known by, in the author's order. */
export interface EntityName {
  id: string;
  name: string;
  /** Secret names are never shown or matched on the public wiki. */
  secret: boolean;
  /** Null when the period is open at the start, or the name has no period. */
  start: EntityNameBound | null;
  end: EntityNameBound | null;
}

/**
 * A status an entity takes on at a timeline event. It holds until the
 * entity's next status change.
 */
export interface EntityStatusChange {
  id: string;
  /** Author-defined label, such as "Deceased". */
  status: string;
  /** Secret changes are never shown on the public wiki. */
  secret: boolean;
  /** The event where the status takes effect; null after that event was deleted. */
  eventId: string | null;
  eventName: string | null;
  /**
   * The event's start date as the world writes dates. After the event was
   * deleted, the date it had, kept until the change gets a new event.
   */
  eventDate: string | null;
  /** See TimelineEvent.dateWritten. */
  eventDateWritten: string | null;
  /** True when the change's event was deleted and it needs a new one. */
  needsEvent: boolean;
}

export interface Entity {
  /**
   * Hidden from players and the public wiki. A player still sees the
   * characters assigned to them.
   */
  secret: boolean;
  id: string;
  projectId: string;
  type: EntityType;
  name: string;
  slug: string;
  summary: string | null;
  description: string | null;
  backstory: string | null;
  secrets: string | null;
  /** The authors' own notes. Only authors get them. */
  notes?: string | null;
  /** The text's secret sections. Only authors get them. */
  sections?: import("../sections").SecretSection[];
  /** One of the kinds the world defines for the type, such as "Droid". */
  kind: string | null;
  /**
   * URL of the image shown for the entity in lists and avatars: the profile
   * image's URL when the gallery has one, otherwise an external URL set
   * directly (legacy), or null.
   */
  imageUrl: string | null;
  /** How frames crop the profile image; null when `imageUrl` is not a gallery image. */
  imageCrop: import("../images").ImageCrop | null;
  /** The record's own icon, shown when it has no image; null shows its type's. */
  icon: string | null;
  createdAt: string;
  updatedAt: string;
  character?: Character | null;
  location?: Location | null;
  organization?: Organization | null;
  item?: Item | null;
  /** Other names in the author's order. */
  names?: EntityName[];
  /**
   * Status changes in timeline order: by their event's start date, then in
   * the order they were sent. Changes that need a new event and have no
   * date come last.
   */
  statuses?: EntityStatusChange[];
}

/** An entity as lists of them have it: without the long texts. */
export type EntityListItem = Omit<
  Entity,
  "description" | "backstory" | "secrets" | "notes" | "sections"
> & {
  /** Whether it has a description. Only authors get it. */
  hasDescription?: boolean;
};

export interface EntityHub extends Entity {
  /** Relationships where this entity is the source, with the other entity. */
  sourceRelationships: (EntityHubRelationship & {
    targetEntity: EntityHubRef;
  })[];
  /** Relationships where this entity is the target, with the other entity. */
  targetRelationships: (EntityHubRelationship & {
    sourceEntity: EntityHubRef;
  })[];
  scenes: import("../storyboard").SceneSummary[];
  loreArticles: import("../lore").LoreArticleSummary[];
  timelineEvents: import("../timeline").TimelineEvent[];
  tags: import("../tags").Tag[];
  /** Gallery images in display order. */
  gallery: import("../images").GalleryImage[];
  /**
   * Slugs the entity had before a rename that still lead to it, in slug
   * order. Only the world's owner receives this.
   */
  formerSlugs: FormerSlug[];
  /** The values of the entity's calculated fields, computed on this read. */
  calculated: import("../entity-types").CalculatedValues;
  /** What it needs because of the level lines in skill and tech trees. */
  requirement: import("../relationships").LevelRequirement | null;
  /** Null for a record that no character's species links to. */
  speciesCharacters: SpeciesCharacters | null;
}

/**
 * Characters whose species links to a record, by name: 50 of them. Only those
 * whose species the reader sees are listed and counted.
 */
export interface SpeciesCharacters {
  total: number;
  characters: import("../wiki").WikiEntityRef[];
}

/** A relationship on an entity's record page: the core fields and the record fields. */
export type EntityHubRelationship =
  import("../relationships").RelationshipCore &
    Pick<
      import("../relationships").Relationship,
      | "projectId"
      | "sourceEntityId"
      | "targetEntityId"
      | "metadata"
      | "createdAt"
    >;

/** The other entity of a relationship on an entity's record page. */
export interface EntityHubRef {
  id: string;
  name: string;
  slug: string;
  type: EntityType;
}

/** A slug an entity had before a rename that still leads to it. */
export interface FormerSlug {
  slug: string;
  /**
   * The name the entity had while it had the slug; null for slugs recorded
   * before names were kept. The public wiki stops following the slug while
   * this name is one of the entity's secret names.
   */
  name: string | null;
  /** Whether the public wiki follows the slug to the entity now. */
  public: boolean;
}
