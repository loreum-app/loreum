import { BadRequestException } from "@nestjs/common";
import { ApiProperty, ApiPropertyOptional } from "@nestjs/swagger";
import { Type } from "class-transformer";
import {
  ArrayNotEmpty,
  ArrayUnique,
  IsArray,
  IsBoolean,
  IsIn,
  IsInt,
  IsNumber,
  IsOptional,
  IsPositive,
  IsString,
  Max,
  MaxLength,
  Min,
  MinLength,
  ValidateIf,
  ValidateNested,
} from "class-validator";
import { randomBytes } from "crypto";
import {
  DICE_PATTERN,
  checkFormulas,
  evaluateSheet,
  formulaLinkReads,
  formatFieldValue,
  formulaInputs,
  isFormulaError,
  isTableRows,
  listInWords,
  type EvaluateOptions,
  type LinkedType,
} from "@loreum/references";
import {
  QUEST_REF_TARGET,
  WORLD_KIND_RULES,
  type BuiltInEntityType,
} from "@loreum/types";
import type {
  FieldDefinition,
  FieldPlacement,
  FieldType,
  NumberFormat,
  TableColumn,
  TableColumnType,
  TableRow,
} from "@loreum/types";
import type { Prisma } from "../../generated/prisma/client";
import { BUILT_IN_TYPE_PLURALS } from "../common/utils/built-in-entity-type";

export type {
  FieldDefinition,
  FieldPlacement,
  FieldType,
  NumberFormat,
  TableColumn,
  TableColumnType,
  TableRow,
};

export const FIELD_TYPES = [
  "text",
  "textarea",
  "number",
  "boolean",
  "select",
  "multi_select",
  "date",
  "url",
  "entity_ref",
  "dice",
  "pool",
  "table",
  "calculated",
] as const satisfies readonly FieldType[];

export const TABLE_COLUMN_TYPES = [
  "text",
  "number",
  "dice",
  "select",
  "multi_select",
  "boolean",
  "entity_ref",
  "calculated",
] as const satisfies readonly TableColumnType[];

/** Most columns a table can have. */
export const MAX_TABLE_COLUMNS = 20;
/** Most rows a table can hold. */
export const MAX_TABLE_ROWS = 200;
/** Longest text a table cell can hold, in characters. */
export const MAX_CELL_TEXT = 1000;

export const NUMBER_FORMATS = [
  "plain",
  "signed",
  "percent",
  "target",
] as const satisfies readonly NumberFormat[];

export const FIELD_DISPLAYS = ["cell", "box"] as const;

export const POOL_STYLES = ["bar", "pips", "count"] as const;

/** Most tick boxes a pool shown as pips can have. */
export const MAX_PIPS = 30;

/** Most digits a number can show after the point. */
export const MAX_DECIMALS = 6;

export const FIELD_PLACEMENTS = [
  "summary",
  "sheet",
] as const satisfies readonly FieldPlacement[];

/**
 * Format for newly added keys, as the web editor derives them from labels.
 * Keys already stored keep their original spelling: entity values are keyed
 * by them, so rejecting them would make the schema unsaveable.
 */
export const FIELD_KEY_PATTERN = /^[a-z0-9]+(?:_[a-z0-9]+)*$/;

/** Most kinds a type can define, and the longest kind name. */
export const MAX_KINDS = 50;
export const KIND_MAX_LENGTH = 60;

/** The field types each type-specific option applies to. */
const OPTION_TYPES = {
  unit: ["number", "calculated"],
  min: ["number"],
  max: ["number"],
  step: ["number"],
  format: ["number", "calculated"],
  decimals: ["number", "calculated", "pool"],
  display: ["number", "calculated"],
  boxNote: ["number", "calculated"],
  poolStyle: ["pool"],
  maxFormula: ["pool"],
  formula: ["calculated"],
  columns: ["table"],
} as const satisfies Partial<Record<keyof FieldDefinition, FieldType[]>>;

/** The column types each column option applies to. */
const COLUMN_OPTION_TYPES = {
  options: ["select", "multi_select"],
  entityTypeId: ["entity_ref"],
  unit: ["number", "calculated"],
  format: ["number", "calculated"],
  decimals: ["number", "calculated"],
  min: ["number"],
  max: ["number"],
  formula: ["calculated"],
} as const satisfies Partial<Record<keyof TableColumn, TableColumnType[]>>;

const FINITE = { allowNaN: false, allowInfinity: false } as const;

function hasOptions(type: string): boolean {
  return type === "select" || type === "multi_select";
}

export class TableColumnDto implements TableColumn {
  @ApiProperty({ example: "range" })
  @IsString()
  @MinLength(1)
  @MaxLength(64)
  key!: string;

  @ApiProperty({ example: "Range" })
  @IsString()
  @MinLength(1)
  @MaxLength(100)
  label!: string;

  @ApiProperty({ enum: TABLE_COLUMN_TYPES, example: "number" })
  @IsIn(TABLE_COLUMN_TYPES)
  type!: TableColumnType;

  @ApiPropertyOptional({
    description: "select and multi_select columns: the choices",
    example: ["Fixed", "Gimbal", "Turret"],
  })
  @IsOptional()
  @IsArray()
  @ArrayUnique()
  @IsString({ each: true })
  @MinLength(1, { each: true })
  options?: string[];

  @ApiPropertyOptional({
    description:
      'entity_ref columns: the type of record a cell links to, "CHARACTER", "LOCATION", "ORGANIZATION", "QUEST" in a world with quests, or a custom type id or slug (stored as its id)',
  })
  @IsOptional()
  @IsString()
  @MaxLength(100)
  entityTypeId?: string;

  @ApiPropertyOptional({ description: "number and calculated columns" })
  @IsOptional()
  @IsString()
  @MinLength(1)
  @MaxLength(24)
  unit?: string;

  @ApiPropertyOptional({
    enum: NUMBER_FORMATS,
    description: "number and calculated columns",
  })
  @IsOptional()
  @IsIn(NUMBER_FORMATS)
  format?: NumberFormat;

  @ApiPropertyOptional({ description: "number and calculated columns" })
  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(MAX_DECIMALS)
  decimals?: number;

  @ApiPropertyOptional({ description: "number columns" })
  @IsOptional()
  @IsNumber(FINITE)
  min?: number;

  @ApiPropertyOptional({ description: "number columns" })
  @IsOptional()
  @IsNumber(FINITE)
  max?: number;

  @ApiPropertyOptional({
    description:
      "calculated columns (required): the formula, over the row's columns and the record's fields",
    example: "weapon.dps",
  })
  @IsOptional()
  @IsString()
  formula?: string;
}

export class FieldDefinitionDto implements FieldDefinition {
  @ApiProperty({ example: "shield_strength" })
  @IsString()
  @MinLength(1)
  @MaxLength(64)
  key!: string;

  @ApiProperty({ example: "Shield strength" })
  @IsString()
  @MinLength(1)
  @MaxLength(100)
  label!: string;

  @ApiProperty({ enum: FIELD_TYPES, example: "number" })
  @IsIn(FIELD_TYPES)
  type!: FieldType;

  @ApiPropertyOptional({ example: ["Light", "Medium", "Heavy"] })
  @ValidateIf((field: FieldDefinitionDto) => hasOptions(field.type))
  @IsArray()
  @ArrayNotEmpty({ message: "select fields need at least one option" })
  @ArrayUnique()
  @IsString({ each: true })
  @MinLength(1, { each: true })
  options?: string[];

  @ApiPropertyOptional({
    description:
      'entity_ref only: the records the picker offers, "CHARACTER", "LOCATION", "ORGANIZATION", "QUEST" in a world with quests, or a custom type id or slug (stored as its id)',
  })
  @IsOptional()
  @IsString()
  @MaxLength(100)
  entityTypeId?: string;

  /**
   * Accepted from older clients and converted to entityTypeId on save:
   * "characters", "locations", "organizations", or a custom type slug.
   */
  @ApiPropertyOptional({
    deprecated: true,
    description: "Use entityTypeId. Converted to it on save.",
  })
  @IsOptional()
  @IsString()
  @MaxLength(100)
  entityTypeSlug?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsBoolean()
  required?: boolean;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(500)
  description?: string;

  @ApiPropertyOptional({ description: "Number fields only", example: "MJ" })
  @IsOptional()
  @IsString()
  @MinLength(1)
  @MaxLength(24)
  unit?: string;

  @ApiPropertyOptional({ description: "Number fields only", example: 0 })
  @IsOptional()
  @IsNumber(FINITE)
  min?: number;

  @ApiPropertyOptional({ description: "Number fields only", example: 100 })
  @IsOptional()
  @IsNumber(FINITE)
  max?: number;

  @ApiPropertyOptional({
    description: "Number fields only; an input hint, values are not rounded",
    example: 1,
  })
  @IsOptional()
  @IsNumber(FINITE)
  @IsPositive()
  step?: number;

  @ApiPropertyOptional({
    enum: NUMBER_FORMATS,
    description:
      'Number and calculated fields: how the number reads. "signed" shows its sign (+3, −1); "percent" is stored as a fraction (0.253) and shown as 25.3%; "target" is a roll to beat, stored as 3 and shown as 3+. Plain when left out.',
    example: "signed",
  })
  @IsOptional()
  @IsIn(NUMBER_FORMATS)
  format?: NumberFormat;

  @ApiPropertyOptional({
    description:
      "Number, calculated, and pool fields: digits shown after the point, 0 to 6. Display only; values are not rounded.",
    example: 1,
  })
  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(MAX_DECIMALS)
  decimals?: number;

  @ApiPropertyOptional({
    enum: FIELD_DISPLAYS,
    description:
      'Number and calculated fields: "box" shows a large score box on the sheet, "cell" (the default) a grid cell.',
    example: "box",
  })
  @IsOptional()
  @IsIn(FIELD_DISPLAYS)
  display?: "cell" | "box";

  @ApiPropertyOptional({
    description:
      'A box\'s second line: the key of a calculated field of the same type and kind, such as strength_modifier. Needs display "box".',
    example: "strength_modifier",
  })
  @IsOptional()
  @IsString()
  @MinLength(1)
  @MaxLength(64)
  boxNote?: string;

  @ApiPropertyOptional({
    enum: POOL_STYLES,
    description: `Pool fields: a bar (the default), tick boxes ("pips", a maximum of ${MAX_PIPS} at most), or a count such as 31 / 45.`,
    example: "bar",
  })
  @IsOptional()
  @IsIn(POOL_STYLES)
  poolStyle?: "bar" | "pips" | "count";

  @ApiPropertyOptional({
    description:
      "Pool fields: a formula for the maximum, such as stamina * 20. Values then store only current.",
    example: "stamina * 20",
  })
  @IsOptional()
  @IsString()
  maxFormula?: string;

  @ApiPropertyOptional({
    description:
      "Calculated fields (required): the formula, over field keys, such as damage * hits / cooldown.",
    example: "damage * hits / cooldown",
  })
  @IsOptional()
  @IsString()
  formula?: string;

  @ApiPropertyOptional({
    type: [TableColumnDto],
    description: `Table fields (required): the columns, in order, 1 to ${MAX_TABLE_COLUMNS}.`,
  })
  @IsOptional()
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => TableColumnDto)
  columns?: TableColumnDto[];

  /** Refused with a message naming display "box" and boxNote, its replacement. */
  @ApiPropertyOptional({
    deprecated: true,
    description:
      'Refused since 0.13: use display "box" with a calculated boxNote.',
  })
  @IsOptional()
  @IsBoolean()
  abilityModifier?: boolean;

  /** Refused with a message naming format "signed", its replacement. */
  @ApiPropertyOptional({
    deprecated: true,
    description: 'Refused since 0.13: use format "signed".',
  })
  @IsOptional()
  @IsBoolean()
  signed?: boolean;

  @ApiPropertyOptional({
    description: "Section the field is grouped under",
    example: "Defense",
  })
  @IsOptional()
  @IsString()
  @MinLength(1)
  @MaxLength(60)
  section?: string;

  @ApiPropertyOptional({
    enum: FIELD_PLACEMENTS,
    description:
      "Where a record's page shows the field: the summary beside the article, or the sheet in the main column. The summary when left out.",
    example: "sheet",
  })
  @IsOptional()
  @IsIn(FIELD_PLACEMENTS)
  placement?: FieldPlacement;

  @ApiPropertyOptional({
    description:
      "The kind the field belongs to, one of the type's kinds; only entities of that kind have it. Leave out for every entity of the type.",
    example: "Droid",
  })
  @IsOptional()
  @IsString()
  @MinLength(1)
  @MaxLength(KIND_MAX_LENGTH)
  kind?: string;
}

export class UpsertFieldSchemaDto {
  @IsArray()
  @ArrayUnique((field: FieldDefinitionDto) => field.key, {
    message: "fieldSchema keys must be unique",
  })
  @ValidateNested({ each: true })
  @Type(() => FieldDefinitionDto)
  fieldSchema!: FieldDefinitionDto[];

  @ApiPropertyOptional({
    description:
      "The type's kinds, in order, saved with the fields as one change. Left out keeps them.",
    example: ["Droid", "Clone"],
  })
  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  kinds?: string[];

  @ApiPropertyOptional({
    description:
      "Whether the public wiki shows the type's sheet fields and calculated values. While off, the wiki shows its summary fields only.",
    example: true,
  })
  @IsOptional()
  @IsBoolean()
  showSheetOnWiki?: boolean;
}

/** A built-in type's wiki switch on its own; its fields and kinds stay. */
export class UpdateSheetOnWikiDto {
  @ApiProperty({
    description:
      "Whether the public wiki shows the type's sheet fields and calculated values.",
    example: true,
  })
  @IsBoolean()
  showSheetOnWiki!: boolean;
}

export class UpdateKindsDto {
  @ApiProperty({ example: ["Droid", "Clone"] })
  @IsArray()
  @IsString({ each: true })
  kinds!: string[];
}

/** Built-in entity types an entity_ref field can be limited to. */
export const BUILT_IN_REF_TYPES = ["CHARACTER", "LOCATION", "ORGANIZATION"];

/** The plural route slugs older schemas stored for the built-in types. */
const LEGACY_BUILT_IN_SLUGS: Record<string, string> = {
  characters: "CHARACTER",
  locations: "LOCATION",
  organizations: "ORGANIZATION",
};

/** A field definition as received, possibly with the legacy slug target. */
type IncomingField = FieldDefinition & { entityTypeSlug?: string };

/**
 * Rules shared by REST and MCP: unique keys, options for select types,
 * type-specific options only on their types (see OPTION_TYPES) with min no
 * greater than max, a formula on every calculated field, box notes that name
 * a calculated field of the same kind, non-blank sections, a reference target
 * only on entity_ref fields, and the key format for keys not already in the
 * stored schema. The 0.12 options abilityModifier and signed are refused with
 * their replacements. Formulas are checked once the schema is prepared (see
 * assertValidFormulas).
 */
function assertValidFieldSchema(
  fields: IncomingField[],
  stored: readonly FieldDefinition[],
): void {
  const storedKeys = new Set(stored.map((f) => f.key));
  const seen = new Set<string>();
  for (const field of fields) {
    if (!storedKeys.has(field.key) && !FIELD_KEY_PATTERN.test(field.key)) {
      throw new BadRequestException(
        `Field key "${field.key}" must be lowercase letters, digits and single underscores (e.g. eye_color).`,
      );
    }
    if (seen.has(field.key)) {
      throw new BadRequestException(
        `Field key "${field.key}" is used more than once.`,
      );
    }
    seen.add(field.key);
    if (hasOptions(field.type) && !field.options?.length) {
      throw new BadRequestException(
        `Field "${field.key}" is a ${field.type} field and needs at least one option.`,
      );
    }
    if (field.abilityModifier !== undefined) {
      throw new BadRequestException(
        `Field "${field.key}" uses abilityModifier, which is no longer supported. Use display "box" with a boxNote naming a calculated field, such as ${field.key}_modifier with the formula floor((${field.key} - 10) / 2).`,
      );
    }
    if (field.signed !== undefined) {
      throw new BadRequestException(
        `Field "${field.key}" uses signed, which is no longer supported. Use format "signed" instead.`,
      );
    }
    for (const [option, types] of Object.entries(OPTION_TYPES)) {
      if (
        field[option as keyof typeof OPTION_TYPES] !== undefined &&
        !(types as readonly string[]).includes(field.type)
      ) {
        throw new BadRequestException(
          `Field "${field.key}" is a ${field.type} field; ${option} only applies to ${listInWords(types).replace(/ and /, " or ")} fields.`,
        );
      }
    }
    if (
      field.decimals !== undefined &&
      (!Number.isInteger(field.decimals) ||
        field.decimals < 0 ||
        field.decimals > MAX_DECIMALS)
    ) {
      throw new BadRequestException(
        `Field "${field.key}" shows ${field.decimals} decimals; choose a whole number from 0 to ${MAX_DECIMALS}.`,
      );
    }
    if (field.type === "calculated" && !field.formula?.trim()) {
      throw new BadRequestException(
        `Field "${field.key}" is a calculated field and needs a formula, such as damage * hits / cooldown.`,
      );
    }
    if (field.boxNote !== undefined) assertValidBoxNote(field, fields);
    if (field.type === "table") {
      assertValidTable(
        field,
        fields,
        stored.find((f) => f.key === field.key),
      );
    }
    if (
      field.type !== "entity_ref" &&
      (field.entityTypeId !== undefined || field.entityTypeSlug !== undefined)
    ) {
      throw new BadRequestException(
        `Field "${field.key}" is a ${field.type} field; entityTypeId only applies to entity_ref fields.`,
      );
    }
    if (
      field.min !== undefined &&
      field.max !== undefined &&
      field.min > field.max
    ) {
      throw new BadRequestException(
        `Field "${field.key}" has a minimum (${field.min}) greater than its maximum (${field.max}).`,
      );
    }
    if (field.section !== undefined && !field.section.trim()) {
      throw new BadRequestException(
        `Field "${field.key}" has a blank section name. Leave it out to show the field without a section.`,
      );
    }
  }
}

/** A box note names a calculated field of the same kind, on a field shown as a box. */
function assertValidBoxNote(
  field: FieldDefinition,
  fields: FieldDefinition[],
): void {
  if (field.display !== "box") {
    throw new BadRequestException(
      `Field "${field.key}" has a boxNote but isn't shown as a box; set display to "box".`,
    );
  }
  const note = fields.find((f) => f.key === field.boxNote);
  if (!note) {
    throw new BadRequestException(
      `Field "${field.key}" has the box note "${field.boxNote}", which is not a field of this type.`,
    );
  }
  if (note.type !== "calculated") {
    throw new BadRequestException(
      `Field "${field.key}" has the box note "${note.key}", which is a ${note.type} field; a box note must be a calculated field.`,
    );
  }
  if ((note.kind?.trim() || undefined) !== (field.kind?.trim() || undefined)) {
    throw new BadRequestException(
      `Field "${field.key}" has the box note "${note.key}", which belongs to ${note.kind ? `the kind "${note.kind}"` : "every kind"}; a box note must belong to the same kind as its box.`,
    );
  }
}

/**
 * A table has 1 to MAX_TABLE_COLUMNS columns with unique keys, none equal to
 * a field key of the type, so a bare name in a formula has one meaning. Each
 * column has a known type, its options only where they apply, choices for a
 * select column, and a formula for a calculated column. New column keys
 * follow the field key format; keys already stored for the table are kept.
 * A table is always on the sheet.
 */
function assertValidTable(
  field: FieldDefinition,
  fields: readonly FieldDefinition[],
  stored: FieldDefinition | undefined,
): void {
  const table = `Table "${field.key}"`;
  if (field.placement === "summary") {
    throw new BadRequestException(
      `${table} is set to show in the summary, but tables are always on the sheet; leave placement out or set it to "sheet".`,
    );
  }
  const columns: unknown[] = Array.isArray(field.columns) ? field.columns : [];
  if (columns.length === 0) {
    throw new BadRequestException(
      `${table} needs at least one column, such as { "key": "name", "label": "Name", "type": "text" }.`,
    );
  }
  if (columns.length > MAX_TABLE_COLUMNS) {
    throw new BadRequestException(
      `${table} has ${columns.length} columns; a table can have at most ${MAX_TABLE_COLUMNS}.`,
    );
  }
  const storedColumnKeys = new Set(
    stored?.type === "table" ? (stored.columns ?? []).map((c) => c.key) : [],
  );
  const fieldKeys = new Set(fields.map((f) => f.key));
  const seen = new Set<string>();
  for (const raw of columns) {
    const column = raw as Partial<TableColumn> | null;
    if (
      column === null ||
      typeof column !== "object" ||
      typeof column.key !== "string" ||
      column.key.length < 1 ||
      column.key.length > 64 ||
      typeof column.label !== "string" ||
      !column.label.trim() ||
      column.label.length > 100
    ) {
      throw new BadRequestException(
        `${table} has a column without a key (1 to 64 characters) and a label (1 to 100 characters).`,
      );
    }
    const name = `Column "${column.key}" of table "${field.key}"`;
    if (
      !storedColumnKeys.has(column.key) &&
      !FIELD_KEY_PATTERN.test(column.key)
    ) {
      throw new BadRequestException(
        `${name} must be lowercase letters, digits and single underscores (e.g. armour_penetration).`,
      );
    }
    if (seen.has(column.key)) {
      throw new BadRequestException(
        `${table} has the column key "${column.key}" more than once.`,
      );
    }
    seen.add(column.key);
    if (fieldKeys.has(column.key)) {
      throw new BadRequestException(
        `${table} has a column "${column.key}", which is also a field of this type; rename one so each name in a formula has one meaning.`,
      );
    }
    if (!(TABLE_COLUMN_TYPES as readonly string[]).includes(column.type!)) {
      throw new BadRequestException(
        `${name} has the type "${String(column.type)}"; a column can be ${listInWords(TABLE_COLUMN_TYPES).replace(/, and /, ", or ")}.`,
      );
    }
    for (const [option, types] of Object.entries(COLUMN_OPTION_TYPES)) {
      if (
        column[option as keyof typeof COLUMN_OPTION_TYPES] !== undefined &&
        !(types as readonly string[]).includes(column.type!)
      ) {
        throw new BadRequestException(
          `${name} is a ${column.type} column; ${option} only applies to ${listInWords(types).replace(/ and /, " or ")} columns.`,
        );
      }
    }
    if (hasOptions(column.type!) && !column.options?.length) {
      throw new BadRequestException(
        `${name} is a ${column.type} column and needs at least one option.`,
      );
    }
    if (column.type === "calculated" && !column.formula?.trim()) {
      throw new BadRequestException(
        `${name} is a calculated column and needs a formula, such as damage * hits / cooldown.`,
      );
    }
    if (
      column.decimals !== undefined &&
      (!Number.isInteger(column.decimals) ||
        column.decimals < 0 ||
        column.decimals > MAX_DECIMALS)
    ) {
      throw new BadRequestException(
        `${name} shows ${column.decimals} decimals; choose a whole number from 0 to ${MAX_DECIMALS}.`,
      );
    }
    if (
      column.min !== undefined &&
      column.max !== undefined &&
      column.min > column.max
    ) {
      throw new BadRequestException(
        `${name} has a minimum (${column.min}) greater than its maximum (${column.max}).`,
      );
    }
  }
}

/**
 * Every formula in a prepared schema parses, reads fields that exist (of the
 * formula's own kind, or of none, and of the linked type for `weapon.dps`),
 * and takes part in no loop.
 */
function assertValidFormulas(
  fields: FieldDefinition[],
  linkedType: (entityTypeId: string) => LinkedType | undefined,
): void {
  const [problem] = checkFormulas(fields, { linkedType });
  if (!problem) return;
  throw new BadRequestException(
    problem.cycle
      ? `These formulas use each other in a loop: ${problem.message}`
      : `The formula for ${problem.label} can't be saved: ${problem.message}`,
  );
}

/** The type whose schema is being saved: a built-in type or a custom type's id, and its name. */
export interface SchemaOwner {
  entityTypeId: string;
  name: string;
}

/** A type another schema can link to, with its name and fields. */
interface LinkableType extends LinkedType {
  entityTypeId: string;
  fields: FieldDefinition[];
}

/**
 * The world's types with the given ids, or every type when `ids` is
 * undefined: built-in types from their schema rows (a type without a row has
 * no fields) and custom types from the project's item types.
 */
async function loadLinkableTypes(
  db: Prisma.TransactionClient,
  projectId: string,
  ids?: readonly string[],
): Promise<LinkableType[]> {
  const builtIn = BUILT_IN_REF_TYPES.filter((t) => !ids || ids.includes(t));
  const custom = ids?.filter(
    (id) => !BUILT_IN_REF_TYPES.includes(id) && id !== QUEST_REF_TARGET,
  );
  const [schemaRows, itemTypes] = await Promise.all([
    builtIn.length
      ? db.entityFieldSchema.findMany({
          where: {
            projectId,
            entityType: { in: builtIn as BuiltInEntityType[] },
          },
          select: { entityType: true, fieldSchema: true },
        })
      : [],
    !custom || custom.length
      ? db.itemType.findMany({
          where: { projectId, ...(custom && { id: { in: custom } }) },
          select: { id: true, name: true, fieldSchema: true },
        })
      : [],
  ]);
  return [
    ...builtIn.map((type) => ({
      entityTypeId: type,
      name: BUILT_IN_TYPE_PLURALS[type as BuiltInEntityType],
      fields: readFieldSchema(
        schemaRows.find((row) => row.entityType === type)?.fieldSchema,
      ),
    })),
    ...itemTypes.map((type) => ({
      entityTypeId: type.id,
      name: type.name,
      fields: readFieldSchema(type.fieldSchema),
    })),
    // Quests have no custom fields, so no formula can read one.
    ...(ids?.includes(QUEST_REF_TARGET)
      ? [{ entityTypeId: QUEST_REF_TARGET, name: "Quests", fields: [] }]
      : []),
  ];
}

/**
 * Refuses a new reference to quests in a world that can't have them: its
 * kind has none, or quests are turned off on this server.
 */
async function assertCanReferToQuests(
  db: Prisma.TransactionClient,
  projectId: string,
  questsEnabled: boolean,
  subject: string,
): Promise<void> {
  if (questsEnabled) {
    const { kind } = await db.project.findUniqueOrThrow({
      where: { id: projectId },
      select: { kind: true },
    });
    if (WORLD_KIND_RULES[kind].hasQuests) return;
  }
  throw new BadRequestException(
    `${subject} refers to quests, which this world doesn't have.`,
  );
}

/**
 * The first field or column that refers to quests and didn't in the stored
 * schema, named for an error message, or null.
 */
function newQuestReference(
  fields: readonly FieldDefinition[],
  stored: readonly FieldDefinition[],
): string | null {
  for (const field of fields) {
    const before = stored.find((f) => f.key === field.key);
    if (
      field.entityTypeId === QUEST_REF_TARGET &&
      before?.entityTypeId !== QUEST_REF_TARGET
    ) {
      return `Field "${field.key}"`;
    }
    for (const column of field.columns ?? []) {
      if (
        column.entityTypeId === QUEST_REF_TARGET &&
        before?.columns?.find((c) => c.key === column.key)?.entityTypeId !==
          QUEST_REF_TARGET
      ) {
        return `Column "${column.key}" of table "${field.key}"`;
      }
    }
  }
  return null;
}

/**
 * Refuses to remove a field that another type's formula reads through a
 * link, naming the formula: "Ships › Hardpoints › DPS reads Ship weapons ›
 * DPS." Reads by the type's own formulas are checked with its formulas.
 */
async function assertRemovedFieldsUnread(
  db: Prisma.TransactionClient,
  projectId: string,
  owner: SchemaOwner,
  stored: readonly FieldDefinition[],
  prepared: readonly FieldDefinition[],
): Promise<void> {
  const kept = new Set(prepared.map((f) => f.key));
  const removed = new Map(
    stored.filter((f) => !kept.has(f.key)).map((f) => [f.key, f]),
  );
  if (!removed.size) return;
  const others = (await loadLinkableTypes(db, projectId)).filter(
    (type) => type.entityTypeId !== owner.entityTypeId,
  );
  for (const other of others) {
    for (const read of formulaLinkReads(other.fields)) {
      const field = removed.get(read.member);
      if (read.entityTypeId !== owner.entityTypeId || !field) continue;
      throw new BadRequestException(
        `${field.label} can't be removed while another type's formula reads it: ${other.name} › ${read.label} reads ${owner.name} › ${field.label}. Change that formula first.`,
      );
    }
  }
}

/**
 * Checks a schema and returns it as it should be stored: plain copies with
 * section, unit, and formulas trimmed (so "Defense " and "Defense" are one
 * section), tables placed on the sheet, and each entity_ref target, of a
 * field or a table column, as an id. An `entityTypeId` may give a custom
 * type's current slug instead of its id, and a legacy `entityTypeSlug` is
 * converted to the built-in type or the project's custom type it names. A new
 * target must be a built-in type, a custom type in the project, or
 * QUEST_REF_TARGET in a world that can have quests; a target
 * already stored for the same field or column is kept even if its type was
 * deleted since, so the schema stays saveable (the picker then offers any
 * entity).
 *
 * Formulas that read through a link (`weapon.dps`) are checked against the
 * linked type's fields. With `owner`, the type being saved, a link to the
 * type itself reads the new fields, and a field that another type's formula
 * reads through a link can't be removed.
 */
export async function prepareFieldSchema(
  db: Prisma.TransactionClient,
  projectId: string,
  fields: IncomingField[],
  stored: FieldDefinition[],
  kinds: readonly string[] = [],
  owner?: SchemaOwner,
  /** Whether quests are on (QUESTS_ENABLED); needed to refer to them. */
  questsEnabled = false,
): Promise<FieldDefinition[]> {
  assertValidFieldSchema(fields, stored);
  const questReference = newQuestReference(fields, stored);
  if (questReference !== null) {
    await assertCanReferToQuests(db, projectId, questsEnabled, questReference);
  }
  for (const field of fields) {
    if (field.kind !== undefined && !kinds.includes(field.kind.trim())) {
      throw new BadRequestException(
        `Field "${field.key}" belongs to the kind "${field.kind}", which this type doesn't define. Add the kind first.`,
      );
    }
  }

  const isCustomTarget = (target: string | undefined) =>
    target !== undefined &&
    !BUILT_IN_REF_TYPES.includes(target) &&
    target !== QUEST_REF_TARGET;
  const needsLookup = fields.some(
    (f) =>
      (f.entityTypeSlug !== undefined &&
        LEGACY_BUILT_IN_SLUGS[f.entityTypeSlug] === undefined) ||
      isCustomTarget(f.entityTypeId) ||
      (f.columns ?? []).some((c) => isCustomTarget(c.entityTypeId)),
  );
  const customTypes = needsLookup
    ? await db.itemType.findMany({
        where: { projectId },
        select: { id: true, slug: true },
      })
    : [];

  /** A target given by id or custom type slug, as its id; checked when new. */
  const resolveTarget = (
    target: string,
    storedTarget: string | undefined,
    subject: string,
  ): string => {
    if (!isCustomTarget(target)) return target;
    if (customTypes.some((t) => t.id === target)) return target;
    const bySlug = customTypes.find((t) => t.slug === target);
    if (bySlug) return bySlug.id;
    if (storedTarget === target) return target;
    throw new BadRequestException(
      `${subject} refers to entity type "${target}", which is not a built-in type or a custom type in this world.`,
    );
  };

  const prepared = fields.map(({ entityTypeSlug, ...field }) => {
    const copy: FieldDefinition = { ...field };
    const storedField = stored.find((f) => f.key === copy.key);
    if (copy.section !== undefined) copy.section = copy.section.trim();
    if (copy.unit !== undefined) copy.unit = copy.unit.trim();
    if (copy.kind !== undefined) copy.kind = copy.kind.trim();
    if (copy.formula !== undefined) copy.formula = copy.formula.trim();
    if (copy.maxFormula !== undefined) copy.maxFormula = copy.maxFormula.trim();

    if (copy.entityTypeId === undefined && entityTypeSlug !== undefined) {
      const target =
        LEGACY_BUILT_IN_SLUGS[entityTypeSlug] ??
        customTypes.find((t) => t.slug === entityTypeSlug)?.id;
      if (!target) {
        throw new BadRequestException(
          `Field "${copy.key}" refers to "${entityTypeSlug}", which is not a type in this world.`,
        );
      }
      copy.entityTypeId = target;
    } else if (copy.entityTypeId !== undefined) {
      copy.entityTypeId = resolveTarget(
        copy.entityTypeId,
        storedField?.entityTypeId,
        `Field "${copy.key}"`,
      );
    }

    if (copy.type === "table") {
      copy.placement = "sheet";
      copy.columns = (copy.columns ?? []).map((column) => {
        const prepared: TableColumn = { ...column };
        if (prepared.unit !== undefined) prepared.unit = prepared.unit.trim();
        if (prepared.formula !== undefined) {
          prepared.formula = prepared.formula.trim();
        }
        if (prepared.entityTypeId !== undefined) {
          prepared.entityTypeId = resolveTarget(
            prepared.entityTypeId,
            storedField?.columns?.find((c) => c.key === column.key)
              ?.entityTypeId,
            `Column "${column.key}" of table "${copy.key}"`,
          );
        }
        return prepared;
      });
    }
    return copy;
  });

  const linkedIds = [
    ...new Set(formulaLinkReads(prepared).map((read) => read.entityTypeId)),
  ].filter((id) => id !== owner?.entityTypeId);
  const linkable = linkedIds.length
    ? await loadLinkableTypes(db, projectId, linkedIds)
    : [];
  assertValidFormulas(prepared, (entityTypeId) =>
    entityTypeId === owner?.entityTypeId
      ? { name: owner.name, fields: prepared }
      : linkable.find((type) => type.entityTypeId === entityTypeId),
  );
  if (owner) {
    await assertRemovedFieldsUnread(db, projectId, owner, stored, prepared);
  }
  return prepared;
}

/** A prepared schema as the JSON column stores it: plain copies of fields and columns. */
export function fieldSchemaJson(
  fields: readonly FieldDefinition[],
): Prisma.InputJsonValue {
  return fields.map(({ columns, ...field }) => ({
    ...field,
    ...(columns && { columns: columns.map((column) => ({ ...column })) }),
  }));
}

/**
 * A stored schema column read back as definitions. The column is JSON written
 * through the validated DTOs, so this only drops entries that are not shaped
 * like a definition at all, rather than trusting a cast.
 */
export function readFieldSchema(value: unknown): FieldDefinition[] {
  if (!Array.isArray(value)) return [];
  return value.filter(
    (f): f is FieldDefinition =>
      f !== null &&
      typeof f === "object" &&
      typeof (f as FieldDefinition).key === "string" &&
      typeof (f as FieldDefinition).label === "string" &&
      typeof (f as FieldDefinition).type === "string",
  );
}

function describeValue(value: unknown): string {
  if (Array.isArray(value)) return "a list";
  if (value === null) return "null";
  return `a ${typeof value}`;
}

function isHttpUrl(value: string): boolean {
  try {
    const { protocol } = new URL(value);
    return protocol === "http:" || protocol === "https:";
  } catch {
    return false;
  }
}

function checkValue(field: FieldDefinition, value: unknown): string | null {
  switch (field.type) {
    case "number":
      if (typeof value !== "number" || !Number.isFinite(value)) {
        return `must be a number, got ${describeValue(value)}`;
      }
      if (field.min !== undefined && value < field.min) {
        return `must be at least ${field.min}, got ${value}`;
      }
      if (field.max !== undefined && value > field.max) {
        return `must be at most ${field.max}, got ${value}`;
      }
      return null;
    case "boolean":
      return typeof value === "boolean"
        ? null
        : `must be true or false, got ${describeValue(value)}`;
    case "select":
      if (typeof value !== "string") {
        return `must be one of the options, got ${describeValue(value)}`;
      }
      return field.options?.includes(value)
        ? null
        : `"${value}" is not one of the options (${(field.options ?? []).join(", ")})`;
    case "multi_select": {
      if (!Array.isArray(value) || !value.every((v) => typeof v === "string")) {
        return `must be a list of options, got ${describeValue(value)}`;
      }
      const unknown = value.filter((v) => !field.options?.includes(v));
      return unknown.length
        ? `"${unknown.join('", "')}" ${unknown.length === 1 ? "is" : "are"} not among the options (${(field.options ?? []).join(", ")})`
        : null;
    }
    case "entity_ref":
      return typeof value === "string" && value.length > 0
        ? null
        : `must be ${field.entityTypeId === QUEST_REF_TARGET ? "a quest" : "an entity"} id, got ${describeValue(value)}`;
    case "dice":
      return typeof value === "string" && DICE_PATTERN.test(value.trim())
        ? null
        : `must be a dice expression such as 2d6+1, D6, or 3, got ${typeof value === "string" ? `"${value}"` : describeValue(value)}`;
    case "url":
      // The public wiki renders the value as a link, so javascript: and
      // data: URLs must never be stored.
      return typeof value === "string" && isHttpUrl(value)
        ? null
        : "must be a web address starting with http:// or https://";
    default:
      return typeof value === "string"
        ? null
        : `must be text, got ${describeValue(value)}`;
  }
}

/** "DPS is calculated from Damage, Hits, and Cooldown; change those instead." */
function calculatedWriteRefusal(
  field: FieldDefinition,
  schema: FieldDefinition[],
): string {
  const byKey = new Map(schema.map((f) => [f.key, f]));
  const inputs = formulaInputs(field.formula ?? "").map(
    (key) => byKey.get(key)?.label ?? key,
  );
  return inputs.length
    ? `${field.label} is calculated from ${listInWords(inputs)}; change those instead`
    : `${field.label} is calculated; it can't be set`;
}

/** A pool value as written: `{ current, max }`, either part optional. */
function poolChange(
  value: unknown,
): { current?: number; max?: number } | string {
  if (value === null || typeof value !== "object" || Array.isArray(value)) {
    return `must be a pool such as { "current": 31, "max": 45 }, got ${describeValue(value)}`;
  }
  const change: { current?: number; max?: number } = {};
  for (const [part, n] of Object.entries(value)) {
    if (part !== "current" && part !== "max") {
      return `takes only current and max, got "${part}"`;
    }
    if (typeof n !== "number" || !Number.isFinite(n)) {
      return `${part} must be a number, got ${describeValue(n)}`;
    }
    change[part] = n;
  }
  return change;
}

/**
 * A pool merged over the stored pool, so { "current": 20 } changes only the
 * current value. A pool with a calculated maximum stores only current; its
 * maximum is checked once every change is merged (see mergeCustomFields).
 */
function mergePool(
  field: FieldDefinition,
  stored: unknown,
  value: unknown,
): { current: number; max?: number } | string {
  const change = poolChange(value);
  if (typeof change === "string") return change;
  if (field.maxFormula !== undefined && change.max !== undefined) {
    return `has a calculated maximum (${field.maxFormula}); send only current`;
  }
  const before = poolChange(stored);
  const merged = {
    ...(typeof before === "string" ? {} : before),
    ...change,
  };
  if (field.maxFormula !== undefined) delete merged.max;
  if (merged.current === undefined) {
    return 'needs a current value, such as { "current": 31, "max": 45 }';
  }
  if (merged.current < 0) {
    return `current must be 0 or more, got ${merged.current}`;
  }
  if (field.maxFormula !== undefined) return { current: merged.current };
  if (merged.max === undefined) {
    return 'needs a max, such as { "current": 31, "max": 45 }';
  }
  if (merged.max < 0) return `max must be 0 or more, got ${merged.max}`;
  if (field.poolStyle === "pips" && merged.max > MAX_PIPS) {
    return `shows tick boxes, so its max can be at most ${MAX_PIPS}, got ${merged.max}`;
  }
  if (merged.current > merged.max) {
    return `current (${merged.current}) is above its maximum (${merged.max})`;
  }
  return { current: merged.current, max: merged.max };
}

/** How row ids look: short, so history and MCP clients can name a row. */
const ROW_ID_PATTERN = /^[A-Za-z0-9_-]{1,32}$/;

/** A new row id: "r" and seven random base-36 characters, such as "r8k2x0qa". */
export function newTableRowId(): string {
  const alphabet = "0123456789abcdefghijklmnopqrstuvwxyz";
  return `r${[...randomBytes(7)].map((b) => alphabet[b % 36]).join("")}`;
}

export interface MergeOptions {
  /** Makes ids for rows added without one; random by default. */
  newRowId?: () => string;
  /** Linked records, for pool maximums that read through a link. */
  links?: EvaluateOptions["links"];
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function storedRows(value: unknown): TableRow[] {
  return isTableRows(value) ? value : [];
}

/** A cell value checked against its column; dice are trimmed. */
function checkCell(column: TableColumn, value: unknown): string | null {
  if (column.type === "text") {
    if (typeof value !== "string") {
      return `must be text, got ${describeValue(value)}`;
    }
    return value.length > MAX_CELL_TEXT
      ? `holds at most ${MAX_CELL_TEXT} characters, got ${value.length}`
      : null;
  }
  return checkValue(column, value);
}

/**
 * A table value merged over the stored table. A list of rows replaces the
 * table: rows keep the ids they are sent with, and a row without one gets a
 * new id. Row changes, `{ add, update, remove }`, change only the rows they
 * name: removed rows go, updated rows merge their cells by column key, and
 * added rows are appended. In both forms a null cell clears it, a cell of a
 * column that left the schema is kept from the stored row with the same id,
 * and the table holds at most MAX_TABLE_ROWS rows. Returns the rows, or every
 * problem found.
 */
function mergeTable(
  field: FieldDefinition,
  stored: unknown,
  value: unknown,
  schema: readonly FieldDefinition[],
  newRowId: () => string,
): TableRow[] | { problems: string[] } {
  const columns = new Map((field.columns ?? []).map((c) => [c.key, c]));
  const before = storedRows(stored);
  const problems: string[] = [];
  const ids = new Set<string>();

  const freshId = (): string => {
    for (;;) {
      const id = newRowId();
      if (!ids.has(id)) return id;
    }
  };

  /** Cells merged over `base`, or null after recording the problems. */
  const mergeCells = (
    base: Record<string, unknown>,
    changes: unknown,
    where: string,
  ): Record<string, unknown> | null => {
    if (!isPlainObject(changes)) {
      problems.push(
        `${where} needs cells, an object keyed by column, got ${describeValue(changes)}`,
      );
      return null;
    }
    const cells = { ...base };
    const problemsBefore = problems.length;
    for (const [key, cell] of Object.entries(changes)) {
      if (cell === null) {
        delete cells[key];
        continue;
      }
      const column = columns.get(key);
      if (!column) {
        // A retired column's value sent back unchanged is kept.
        if (
          Object.prototype.hasOwnProperty.call(base, key) &&
          JSON.stringify(base[key]) === JSON.stringify(cell)
        ) {
          continue;
        }
        problems.push(`${where} has no column "${key}"`);
        continue;
      }
      if (column.type === "calculated") {
        problems.push(
          `${where}: ${calculatedWriteRefusal(column, [...columns.values(), ...schema])}`,
        );
        continue;
      }
      const problem = checkCell(column, cell);
      if (problem) {
        problems.push(`${where} › ${column.label} ${problem}`);
        continue;
      }
      cells[key] =
        column.type === "dice" ? (cell as string).trim() : (cell as unknown);
    }
    return problems.length === problemsBefore ? cells : null;
  };

  /** A row as sent: an object with cells and, where allowed, an id. */
  const rowShape = (
    row: unknown,
    where: string,
    idRequired: boolean,
  ): { id?: string; cells: unknown } | null => {
    if (!isPlainObject(row)) {
      problems.push(
        `${where} must be a row such as { "cells": { ... } }, got ${describeValue(row)}`,
      );
      return null;
    }
    const extra = Object.keys(row).find((k) => k !== "id" && k !== "cells");
    if (extra !== undefined) {
      problems.push(`${where} takes only id and cells, got "${extra}"`);
      return null;
    }
    const { id } = row;
    if (id === undefined && idRequired) {
      problems.push(`${where} needs the id of the row to change`);
      return null;
    }
    if (
      id !== undefined &&
      (typeof id !== "string" || !ROW_ID_PATTERN.test(id))
    ) {
      problems.push(
        `${where} has the id ${JSON.stringify(id)}; a row id is 1 to 32 letters, digits, "-" or "_"`,
      );
      return null;
    }
    return { id, cells: row.cells };
  };

  /** The stored row's cells of columns no longer in the schema. */
  const retired = (id: string | undefined): Record<string, unknown> => {
    const row = id === undefined ? undefined : before.find((r) => r.id === id);
    return row
      ? Object.fromEntries(
          Object.entries(row.cells).filter(([key]) => !columns.has(key)),
        )
      : {};
  };

  let rows: TableRow[];
  if (Array.isArray(value)) {
    rows = [];
    for (const id of value
      .map((row) => (isPlainObject(row) ? row.id : undefined))
      .filter((id): id is string => typeof id === "string")) {
      if (ids.has(id)) problems.push(`has the row id "${id}" more than once`);
      ids.add(id);
    }
    value.forEach((raw, index) => {
      const where = `row ${index + 1}`;
      const row = rowShape(raw, where, false);
      if (!row) return;
      const cells = mergeCells(retired(row.id), row.cells, where);
      if (!cells) return;
      const id = row.id ?? freshId();
      ids.add(id);
      rows.push({ id, cells });
    });
  } else if (isPlainObject(value)) {
    const extra = Object.keys(value).find(
      (k) => k !== "add" && k !== "update" && k !== "remove",
    );
    if (extra !== undefined) {
      return {
        problems: [
          `takes a list of rows, or row changes with add, update, and remove, got "${extra}"`,
        ],
      };
    }
    const { add = [], update = [], remove = [] } = value;
    for (const [name, list] of Object.entries({ add, update, remove })) {
      if (!Array.isArray(list)) {
        return {
          problems: [`${name} must be a list, got ${describeValue(list)}`],
        };
      }
    }
    rows = before.map((row) => ({ id: row.id, cells: { ...row.cells } }));
    for (const row of rows) ids.add(row.id);
    for (const id of remove as unknown[]) {
      const index = rows.findIndex((row) => row.id === id);
      if (index === -1) {
        problems.push(`has no row ${JSON.stringify(id)} to remove`);
      } else {
        rows.splice(index, 1);
      }
    }
    for (const raw of update as unknown[]) {
      const row = rowShape(raw, "a row to update", true);
      if (!row) continue;
      const target = rows.find((r) => r.id === row.id);
      if (!target) {
        problems.push(`has no row "${row.id}" to update`);
        continue;
      }
      const cells = mergeCells(target.cells, row.cells, `row ${row.id}`);
      if (cells) target.cells = cells;
    }
    (add as unknown[]).forEach((raw, index) => {
      const where = `added row ${index + 1}`;
      const row = rowShape(raw, where, false);
      if (!row) return;
      if (row.id !== undefined && ids.has(row.id)) {
        problems.push(`already has a row "${row.id}"`);
        return;
      }
      const cells = mergeCells({}, row.cells, where);
      if (!cells) return;
      const id = row.id ?? freshId();
      ids.add(id);
      rows.push({ id, cells });
    });
  } else {
    return {
      problems: [
        `must be a list of rows such as [{ "cells": { ... } }], or row changes with add, update, and remove, got ${describeValue(value)}`,
      ],
    };
  }

  if (rows.length > MAX_TABLE_ROWS) {
    problems.push(`holds at most ${MAX_TABLE_ROWS} rows, got ${rows.length}`);
  }
  return problems.length ? { problems } : rows;
}

/**
 * Link values in a write, by id or slug, replaced with what `resolve` gives:
 * entity_ref fields and the link cells of tables, in a list of rows or in
 * row changes. `resolve` also gets what the field or column refers to (its
 * entityTypeId). Returns new objects; the caller's changes are left as they
 * were.
 */
export function mapLinkValues(
  schema: readonly FieldDefinition[],
  changes: Record<string, unknown>,
  resolve: (ref: string, target: string | undefined) => string,
): Record<string, unknown> {
  const byKey = new Map(schema.map((f) => [f.key, f]));
  const mapRow = (field: FieldDefinition, row: unknown): unknown => {
    if (!isPlainObject(row) || !isPlainObject(row.cells)) return row;
    const links = new Map(
      (field.columns ?? [])
        .filter((c) => c.type === "entity_ref")
        .map((c) => [c.key, c.entityTypeId]),
    );
    return {
      ...row,
      cells: Object.fromEntries(
        Object.entries(row.cells).map(([key, cell]) => [
          key,
          links.has(key) && typeof cell === "string"
            ? resolve(cell, links.get(key))
            : cell,
        ]),
      ),
    };
  };
  return Object.fromEntries(
    Object.entries(changes).map(([key, value]) => {
      const field = byKey.get(key);
      if (field?.type === "entity_ref" && typeof value === "string") {
        return [key, resolve(value, field.entityTypeId)];
      }
      if (field?.type !== "table") return [key, value];
      if (Array.isArray(value)) {
        return [key, value.map((row) => mapRow(field, row))];
      }
      if (isPlainObject(value)) {
        return [
          key,
          {
            ...value,
            ...(Array.isArray(value.add) && {
              add: value.add.map((row) => mapRow(field, row)),
            }),
            ...(Array.isArray(value.update) && {
              update: value.update.map((row) => mapRow(field, row)),
            }),
          },
        ];
      }
      return [key, value];
    }),
  );
}

/** A link cell written to a table column that names the type it links to. */
export interface LinkCell {
  /** The linked entity, by id or slug as written. */
  ref: string;
  /** The column's type: a built-in type or a custom type's id. */
  entityTypeId: string;
  /** "Hardpoints › Weapon". */
  label: string;
}

/**
 * The link cells a write sets in table columns limited to one entity type,
 * so the caller can check each linked entity is of that type.
 */
export function typedLinkCells(
  schema: readonly FieldDefinition[],
  changes: Record<string, unknown>,
): LinkCell[] {
  const found: LinkCell[] = [];
  for (const field of schema) {
    if (field.type !== "table") continue;
    const typed = (field.columns ?? []).filter(
      (c) =>
        c.type === "entity_ref" &&
        c.entityTypeId !== undefined &&
        c.entityTypeId !== QUEST_REF_TARGET,
    );
    if (!typed.length) continue;
    for (const cells of writtenCells(changes[field.key])) {
      for (const column of typed) {
        const ref = cells[column.key];
        if (typeof ref === "string" && ref) {
          found.push({
            ref,
            entityTypeId: column.entityTypeId!,
            label: `${field.label} › ${column.label}`,
          });
        }
      }
    }
  }
  return found;
}

/** The cells of every row a table value sets: a list of rows, or row changes. */
function writtenCells(value: unknown): Record<string, unknown>[] {
  const rows: unknown[] = Array.isArray(value)
    ? value
    : isPlainObject(value)
      ? [
          ...(Array.isArray(value.add) ? value.add : []),
          ...(Array.isArray(value.update) ? value.update : []),
        ]
      : [];
  return rows.flatMap((row) =>
    isPlainObject(row) && isPlainObject(row.cells) ? [row.cells] : [],
  );
}

/**
 * Validates custom field values against a schema and merges them over the
 * current values by key. A null value removes the key, whether or not the
 * schema still has it, so a caller can change one field without resending the
 * others and can clear values of retired fields. Non-null values must match
 * the field type exactly ("172" is not a number) and a number field's min and
 * max. A pool merges over the stored pool, and its current value must be
 * between 0 and its maximum; a pool with a calculated maximum is checked
 * against the maximum the merged values give (reading linked records from
 * `options.links`). A table takes a full list of rows, which replaces it, or
 * row changes (see mergeTable). Dice are stored trimmed.
 * Calculated fields store nothing, so a value for one is refused. Values
 * already stored are not re-checked, so a value written before a field gained
 * a range or changed type stays readable until it is replaced.
 */
export function mergeCustomFields(
  schema: FieldDefinition[],
  current: Record<string, unknown>,
  changes: Record<string, unknown>,
  /** The entity's kind; a field of another kind is refused. */
  kind: string | null = null,
  options: MergeOptions = {},
): Record<string, unknown> {
  const { newRowId = newTableRowId, links } = options;
  const byKey = new Map(schema.map((f) => [f.key, f]));
  const problems: string[] = [];
  const merged = { ...current };
  const calculatedPools: FieldDefinition[] = [];

  for (const [key, value] of Object.entries(changes)) {
    if (value === null) {
      delete merged[key];
      continue;
    }
    const field = byKey.get(key);
    if (!field) {
      problems.push(`"${key}" is not a custom field for this entity type`);
      continue;
    }
    if (field.kind !== undefined && field.kind !== kind) {
      problems.push(
        `${field.label} (${key}) belongs to the kind "${field.kind}"${kind ? `, not "${kind}"` : "; set the entity's kind first"}`,
      );
      continue;
    }
    if (field.type === "calculated") {
      problems.push(calculatedWriteRefusal(field, schema));
      continue;
    }
    if (field.type === "table") {
      const rows = mergeTable(field, current[key], value, schema, newRowId);
      if (Array.isArray(rows)) {
        merged[key] = rows;
      } else {
        problems.push(
          ...rows.problems.map((p) => `${field.label} (${key}) ${p}`),
        );
      }
      continue;
    }
    if (field.type === "pool") {
      const pool = mergePool(field, current[key], value);
      if (typeof pool === "string") {
        problems.push(`${field.label} (${key}) ${pool}`);
        continue;
      }
      merged[key] = pool;
      if (field.maxFormula !== undefined) calculatedPools.push(field);
      continue;
    }
    const problem = checkValue(field, value);
    if (problem) {
      problems.push(`${field.label} (${key}) ${problem}`);
      continue;
    }
    merged[key] = field.type === "dice" ? (value as string).trim() : value;
  }

  // A calculated maximum depends on the other values, so pools written with
  // one are checked against the values as they will be stored.
  if (calculatedPools.length && !problems.length) {
    const { poolMax } = evaluateSheet(fieldsForKind(schema, kind), merged, {
      links,
    });
    for (const field of calculatedPools) {
      const max = poolMax.get(field.key);
      const pool = merged[field.key] as { current: number };
      if (typeof max === "number" && pool.current > max) {
        problems.push(
          `${field.label} (${field.key}) current (${pool.current}) is above its maximum (${max})`,
        );
      }
    }
  }

  if (problems.length) {
    throw new BadRequestException(
      `Invalid custom fields: ${problems.join("; ")}.`,
    );
  }
  return merged;
}

/** What link values point at: entities, and quests for QUEST_REF_TARGET. */
export interface LinkedIds {
  entities: string[];
  quests: string[];
}

/**
 * What the non-null link values in each of `values` point at: of entity_ref
 * fields, and of link cells in tables, given as stored rows or as row
 * changes. Ids, or slugs where a write gives them.
 */
export function linkedIds(
  schema: readonly FieldDefinition[],
  ...values: Record<string, unknown>[]
): LinkedIds {
  const entities = new Set<string>();
  const quests = new Set<string>();
  const add = (link: { entityTypeId?: string }, value: unknown) => {
    if (typeof value !== "string" || !value) return;
    (link.entityTypeId === QUEST_REF_TARGET ? quests : entities).add(value);
  };
  for (const field of schema) {
    const links = (field.columns ?? []).filter((c) => c.type === "entity_ref");
    for (const record of values) {
      const value = record[field.key];
      if (field.type === "entity_ref") add(field, value);
      if (field.type !== "table" || !links.length) continue;
      for (const cells of writtenCells(value)) {
        for (const column of links) add(column, cells[column.key]);
      }
    }
  }
  return { entities: [...entities], quests: [...quests] };
}

export interface FieldEntityRef {
  id: string;
  name: string;
  slug: string;
  /** The entity's type, or QUEST_REF_TARGET for a quest. */
  type: string;
}

/** A stored or calculated value with its field, ready for a reader such as an MCP client. */
export interface DescribedField {
  key: string;
  label: string;
  type: FieldType | "unknown";
  /**
   * The stored value; a pool as { current, max } with a calculated maximum
   * filled in; a calculated field's computed value, null for an error.
   */
  value: unknown;
  /** The value as a person reads it: "205 m/s", "+3", "31 / 45", an entity's name. */
  display: string;
  /** Why a calculated value couldn't be computed, in a sentence. */
  error?: string;
  section?: string;
  unit?: string;
  min?: number;
  max?: number;
  /** For an entity_ref value that resolves to an entity or quest in the project. */
  entity?: FieldEntityRef;
  /** A table's rows, in order, each cell described. */
  rows?: DescribedRow[];
  /** True for a stored value whose field was removed from the schema. */
  retired?: true;
}

/** A table row with its stored and calculated cells, in column order. */
export interface DescribedRow {
  id: string;
  /** Cells by column key; empty cells are left out, failed calculations kept. */
  cells: Record<string, DescribedCell>;
}

export interface DescribedCell {
  label: string;
  value: unknown;
  /** The cell as a person reads it: "24″", "D6+1", the linked record's name. */
  display: string;
  /** Why a calculated cell couldn't be computed, in a sentence. */
  error?: string;
  /** For a link cell whose record is in the project. */
  entity?: FieldEntityRef;
}

/** A table's rows described cell by cell, with calculated cells from `results`. */
function describeRows(
  field: FieldDefinition,
  value: unknown,
  calculated: ReadonlyMap<string, ReadonlyMap<string, unknown>> | undefined,
  entities: ReadonlyMap<string, FieldEntityRef>,
): DescribedRow[] {
  return storedRows(value).map((row) => {
    const cells: [string, DescribedCell][] = [];
    for (const column of field.columns ?? []) {
      const base = { label: column.label };
      if (column.type === "calculated") {
        const result = calculated?.get(row.id)?.get(column.key) ?? null;
        if (isFormulaError(result)) {
          cells.push([
            column.key,
            { ...base, value: null, display: "", error: result.error },
          ]);
        } else if (!isEmptyValue(result)) {
          cells.push([
            column.key,
            {
              ...base,
              value: result,
              display: formatFieldValue(column, result),
            },
          ]);
        }
        continue;
      }
      const cell = Object.prototype.hasOwnProperty.call(row.cells, column.key)
        ? row.cells[column.key]
        : undefined;
      if (isEmptyValue(cell)) continue;
      if (column.type === "entity_ref") {
        const entity =
          typeof cell === "string" ? entities.get(cell) : undefined;
        cells.push([
          column.key,
          {
            ...base,
            value: cell,
            display: entity ? entity.name : "Deleted record",
            ...(entity && { entity }),
          },
        ]);
        continue;
      }
      cells.push([
        column.key,
        { ...base, value: cell, display: formatFieldValue(column, cell) },
      ]);
    }
    return { id: row.id, cells: Object.fromEntries(cells) };
  });
}

function isEmptyValue(value: unknown): boolean {
  return (
    value === undefined ||
    value === null ||
    value === "" ||
    (Array.isArray(value) && value.length === 0)
  );
}

/**
 * Schema fields in display order: fields without a section first, then each
 * section in the order its first field appears.
 */
export function orderBySection(schema: FieldDefinition[]): FieldDefinition[] {
  const sections: (string | undefined)[] = [undefined];
  for (const field of schema) {
    if (field.section && !sections.includes(field.section)) {
      sections.push(field.section);
    }
  }
  return sections.flatMap((section) =>
    schema.filter((f) => (f.section || undefined) === section),
  );
}

/**
 * Stored and calculated values in display order (see orderBySection), then
 * values whose field has left the schema. A table is described row by row,
 * with link cells named by `entities` ("Deleted record" when the linked
 * record is gone) and calculated cells computed. Empty values are skipped, but a
 * calculated value that failed is kept with its error. Stored values are
 * returned as stored, never coerced, so a legacy string in a number field
 * stays visible.
 */
export function describeFields(
  schema: FieldDefinition[],
  values: Record<string, unknown>,
  entities: ReadonlyMap<string, FieldEntityRef> = new Map(),
  options: EvaluateOptions = {},
): DescribedField[] {
  const results = evaluateSheet(schema, values, options);
  const described: DescribedField[] = [];
  for (const field of orderBySection(schema)) {
    const base = {
      key: field.key,
      label: field.label,
      type: field.type,
      ...(field.section && { section: field.section }),
      ...(field.unit && { unit: field.unit }),
      ...(field.min !== undefined && { min: field.min }),
      ...(field.max !== undefined && { max: field.max }),
    };
    if (field.type === "calculated") {
      const result = results.fields.get(field.key) ?? null;
      if (isFormulaError(result)) {
        described.push({
          ...base,
          value: null,
          display: "",
          error: result.error,
        });
      } else if (!isEmptyValue(result)) {
        described.push({
          ...base,
          value: result,
          display: formatFieldValue(field, result),
        });
      }
      continue;
    }
    const value = values[field.key];
    if (isEmptyValue(value)) continue;
    if (field.type === "table") {
      described.push({
        ...base,
        value,
        display: formatFieldValue(field, value),
        rows: describeRows(field, value, results.rows.get(field.key), entities),
      });
      continue;
    }
    if (field.type === "pool") {
      const max = results.poolMax.get(field.key);
      const calculatedMax = typeof max === "number" ? max : undefined;
      described.push({
        ...base,
        value:
          field.maxFormula !== undefined && value && typeof value === "object"
            ? { ...value, max: calculatedMax ?? null }
            : value,
        display: formatFieldValue(field, value, calculatedMax),
      });
      continue;
    }
    const entity =
      field.type === "entity_ref" && typeof value === "string"
        ? entities.get(value)
        : undefined;
    described.push({
      ...base,
      value,
      display: entity ? entity.name : formatFieldValue(field, value),
      ...(entity && { entity }),
    });
  }
  const known = new Set(schema.map((f) => f.key));
  for (const [key, value] of Object.entries(values)) {
    if (known.has(key) || isEmptyValue(value)) continue;
    described.push({
      key,
      label: key,
      type: "unknown",
      value,
      display: formatFieldValue(undefined, value),
      retired: true,
    });
  }
  return described;
}

/** The fields an entity of `kind` has: those without a kind, and its kind's. */
export function fieldsForKind(
  schema: FieldDefinition[],
  kind: string | null,
): FieldDefinition[] {
  return schema.filter((f) => f.kind === undefined || f.kind === kind);
}

/**
 * The fields to show someone who sees only records of these kinds: the name
 * of a kind only hidden records have, such as "Traitor", or of a field of
 * that kind, could describe them.
 */
export function fieldsForKinds(
  schema: readonly FieldDefinition[],
  kinds: ReadonlySet<string | null>,
): FieldDefinition[] {
  return schema.filter((f) => !f.kind?.trim() || kinds.has(f.kind.trim()));
}

/**
 * A type's kinds as they should be stored: trimmed, at most MAX_KINDS, each
 * 1 to KIND_MAX_LENGTH characters, and no two the same ignoring case.
 */
export function prepareKinds(kinds: string[]): string[] {
  if (kinds.length > MAX_KINDS) {
    throw new BadRequestException(
      `A type can have at most ${MAX_KINDS} kinds.`,
    );
  }
  const seen = new Set<string>();
  return kinds.map((raw) => {
    const kind = raw.trim();
    if (!kind || kind.length > KIND_MAX_LENGTH) {
      throw new BadRequestException(
        `Each kind needs 1 to ${KIND_MAX_LENGTH} characters.`,
      );
    }
    const key = kind.toLowerCase();
    // "none" is the list filter for entities without a kind.
    if (key === "none") {
      throw new BadRequestException(
        '"none" can\'t be a kind: it filters lists for entities without one.',
      );
    }
    if (seen.has(key)) {
      throw new BadRequestException(`The kind "${kind}" is listed twice.`);
    }
    seen.add(key);
    return kind;
  });
}
