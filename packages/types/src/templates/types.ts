import type { ReadyMadeType } from "./ready-made";
import type { WorldKind } from "../members";
import type { BuiltInEntityType } from "../entity-types";
import type { FieldDefinition, QUEST_REF_TARGET } from "../entity-types/types";
import type { ProjectTheme, ProjectVisibility } from "../projects";

/** The built-in or template-made type an entity_ref field offers, or quests. */
export type TemplateRefTarget =
  BuiltInEntityType | typeof QUEST_REF_TARGET | { customType: string };

/**
 * A field as a template defines it: a FieldDefinition whose reference target
 * names a built-in type or another custom type of the same template, which
 * has no id until the template is applied.
 */
export type TemplateField = Omit<FieldDefinition, "entityTypeId"> & {
  refersTo?: TemplateRefTarget;
};

export interface TemplateCustomType {
  /** Names the type inside the template, for refersTo. */
  key: string;
  name: string;
  description: string;
  icon: string;
  color: string;
  fields: TemplateField[];
  /**
   * False when a new world starts with the type's sheet hidden from players
   * and the public wiki. Left out, the sheet is shown.
   */
  showSheetOnWiki?: boolean;
  /** True when the type's records are characters; see ItemType. */
  actsAsCharacter?: boolean;
  /** Which ready-made type it is, so the world isn't offered it again. */
  readyMade?: ReadyMadeType;
}

export interface TemplateBuiltInType {
  kinds: string[];
  fields: TemplateField[];
}

/** A relationship label pair the template's descriptions tell people to use. */
export interface TemplateRelationship {
  label: string;
  targetLabel: string;
  /** What the source and target are, in words, e.g. "a character". */
  from: string;
  to: string;
  description: string;
}

/** An entity the guided setup offers to create in the new world. */
export interface TemplateFirstEntity {
  type: BuiltInEntityType;
  kind?: string;
  /** The question the setup asks, e.g. "Who is in the party?" */
  prompt: string;
  placeholder: string;
}

/**
 * A world template, version `version`. Applying it sets up a new world's
 * built-in type fields and kinds, custom types, tags, and calendar.
 */
export interface WorldTemplate {
  key: string;
  version: number;
  name: string;
  /** One line for the template picker. */
  summary: string;
  /** Licence attribution to show wherever the template's content is shown. */
  attribution: string | null;
  /** Whether worlds made from it are stories or games. */
  worldKind: WorldKind;
  builtInTypes: Partial<Record<BuiltInEntityType, TemplateBuiltInType>>;
  /** Created in this order; a refersTo names an earlier type. */
  customTypes: TemplateCustomType[];
  tags: { name: string; color: string }[];
  relationships: TemplateRelationship[];
  /** Calendar labels; absent keeps the default real-world calendar. */
  timeline: { mode: "custom"; labelPrefix?: string } | null;
  firstEntities: TemplateFirstEntity[];
}

/** A template as the picker lists it. */
export interface WorldTemplateSummary {
  key: string;
  version: number;
  name: string;
  summary: string;
  attribution: string | null;
  /** The kind the new-world page selects for the template; the owner can change it. */
  worldKind: WorldKind;
  customTypes: { name: string; icon: string; color: string }[];
  firstEntities: TemplateFirstEntity[];
}

export interface CreateWorldFromTemplateRequest {
  name: string;
  description?: string;
  visibility?: ProjectVisibility;
  theme?: ProjectTheme;
  /** Defaults to the template's worldKind. */
  kind?: WorldKind;
}
