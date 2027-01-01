import { BadRequestException } from "@nestjs/common";
import {
  IMPORT_ACTIONS,
  IMPORT_BUILT_IN_KINDS,
  IMPORT_COLUMN_USES,
  IMPORT_LIMITS,
  IMPORT_TYPE_NAME_MAX,
  type ImportChoices,
  type ImportKind,
} from "@loreum/types";
import { isReferenceSafeName } from "../references/name-rules";

/** The most entries that one map of choices holds. */
const MAX_ENTRIES = IMPORT_LIMITS.records;
const MAX_KEY = 1_000;

/**
 * Reads the choices that a client sent. Class-validator has no rules for
 * objects whose keys are ids, which all of these are.
 */
export function parseChoices(input: unknown): ImportChoices {
  const sent = object(input, "The choices");
  return {
    ...(sent.tables !== undefined && {
      tables: map(sent.tables, "tables", (table) => ({
        ...(table.kind !== undefined && { kind: kindOf(table.kind) }),
        ...(table.columns !== undefined && {
          columns: Object.fromEntries(
            entries(table.columns, "columns").map(([index, use]) => [
              index,
              oneOf(use, IMPORT_COLUMN_USES, "A column's use"),
            ]),
          ),
        }),
      })),
    }),
    ...(sent.groups !== undefined && {
      groups: map(sent.groups, "groups", (group) => ({
        ...(group.kind !== undefined && { kind: kindOf(group.kind) }),
      })),
    }),
    ...(sent.records !== undefined && {
      records: map(sent.records, "records", (record) => ({
        ...(record.action !== undefined && {
          action: oneOf(record.action, IMPORT_ACTIONS, "A record's action"),
        }),
        ...(record.kind !== undefined && { kind: kindOf(record.kind) }),
        ...(record.name !== undefined && { name: nameOf(record.name) }),
        ...(record.secret !== undefined && {
          secret: flag(record.secret, "A record's secret"),
        }),
      })),
    }),
    ...(sent.pictures !== undefined && {
      pictures: flag(sent.pictures, "pictures"),
    }),
    ...(sent.allSecret !== undefined && {
      allSecret: flag(sent.allSecret, "allSecret"),
    }),
  };
}

function refuse(message: string): never {
  throw new BadRequestException(message);
}

function object(value: unknown, what: string): Record<string, unknown> {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    refuse(`${what} must be an object.`);
  }
  return value as Record<string, unknown>;
}

function entries(value: unknown, what: string): [string, unknown][] {
  const all = Object.entries(object(value, what));
  if (
    all.length > MAX_ENTRIES ||
    all.some(([key]) => key.length > MAX_KEY || key === "__proto__")
  ) {
    refuse(`${what} has too many entries, or a key that can't be used.`);
  }
  return all;
}

function map<T>(
  value: unknown,
  what: string,
  read: (entry: Record<string, unknown>) => T,
): Record<string, T> {
  return Object.fromEntries(
    entries(value, what).map(([key, entry]) => [
      key,
      read(object(entry, `Each of the ${what}`)),
    ]),
  );
}

function oneOf<T extends string>(
  value: unknown,
  known: readonly T[],
  what: string,
): T {
  return (
    known.find((one) => one === value) ??
    refuse(`${what} must be one of ${known.join(", ")}.`)
  );
}

function flag(value: unknown, what: string): boolean {
  return typeof value === "boolean"
    ? value
    : refuse(`${what} must be true or false.`);
}

function nameOf(value: unknown): string {
  if (
    typeof value !== "string" ||
    !value.trim() ||
    value.length > IMPORT_LIMITS.nameLength ||
    !isReferenceSafeName(value)
  ) {
    refuse(
      `A name needs 1 to ${IMPORT_LIMITS.nameLength} characters. It can't contain [[, ]], |, or line breaks.`,
    );
  }
  return value.trim();
}

function kindOf(value: unknown): ImportKind {
  const builtIn = IMPORT_BUILT_IN_KINDS.find((kind) => kind === value);
  if (builtIn) return builtIn;
  const name =
    typeof value === "string" ? /^TYPE:(.+)$/.exec(value)?.[1]?.trim() : "";
  if (
    !name ||
    name.length > IMPORT_TYPE_NAME_MAX ||
    name.includes(":") ||
    !isReferenceSafeName(name)
  ) {
    refuse(
      `A type's name needs 1 to ${IMPORT_TYPE_NAME_MAX} characters. It can't contain colons, [[, ]], or |.`,
    );
  }
  return `TYPE:${name}`;
}
