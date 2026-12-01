import { FieldDefinition } from "./types";

export interface CreateItemTypeRequest {
  name: string;
  description?: string;
  icon?: string;
  color?: string;
  fieldSchema?: FieldDefinition[];
}

export interface UpdateItemTypeRequest {
  name?: string;
  description?: string;
  icon?: string;
  color?: string;
  fieldSchema?: FieldDefinition[];
}

/** Body of PUT /projects/:slug/built-in-types/:entityType. */
export interface UpdateBuiltInTypeAppearanceRequest {
  /** A hex color such as "#ef4444"; null restores the default look. */
  color: string | null;
}
