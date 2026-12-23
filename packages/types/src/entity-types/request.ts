import { FieldDefinition } from "./types";

export interface CreateItemTypeRequest {
  name: string;
  description?: string;
  icon?: string;
  color?: string;
  fieldSchema?: FieldDefinition[];
  /** Whether the public wiki shows the type's sheet; on when left out. */
  showSheetOnWiki?: boolean;
  /** Whether its records are characters; see ItemType. */
  actsAsCharacter?: boolean;
}

export interface UpdateItemTypeRequest {
  name?: string;
  description?: string;
  icon?: string;
  color?: string;
  fieldSchema?: FieldDefinition[];
  /** Whether the public wiki shows the type's sheet; on when left out. */
  showSheetOnWiki?: boolean;
  /** Whether its records are characters; see ItemType. */
  actsAsCharacter?: boolean;
}

/** Body of PUT /projects/:slug/built-in-types/:entityType. */
export interface UpdateBuiltInTypeAppearanceRequest {
  /** A hex color such as "#ef4444"; null restores the default look. */
  color: string | null;
}
