import type { WorldCalendar } from "@loreum/references";
import type { EntityType, FieldDefinition } from "../entity-types";
import type { GalleryImage, ImageCrop } from "../images";
import type { WorldCredit } from "../profiles";
import type { ProjectTheme } from "../projects";
import type { RelationshipCore } from "../relationships";

/*
 * Response shapes of the public wiki API (GET /worlds/:slug/...). Dates are
 * ISO strings on the wire. These are allow-listed read models: they never
 * carry secrets, voice notes, scene prose, style notes, or owner account data.
 */

export type WikiVisibility = "PUBLIC" | "UNLISTED";

export interface WikiEntityRef {
  id: string;
  name: string;
  slug: string;
  type: EntityType;
  summary: string | null;
  imageUrl: string | null;
  imageCrop: ImageCrop | null;
}

export type WikiGalleryImage = Pick<
  GalleryImage,
  | "imageId"
  | "url"
  | "label"
  | "caption"
  | "isProfile"
  | "crop"
  | "width"
  | "height"
>;

export interface WikiTag {
  id: string;
  name: string;
  color: string | null;
}

export interface WikiTypeNav {
  type: EntityType;
  label: string;
  /** Custom item type slug, "none" for untyped items, null for built-in types. */
  itemTypeSlug: string | null;
  /** The icon color chosen for the type; null for the default look. */
  color: string | null;
  count: number;
}

export interface WikiOverview {
  id: string;
  name: string;
  slug: string;
  description: string | null;
  visibility: WikiVisibility;
  /** The world's theme; the wiki renders in it. */
  theme: ProjectTheme;
  updatedAt: string;
  credit: WorldCredit;
  types: WikiTypeNav[];
  counts: {
    lore: number;
    events: number;
    eras: number;
    relationships: number;
    plotlines: number;
    works: number;
    maps: number;
  };
  /**
   * The date up to which the wiki shows the story, as the world writes
   * dates, or null when it shows everything. Records dated after it are left
   * out of every public read.
   */
  publicUntil: string | null;
  /**
   * The last day of `publicUntil` as a timeline position, in years. Null when
   * the wiki shows everything.
   */
  publicUntilAt: number | null;
  /** How the world's timeline dates are written; see the timeline-config endpoint. */
  calendar: {
    mode: "standard" | "custom";
    prefix: string | null;
    suffix: string | null;
    beforeZeroPrefix: string | null;
    beforeZeroSuffix: string | null;
    /** The side whose labels 0 takes when before-zero labels are set. */
    zeroSide: "before" | "after";
    /** The world's own months, weeks, seasons, and moons; null for none. */
    timelineCalendar: WorldCalendar | null;
    /**
     * The world's timeline range: era years in standard calendars, the
     * world's own values in custom ones. null when the author hasn't set it.
     */
    start: number | null;
    end: number | null;
  };
}

export interface WikiEntityListItem extends WikiEntityRef {
  updatedAt: string;
  /** One of the kinds the world defines for the type, such as "Droid". */
  kind: string | null;
  character: {
    species: string | null;
    role: string | null;
  } | null;
  location: { region: string | null; condition: string | null } | null;
  organization: { territory: string | null } | null;
  item: {
    itemType: {
      name: string;
      slug: string;
      icon: string | null;
      color: string | null;
    } | null;
  } | null;
  entityTags: { tag: WikiTag }[];
  /** Other names in the author's order, without secret ones. */
  names: { name: string }[];
}

export interface WikiSceneRef {
  id: string;
  title: string | null;
  sequenceNumber: number;
  chapter: {
    title: string;
    sequenceNumber: number;
    work: {
      title: string;
      slug: string;
      format: import("../storyboard").WorkFormat;
    };
  };
}

/** A public status change; secret changes are never served. */
export type WikiEntityStatusChange = Omit<
  import("../entities").EntityStatusChange,
  "secret"
>;

/** A public other name; secret names are never served. */
export type WikiEntityName = Omit<import("../entities").EntityName, "secret">;

export interface WikiEntityArticle extends Omit<
  WikiEntityListItem,
  "character" | "location" | "organization" | "item"
> {
  /** Other names in the author's order, without secret ones. */
  names: WikiEntityName[];
  /** Status changes in timeline order, without secret ones. */
  statuses: WikiEntityStatusChange[];
  description: string | null;
  backstory: string | null;
  createdAt: string;
  fieldSchema: FieldDefinition[];
  /** The entities that entity_ref field values point at, by id. */
  fieldEntities: { id: string; name: string; slug: string; type: EntityType }[];
  /** The values of the entity's calculated fields, computed on this read. */
  calculated: import("../entity-types").CalculatedValues;
  /**
   * The entity as of the wiki's cutoff: the other name that applies then
   * (null when the main name does) and its age then. Null when the wiki
   * shows the whole story.
   */
  asOf: {
    date: string;
    displayName: string | null;
    age: import("../relationships").EntityAge | null;
  } | null;
  /** The entity's images in display order; `imageUrl` is the profile image's url. */
  gallery: WikiGalleryImage[];
  /** Null for a record that no character's species links to. */
  speciesCharacters: import("../entities").SpeciesCharacters | null;
  character: {
    species: string | null;
    age: string | null;
    gender: string | null;
    /** Null while the world doesn't use pronouns. */
    pronouns: string | null;
    role: string | null;
    customFields: Record<string, unknown>;
  } | null;
  location: {
    region: string | null;
    condition: string | null;
    customFields: Record<string, unknown>;
  } | null;
  organization: {
    ideology: string | null;
    territory: string | null;
    customFields: Record<string, unknown>;
    parentOrg: { entity: WikiEntityRef } | null;
    childOrgs: { entity: WikiEntityRef }[];
  } | null;
  item: {
    fields: Record<string, unknown>;
    itemType: {
      name: string;
      slug: string;
      icon: string | null;
      color: string | null;
      fieldSchema: FieldDefinition[];
    } | null;
  } | null;
  /** Ages come from public status changes only. */
  sourceRelationships: (RelationshipCore & { targetEntity: WikiEntityRef })[];
  targetRelationships: (RelationshipCore & { sourceEntity: WikiEntityRef })[];
  timelineEventEntities: {
    timelineEvent: {
      id: string;
      name: string;
      date: string;
      dateValue: number | null;
      dateWritten: string | null;
      significance: string;
      era: { name: string; color: string | null } | null;
    };
  }[];
  loreArticleEntities: {
    loreArticle: {
      id: string;
      title: string;
      slug: string;
      category: string | null;
    };
  }[];
  sceneCharacters: {
    isPov: boolean;
    role: string | null;
    scene: WikiSceneRef;
  }[];
  locationScenes: WikiSceneRef[];
  plotPointEntities: {
    plotPoint: {
      id: string;
      title: string;
      label: string | null;
      sequenceNumber: number;
      plotline: { name: string; slug: string };
    };
  }[];
}

export interface WikiLoreCategory {
  id: string;
  name: string;
  sortOrder: number;
}

export interface WikiLoreListItem {
  id: string;
  title: string;
  slug: string;
  category: string | null;
  categoryId: string | null;
  excerpt: string | null;
  createdAt: string;
  updatedAt: string;
  parentArticleId: string | null;
  parentArticle: { title: string; slug: string } | null;
  loreArticleTags: { tag: WikiTag }[];
  _count: { entities: number };
}

export interface WikiLoreArticle {
  id: string;
  title: string;
  slug: string;
  category: string | null;
  content: string;
  infobox: { label: string; value: string }[];
  createdAt: string;
  updatedAt: string;
  parentArticle: { title: string; slug: string } | null;
  /** The timeline event the article is about. */
  timelineEvent: {
    id: string;
    name: string;
    date: string;
    /** Custom calendars: the date's value, which the wiki labels. */
    dateValue: number | null;
    dateWritten: string | null;
  } | null;
  /** The era the article is about. */
  era: { id: string; name: string; slug: string } | null;
  /** Parent chain from the top-level article down to the direct parent. */
  ancestors: { title: string; slug: string }[];
  childArticles: { title: string; slug: string; category: string | null }[];
  loreArticleTags: { tag: WikiTag }[];
  entities: { entity: WikiEntityRef }[];
}

export interface WikiTimelineEvent {
  id: string;
  name: string;
  description: string | null;
  date: string;
  dateValue: number | null;
  /** The date as written, when it isn't a full date or a plain number. */
  dateWritten: string | null;
  endDate: string | null;
  endDateValue: number | null;
  endDateWritten: string | null;
  periodStart: string | null;
  periodEnd: string | null;
  significance: string;
  sortOrder: number;
  era: { id: string; name: string; slug: string; color: string | null } | null;
  /**
   * `displayName` is the entity's public other name that applies at the
   * event's date, or null when the main name applies.
   */
  entities: {
    entity: WikiEntityRef & {
      displayName: string | null;
      /** The age at the event's date, from public status changes. */
      age: import("../relationships").EntityAge | null;
    };
  }[];
  /** Public status changes that take effect at this event. */
  statusChanges: WikiEventStatusChange[];
  /** Lore articles about the event, by title. */
  loreArticles: WikiTimelineLore[];
}

/** A lore article as the timeline lists it, at its event or era. */
export interface WikiTimelineLore {
  id: string;
  title: string;
  slug: string;
}

/** A status an entity takes on at an event, as event listings show it. */
export interface WikiEventStatusChange {
  id: string;
  status: string;
  entity: Pick<WikiEntityRef, "id" | "name" | "slug" | "type">;
}

export interface WikiEra {
  id: string;
  name: string;
  slug: string;
  description: string | null;
  color: string | null;
  startDate: number;
  startWritten: string | null;
  /** Null when the era runs past the wiki's cutoff (see WikiOverview). */
  endDate: number | null;
  endWritten: string | null;
  sortOrder: number;
  /** Lore articles about the era, by title. */
  loreArticles: WikiTimelineLore[];
}

/** A relationship on the public wiki; ages come from public status changes only. */
export type WikiRelationship = RelationshipCore & {
  sourceEntity: WikiEntityRef;
  targetEntity: WikiEntityRef;
};

export interface WikiStoryboard {
  plotlines: {
    id: string;
    name: string;
    slug: string;
    description: string | null;
    thematicStatement: string | null;
    plotPoints: {
      id: string;
      title: string;
      label: string | null;
      description: string | null;
      sequenceNumber: number;
      entities: { entity: WikiEntityRef }[];
    }[];
  }[];
  works: {
    id: string;
    title: string;
    slug: string;
    synopsis: string | null;
    status: string;
    format: import("../storyboard").WorkFormat;
    chronologicalOrder: number;
    releaseOrder: number;
    chapters: {
      id: string;
      title: string;
      sequenceNumber: number;
      scenes: {
        id: string;
        title: string | null;
        sequenceNumber: number;
        characters: { entity: WikiEntityRef }[];
        /** The main location (also first in `locations`). */
        location: WikiEntityRef | null;
        /** Every location of the scene, main first. */
        locations: WikiEntityRef[];
      }[];
    }[];
  }[];
}

export interface WikiEventRef {
  id: string;
  name: string;
  date: string;
}

export interface WikiPlotlineArticle {
  id: string;
  name: string;
  slug: string;
  description: string | null;
  thematicStatement: string | null;
  parentPlotline: { name: string; slug: string } | null;
  childPlotlines: { name: string; slug: string }[];
  plotPoints: {
    id: string;
    title: string;
    label: string | null;
    description: string | null;
    sequenceNumber: number;
    entities: { entity: WikiEntityRef }[];
    location: WikiEntityRef | null;
    scene: WikiSceneRef | null;
    timelineEvent: WikiEventRef | null;
  }[];
}

/**
 * A work with chapters and scenes. Style notes and chapter notes are never
 * included; scene prose and word counts only when publishManuscript is true.
 */
export interface WikiWorkArticle {
  id: string;
  title: string;
  slug: string;
  synopsis: string | null;
  status: string;
  format: import("../storyboard").WorkFormat;
  chronologicalOrder: number;
  releaseOrder: number;
  publishManuscript: boolean;
  chapters: {
    id: string;
    title: string;
    sequenceNumber: number;
    scenes: {
      id: string;
      title: string | null;
      sequenceNumber: number;
      description: string | null;
      characters: {
        isPov: boolean;
        role: string | null;
        /**
         * With the name that applies at the scene's event (null for the main
         * name) and the age then, from public names and status changes.
         */
        entity: WikiEntityRef & {
          displayName: string | null;
          age: import("../relationships").EntityAge | null;
        };
      }[];
      location: WikiEntityRef | null;
      timelineEvent: WikiEventRef | null;
      plotline: { name: string; slug: string } | null;
      /** Every location of the scene, main first. */
      locations: WikiEntityRef[];
      /** Every plotline of the scene, main first. */
      plotlines: { name: string; slug: string }[];
      /** Present only when the work publishes its manuscript. */
      content?: string | null;
      wordCount?: number;
    }[];
  }[];
}

export type WikiSearchEntry =
  | {
      kind: "entity";
      id: string;
      slug: string;
      title: string;
      entityType: EntityType;
      /** Custom item type name, when the entity has one. */
      label: string | null;
      /** Public other names, which search also matches. */
      otherNames: string[];
      summary: string | null;
      imageUrl: string | null;
      imageCrop: ImageCrop | null;
    }
  | {
      kind: "lore";
      id: string;
      slug: string;
      title: string;
      label: string | null;
      summary: string | null;
    }
  | {
      kind: "event";
      id: string;
      title: string;
      label: string;
      summary: string | null;
    }
  | {
      kind: "plotline";
      id: string;
      slug: string;
      title: string;
      summary: string | null;
    }
  | {
      kind: "work";
      id: string;
      slug: string;
      title: string;
      summary: string | null;
    }
  | {
      kind: "scene";
      id: string;
      title: string;
      /** The work the scene belongs to; scenes are sections of the work page. */
      workSlug: string;
      label: string;
      summary: string | null;
    };
