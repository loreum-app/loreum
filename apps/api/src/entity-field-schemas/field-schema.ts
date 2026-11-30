import { BadRequestException } from "@nestjs/common";
import { Type } from "class-transformer";
import {
  ArrayNotEmpty,
  ArrayUnique,
  IsArray,
  IsBoolean,
  IsIn,
  IsOptional,
  IsString,
  MaxLength,
  MinLength,
  ValidateIf,
  ValidateNested,
} from "class-validator";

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
] as const;
export type FieldType = (typeof FIELD_TYPES)[number];

/**
 * Format for newly added keys, as the web editor derives them from labels.
 * Keys already stored keep their original spelling: entity values are keyed
 * by them, so rejecting them would make the schema unsaveable.
 */
export const FIELD_KEY_PATTERN = /^[a-z0-9]+(?:_[a-z0-9]+)*$/;

export interface FieldDefinition {
  key: string;
  label: string;
  type: FieldType;
  options?: string[];
  required?: boolean;
  description?: string;
}

function hasOptions(type: string): boolean {
  return type === "select" || type === "multi_select";
}

export class FieldDefinitionDto implements FieldDefinition {
  @IsString()
  @MinLength(1)
  @MaxLength(64)
  key!: string;

  @IsString()
  @MinLength(1)
  @MaxLength(100)
  label!: string;

  @IsIn(FIELD_TYPES)
  type!: FieldType;

  @ValidateIf((field: FieldDefinitionDto) => hasOptions(field.type))
  @IsArray()
  @ArrayNotEmpty({ message: "select fields need at least one option" })
  @ArrayUnique()
  @IsString({ each: true })
  @MinLength(1, { each: true })
  options?: string[];

  @IsOptional()
  @IsBoolean()
  required?: boolean;

  @IsOptional()
  @IsString()
  description?: string;
}

export class UpsertFieldSchemaDto {
  @IsArray()
  @ArrayUnique((field: FieldDefinitionDto) => field.key, {
    message: "fieldSchema keys must be unique",
  })
  @ValidateNested({ each: true })
  @Type(() => FieldDefinitionDto)
  fieldSchema!: FieldDefinitionDto[];
}

/**
 * Rules shared by REST and MCP: unique keys, options for select types, and the
 * key format for keys not already in the stored schema.
 */
export function assertValidFieldSchema(
  fields: FieldDefinition[],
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
  }
}

function describeValue(value: unknown): string {
  if (Array.isArray(value)) return "a list";
  if (value === null) return "null";
  return `a ${typeof value}`;
}

function checkValue(field: FieldDefinition, value: unknown): string | null {
  switch (field.type) {
    case "number":
      return typeof value === "number" && Number.isFinite(value)
        ? null
        : `must be a number, got ${describeValue(value)}`;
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
    default:
      return typeof value === "string"
        ? null
        : `must be text, got ${describeValue(value)}`;
  }
}

/**
 * Validates custom field values against the project's schema for the entity
 * type and merges them over the current values by key. A null value removes
 * the key, whether or not the schema still has it, so a caller can change one
 * field without resending the others and can clear values of retired fields.
 * Non-null values must match the field type exactly; "172" is not a number.
 */
export function mergeCustomFields(
  schema: FieldDefinition[],
  current: Record<string, unknown>,
  changes: Record<string, unknown>,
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
