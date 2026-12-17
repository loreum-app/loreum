import { BadRequestException } from "@nestjs/common";
import { ApiProperty, ApiPropertyOptional } from "@nestjs/swagger";
import { Type } from "class-transformer";
import {
  ArrayNotEmpty,
  ArrayUnique,
  IsArray,
  IsBoolean,
  IsIn,
  IsNumber,
  IsOptional,
  IsPositive,
  IsString,
  MaxLength,
  MinLength,
  ValidateIf,
  ValidateNested,
} from "class-validator";
import type { FieldDefinition, FieldPlacement, FieldType } from "@loreum/types";
import type { Prisma } from "../../generated/prisma/client";

export type { FieldDefinition, FieldPlacement, FieldType };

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
] as const satisfies readonly FieldType[];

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

/** Options that only make sense on a number field. */
const NUMBER_OPTIONS = [
  "unit",
  "min",
  "max",
  "step",
  "abilityModifier",
  "signed",
] as const;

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
    description:
      "Number fields only: show the value as a fifth edition ability score, with its modifier, (value - 10) / 2 rounded down, after it",
    example: true,
  })
  @IsOptional()
  @IsBoolean()
  abilityModifier?: boolean;

  @ApiPropertyOptional({
    description:
      'Number fields only: show the value with its sign, as for a bonus: "+3", "+0", "-1". Not combined with abilityModifier',
    example: true,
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
 * Rules shared by REST and MCP: unique keys, options for select types, number
 * options only on number fields with min no greater than max, signed and
 * abilityModifier not both set, non-blank
 * sections, a reference target only on entity_ref fields, and the key format
 * for keys not already in the stored schema.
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
    if (field.type !== "number") {
      const misplaced = NUMBER_OPTIONS.filter((o) => field[o] !== undefined);
      if (misplaced.length) {
        throw new BadRequestException(
          `Field "${field.key}" is a ${field.type} field; ${misplaced.join(", ")} only apply to number fields.`,
        );
      }
    }
    // An ability score is shown unsigned with its signed modifier; a signed
    // score as well would read as "+16 (+3)".
    if (field.abilityModifier && field.signed) {
      throw new BadRequestException(
        `Field "${field.key}" can't be both signed and an ability score; an ability score already shows its modifier with a sign.`,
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

  return fields.map(({ entityTypeSlug, ...field }) => {
    const copy: FieldDefinition = { ...field };
    if (copy.section !== undefined) copy.section = copy.section.trim();
    if (copy.unit !== undefined) copy.unit = copy.unit.trim();
    if (copy.kind !== undefined) copy.kind = copy.kind.trim();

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

/**
 * Validates custom field values against a schema and merges them over the
 * current values by key. A null value removes the key, whether or not the
 * schema still has it, so a caller can change one field without resending the
 * others and can clear values of retired fields. Non-null values must match
 * the field type exactly ("172" is not a number) and a number field's min and
 * max. Values already stored are not re-checked, so a value written before a
 * field gained a range or changed type stays readable until it is replaced.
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
    const problem = checkValue(field, value);
    if (problem) {
      problems.push(`${field.label} (${key}) ${problem}`);
      continue;
    }
    merged[key] = value;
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

/** A stored value with its field, ready for a reader such as an MCP client. */
export interface DescribedField {
  key: string;
  label: string;
  type: FieldType | "unknown";
  value: unknown;
  /** The value as a person reads it, with its unit or referenced entity name. */
  display: string;
  section?: string;
  unit?: string;
  min?: number;
  max?: number;
  /** The ability modifier of a number shown as an ability score. */
  modifier?: number;
  /** For an entity_ref value that resolves to an entity in the project. */
  entity?: FieldEntityRef;
  /** True for a stored value whose field was removed from the schema. */
  retired?: true;
}

function displayValue(
  field: FieldDefinition | undefined,
  value: unknown,
  entity: FieldEntityRef | undefined,
): string {
  if (entity) return entity.name;
  if (Array.isArray(value)) return value.map(String).join(", ");
  if (typeof value === "boolean") return value ? "Yes" : "No";
  if (value !== null && typeof value === "object") return JSON.stringify(value);
  const modifier = modifierOf(field, value);
  const text =
    modifier !== undefined
      ? `${String(value)} (${signed(modifier)})`
      : field?.type === "number" && field.signed && typeof value === "number"
        ? signed(value)
        : String(value);
  return field?.type === "number" && field.unit
    ? `${text} ${field.unit}`
    : text;
}

/**
 * The fifth edition ability modifier of a number field shown as an ability
 * score. formatFieldValue in @loreum/references uses the same rule.
 */
function modifierOf(
  field: FieldDefinition | undefined,
  value: unknown,
): number | undefined {
  if (field?.type !== "number" || !field.abilityModifier) return undefined;
  if (typeof value !== "number" || !Number.isFinite(value)) return undefined;
  return Math.floor((value - 10) / 2);
}

/** A number with its sign: "+3", "+0", "-1", as formatFieldValue in @loreum/references writes it. */
function signed(n: number): string {
  return n < 0 ? String(n) : `+${n}`;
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
 * Stored values in display order (see orderBySection), then values whose field
 * has left the schema. Empty values are skipped. Values are returned as
 * stored, never coerced, so a legacy string in a number field stays visible.
 */
export function describeFields(
  schema: FieldDefinition[],
  values: Record<string, unknown>,
  entities: ReadonlyMap<string, FieldEntityRef> = new Map(),
): DescribedField[] {
  const described: DescribedField[] = [];
  for (const field of orderBySection(schema)) {
    const value = values[field.key];
    if (isEmptyValue(value)) continue;
    const entity =
      field.type === "entity_ref" && typeof value === "string"
        ? entities.get(value)
        : undefined;
    const modifier = modifierOf(field, value);
    described.push({
      key: field.key,
      label: field.label,
      type: field.type,
      value,
      display: displayValue(field, value, entity),
      ...(field.section && { section: field.section }),
      ...(field.unit && { unit: field.unit }),
      ...(field.min !== undefined && { min: field.min }),
      ...(field.max !== undefined && { max: field.max }),
      ...(modifier !== undefined && { modifier }),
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
      display: displayValue(undefined, value, undefined),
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
