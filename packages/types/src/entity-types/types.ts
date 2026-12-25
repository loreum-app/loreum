import type { ReadyMadeType } from "../templates/ready-made";

export type FieldType =
  | "text"
  | "textarea"
  | "number"
  | "boolean"
  | "select"
  | "multi_select"
  | "date"
  | "url"
  | "entity_ref"
  /** A dice expression such as "2d6+1", "D6", or "3", stored as typed. */
  | "dice"
  /** A current value and a maximum, such as hit points: `{ current, max }`. */
  | "pool"
  /** Rows with the columns the field defines, such as a weapon profile table. */
  | "table"
  /** A value computed from a formula on every read; never stored. */
  | "calculated";

/**
 * How a number reads. "signed" shows its sign ("+3", "−1"); "percent" is
 * stored as a fraction (0.253) and shown as "25.3%"; "target" is a roll to
 * beat, stored as 3 and shown as "3+".
 */
export type NumberFormat = "plain" | "signed" | "percent" | "target";

/** The value types a table column can hold. */
export type TableColumnType =
  | "text"
  | "number"
  | "dice"
  | "select"
  | "multi_select"
  | "boolean"
  | "entity_ref"
  | "calculated";

/**
 * The entityTypeId of an entity_ref field or column that refers to the
 * world's quests. Its values are quest ids. No entity type has this id.
 */
export const QUEST_REF_TARGET = "QUEST";

/**
 * One column of a table field. Cells are stored by `key`, as field values
 * are: numbers as numbers, multi_select as a list, entity_ref as the linked
 * entity's id, dice and text as strings; calculated columns store nothing.
 * A type alias, so schemas holding columns stay JSON values.
 */
export type TableColumn = {
  key: string;
  label: string;
  type: TableColumnType;
  /** select and multi_select columns: the choices. */
  options?: string[];
  /**
   * entity_ref columns: the type of record a cell links to, a built-in type
   * ("CHARACTER", "LOCATION", "ORGANIZATION"), a custom type's id, or
   * QUEST_REF_TARGET. Formulas read the linked record's fields only when it
   * is set, and a quest has none to read.
   */
  entityTypeId?: string;
  /** number and calculated columns: the unit shown after the value. */
  unit?: string;
  /** number and calculated columns: how the number reads. */
  format?: NumberFormat;
  /** number and calculated columns: digits shown after the point, 0 to 6. */
  decimals?: number;
  /** number columns: the smallest accepted value. */
  min?: number;
  /** number columns: the largest accepted value. */
  max?: number;
  /** calculated columns: the formula, over the row's columns and the record's fields. */
  formula?: string;
};

/**
 * A stored table row. `id` is a short random string, unique within the
 * table and kept across edits and moves, so history and concurrent edits
 * can address the row.
 */
export interface TableRow {
  id: string;
  cells: Record<string, unknown>;
}

/**
 * A table write that changes rows without resending the rest: rows to add
 * (an id is generated when absent), cells to merge into rows by id (null
 * clears a cell), and ids of rows to remove. A full list of rows instead
 * replaces the table.
 */
export interface TableRowChanges {
  add?: { id?: string; cells: Record<string, unknown> }[];
  update?: { id: string; cells: Record<string, unknown> }[];
  remove?: string[];
}

/**
 * Where a record's page shows a field: in the summary beside the article (the
 * workspace rail and the wiki infobox) or on the sheet in the main column.
 */
export type FieldPlacement = "summary" | "sheet";

/**
 * One field in a custom field schema. Values are stored as JSON keyed by
 * `key`: numbers as numbers, booleans as booleans, multi_select as a list of
 * option strings, entity_ref as the referenced entity's id, pools as
 * `{ current, max }`, tables as a list of TableRow, everything else (dice included) as a string; calculated
 * fields store nothing. Values written before typed storage may still be strings.
 */
export interface FieldDefinition {
  key: string;
  label: string;
  type: FieldType;
  /** The choices for select and multi_select fields. */
  options?: string[];
  /**
   * For entity_ref fields, the kind of entity the picker offers: a built-in
   * type ("CHARACTER", "LOCATION", or "ORGANIZATION") or a custom type's id,
   * or QUEST_REF_TARGET for a field that refers to a quest.
   * Any entity when absent, or when the custom type was since deleted.
   */
  entityTypeId?: string;
  required?: boolean;
  description?: string;
  /** Number and calculated fields: the unit shown after the value, e.g. "rounds". */
  unit?: string;
  /** Number fields only: the smallest accepted value. */
  min?: number;
  /** Number fields only: the largest accepted value. */
  max?: number;
  /** Number fields only: the input increment. A hint; values are not rounded. */
  step?: number;
  /** Number and calculated fields: how the number reads. Plain when absent. */
  format?: NumberFormat;
  /** Number, calculated, and pool fields: digits shown after the point, 0 to 6. Display only. */
  decimals?: number;
  /** Number and calculated fields: a large score box, or a grid cell (the default). */
  display?: "cell" | "box";
  /**
   * A box's second line: the key of a calculated field of the same type and
   * kind, such as strength_modifier. The sheet shows that field inside the
   * box and not again as its own cell.
   */
  boxNote?: string;
  /** Pool fields: a bar (the default), tick boxes (a maximum of 30 at most), or "31 / 45". */
  poolStyle?: "bar" | "pips" | "count";
  /** Pool fields: a formula for the maximum; values then store only `current`. */
  maxFormula?: string;
  /** Calculated fields: the formula, over field keys, e.g. "damage * hits / cooldown". */
  formula?: string;
  /** Table fields: the columns, in order, 1 to 20. A table is always on the sheet. */
  columns?: TableColumn[];
  /**
   * @deprecated 0.12 option, refused on save since 0.13; replaced by
   * `display: "box"` with a calculated `boxNote`. Readers ignore it on fields
   * restored by undoing an older history entry.
   */
  abilityModifier?: boolean;
  /**
   * @deprecated 0.12 option, refused on save since 0.13; replaced by
   * `format: "signed"`. Readers ignore it.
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

/** A computed value: `display` is empty for an empty value or an error. */
export interface CalculatedValue {
  value: number | string | boolean | null;
  display: string;
  /** Why the value couldn't be computed, in a sentence. */
  error?: string;
}

/**
 * A record's calculated values by field key: a calculated field's value, a
 * pool's calculated maximum as `{ max }`, or a table's calculated cells as
 * `{ rows: { [rowId]: { [columnKey]: value } } }`.
 */
export type CalculatedValues = Record<
  string,
  | CalculatedValue
  | { max: CalculatedValue }
  | { rows: Record<string, Record<string, CalculatedValue>> }
>;

export type EntityType = "CHARACTER" | "LOCATION" | "ORGANIZATION" | "ITEM";

export interface EntityFieldSchema {
  projectId: string;
  entityType: EntityType;
  fieldSchema: FieldDefinition[];
  showSheetOnWiki: boolean;
}

/**
 * A built-in type's wiki setting, from GET
 * /projects/:slug/entity-schemas/:entityType/wiki. A type whose fields were
 * never saved reads as on.
 */
export interface SheetOnWikiSetting {
  showSheetOnWiki: boolean;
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
  /**
   * Whether the public wiki shows the type's sheet fields and calculated
   * values. While off, the wiki shows the summary fields only.
   */
  showSheetOnWiki: boolean;
  /**
   * Whether its records are characters, such as droids or creatures: they can
   * speak in conversations, give quests, and appear on a quest's cards.
   */
  actsAsCharacter: boolean;
  /** Which ready-made type it is, also after a rename; null for your own. */
  readyMade: ReadyMadeType | null;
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
