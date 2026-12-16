export type FieldType =
  | "text"
  | "textarea"
  | "number"
  | "boolean"
  | "select"
  | "multi_select"
  | "date"
  | "url"
  | "entity_ref";

/**
 * Where a record's page shows a field: in the summary beside the article (the
 * workspace rail and the wiki infobox) or on the sheet in the main column.
 */
export type FieldPlacement = "summary" | "sheet";

/**
 * One field in a custom field schema. Values are stored as JSON keyed by
 * `key`: numbers as numbers, booleans as booleans, multi_select as a list of
 * option strings, entity_ref as the referenced entity's id, everything else as
 * a string. Values written before typed storage may still be strings.
 */
export interface FieldDefinition {
  key: string;
  label: string;
  type: FieldType;
  /** The choices for select and multi_select fields. */
  options?: string[];
  /**
   * For entity_ref fields, the kind of entity the picker offers: a built-in
   * type ("CHARACTER", "LOCATION", or "ORGANIZATION") or a custom type's id.
   * Any entity when absent, or when the custom type was since deleted.
   */
  entityTypeId?: string;
  required?: boolean;
  description?: string;
  /** Number fields only: the unit shown after the value, e.g. "rounds". */
  unit?: string;
  /** Number fields only: the smallest accepted value. */
  min?: number;
  /** Number fields only: the largest accepted value. */
  max?: number;
  /** Number fields only: the input increment. A hint; values are not rounded. */
  step?: number;
  /**
   * Number fields only: show the value as a fifth edition ability score, with
   * its modifier, (value - 10) / 2 rounded down, after it: "16 (+3)". Only
   * the score is stored.
   */
  abilityModifier?: boolean;
  /**
   * Number fields only: show the value with its sign, as for a bonus: "+3",
   * "+0", "-1". Not combined with abilityModifier, which shows a score
   * unsigned with its signed modifier.
   */
  signed?: boolean;
  /**
   * Named group the field is shown under, e.g. "Offense". Sections appear in
   * the order their first field appears; fields without one come first.
   */
  section?: string;
  /** Where the field is shown; the summary when absent. */
  placement?: FieldPlacement;
  /**
   * The kind the field belongs to (one of the type's kinds). Only entities of
   * that kind have the field; a field without a kind applies to every entity
   * of the type.
   */
  kind?: string;
}

export type EntityType = "CHARACTER" | "LOCATION" | "ORGANIZATION" | "ITEM";

export interface EntityFieldSchema {
  projectId: string;
  entityType: EntityType;
  fieldSchema: FieldDefinition[];
}

export interface ItemType {
  id: string;
  projectId: string;
  name: string;
  slug: string;
  description: string | null;
  icon: string | null;
  color: string | null;
  fieldSchema: FieldDefinition[];
  createdAt: string;
  updatedAt: string;
}

/** The entity types every project has; ITEM entities take a custom type's look. */
export type BuiltInEntityType = Exclude<EntityType, "ITEM">;

/**
 * How a built-in type's icon looks in one project. A null color means the
 * default look. An entry of GET /projects/:slug/built-in-types.
 */
export interface BuiltInTypeAppearance {
  entityType: BuiltInEntityType;
  /** A hex color such as "#ef4444", or null for the default look. */
  color: string | null;
}

/** The chosen color of each built-in type, null for the default look. */
export type BuiltInTypeColors = Record<BuiltInEntityType, string | null>;
