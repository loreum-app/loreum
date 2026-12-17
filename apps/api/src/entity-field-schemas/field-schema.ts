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
import {
  DICE_PATTERN,
  checkFormulas,
  evaluateSheet,
  formatFieldValue,
  formulaInputs,
  isFormulaError,
  listInWords,
  type EvaluateOptions,
} from "@loreum/references";
import type {
  FieldDefinition,
  FieldPlacement,
  FieldType,
  NumberFormat,
} from "@loreum/types";
import type { Prisma } from "../../generated/prisma/client";

export type { FieldDefinition, FieldPlacement, FieldType, NumberFormat };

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
  "calculated",
] as const satisfies readonly FieldType[];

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
} as const satisfies Partial<Record<keyof FieldDefinition, FieldType[]>>;

const FINITE = { allowNaN: false, allowInfinity: false } as const;

function hasOptions(type: string): boolean {
  return type === "select" || type === "multi_select";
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
      'entity_ref only: the entities the picker offers, "CHARACTER", "LOCATION", "ORGANIZATION", or a custom type id or slug (stored as its id)',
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
  storedKeys: ReadonlySet<string>,
): void {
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
 * Every formula in a prepared schema parses, reads fields that exist (of the
 * formula's own kind, or of none), and takes part in no loop. Reading a field
 * of a linked record (weapon.dps) is refused until links are loaded on read.
 */
function assertValidFormulas(fields: FieldDefinition[]): void {
  const [problem] = checkFormulas(fields);
  if (!problem) return;
  throw new BadRequestException(
    problem.cycle
      ? `These formulas use each other in a loop: ${problem.message}`
      : `The formula for ${problem.label} can't be saved: ${problem.message}`,
  );
}

/**
 * Checks a schema and returns it as it should be stored: plain copies with
 * section and unit trimmed (so "Defense " and "Defense" are one section) and
 * each entity_ref target as an id. An `entityTypeId` may give a custom type's
 * current slug instead of its id, and a legacy `entityTypeSlug` is converted
 * to the built-in type or the project's custom type it names. A new target must
 * be a built-in type or a custom type in the project; a target already stored
 * for the same field is kept even if its type was deleted since, so the
 * schema stays saveable (the picker then offers any entity).
 */
export async function prepareFieldSchema(
  db: Prisma.TransactionClient,
  projectId: string,
  fields: IncomingField[],
  stored: FieldDefinition[],
  kinds: readonly string[] = [],
): Promise<FieldDefinition[]> {
  assertValidFieldSchema(fields, new Set(stored.map((f) => f.key)));
  for (const field of fields) {
    if (field.kind !== undefined && !kinds.includes(field.kind.trim())) {
      throw new BadRequestException(
        `Field "${field.key}" belongs to the kind "${field.kind}", which this type doesn't define. Add the kind first.`,
      );
    }
  }

  const storedTargets = new Map(
    stored.map((f) => [f.key, f.entityTypeId] as const),
  );
  const needsLookup = fields.some(
    (f) =>
      (f.entityTypeSlug !== undefined &&
        LEGACY_BUILT_IN_SLUGS[f.entityTypeSlug] === undefined) ||
      (f.entityTypeId !== undefined &&
        !BUILT_IN_REF_TYPES.includes(f.entityTypeId)),
  );
  const customTypes = needsLookup
    ? await db.itemType.findMany({
        where: { projectId },
        select: { id: true, slug: true },
      })
    : [];

  const prepared = fields.map(({ entityTypeSlug, ...field }) => {
    const copy: FieldDefinition = { ...field };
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
    } else if (
      copy.entityTypeId !== undefined &&
      !BUILT_IN_REF_TYPES.includes(copy.entityTypeId) &&
      !customTypes.some((t) => t.id === copy.entityTypeId)
    ) {
      const bySlug = customTypes.find((t) => t.slug === copy.entityTypeId);
      if (bySlug) copy.entityTypeId = bySlug.id;
    }
    const target = copy.entityTypeId;
    if (
      target !== undefined &&
      !BUILT_IN_REF_TYPES.includes(target) &&
      storedTargets.get(copy.key) !== target &&
      !customTypes.some((t) => t.id === target)
    ) {
      throw new BadRequestException(
        `Field "${copy.key}" refers to entity type "${target}", which is not a built-in type or a custom type in this world.`,
      );
    }
    return copy;
  });
  assertValidFormulas(prepared);
  return prepared;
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
        : `must be an entity id, got ${describeValue(value)}`;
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

/**
 * Validates custom field values against a schema and merges them over the
 * current values by key. A null value removes the key, whether or not the
 * schema still has it, so a caller can change one field without resending the
 * others and can clear values of retired fields. Non-null values must match
 * the field type exactly ("172" is not a number) and a number field's min and
 * max. A pool merges over the stored pool, and its current value must be
 * between 0 and its maximum; a pool with a calculated maximum is checked
 * against the maximum the merged values give. Dice are stored trimmed.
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
): Record<string, unknown> {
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
    const { poolMax } = evaluateSheet(fieldsForKind(schema, kind), merged);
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

/** The entity ids that the non-null entity_ref values in `changes` point at. */
export function referencedEntityIds(
  schema: FieldDefinition[],
  changes: Record<string, unknown>,
): string[] {
  const refKeys = new Set(
    schema.filter((f) => f.type === "entity_ref").map((f) => f.key),
  );
  const ids: string[] = [];
  for (const [key, value] of Object.entries(changes)) {
    if (refKeys.has(key) && typeof value === "string") ids.push(value);
  }
  return [...new Set(ids)];
}

export interface FieldEntityRef {
  id: string;
  name: string;
  slug: string;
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
  /** For an entity_ref value that resolves to an entity in the project. */
  entity?: FieldEntityRef;
  /** True for a stored value whose field was removed from the schema. */
  retired?: true;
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
 * values whose field has left the schema. Empty values are skipped, but a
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
