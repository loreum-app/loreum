import type { EntityType } from "../entity-types";

export interface Character {
  status: string | null;
  species: string | null;
  age: string | null;
  role: string | null;
  customFields?: Record<string, unknown>;
}

export interface Location {
  region: string | null;
  condition: string | null;
  mapId: string | null;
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
  itemType: { id: string; name: string; slug: string } | null;
  fields: Record<string, unknown>;
}

export interface Entity {
  id: string;
  projectId: string;
  type: EntityType;
  name: string;
  slug: string;
  summary: string | null;
  description: string | null;
  backstory: string | null;
  secrets: string | null;
  notes: string | null;
  /**
   * URL of the image shown for the entity in lists and avatars: the profile
   * image's URL when the gallery has one, otherwise an external URL set
   * directly (legacy), or null.
   */
  imageUrl: string | null;
  /** How frames crop the profile image; null when `imageUrl` is not a gallery image. */
  imageCrop: import("../images").ImageCrop | null;
  createdAt: string;
  updatedAt: string;
  character?: Character | null;
  location?: Location | null;
  organization?: Organization | null;
  item?: Item | null;
}

export interface EntityHub extends Entity {
  relationships: import("../relationships").Relationship[];
  incomingRelationships: import("../relationships").Relationship[];
  scenes: import("../storyboard").SceneSummary[];
  loreArticles: import("../lore").LoreArticleSummary[];
  timelineEvents: import("../timeline").TimelineEvent[];
  tags: import("../tags").Tag[];
  /** Gallery images in display order. */
  gallery: import("../images").GalleryImage[];
}
