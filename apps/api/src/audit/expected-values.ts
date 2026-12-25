import { isDeepStrictEqual } from "util";
import {
  applyDecorators,
  BadRequestException,
  ConflictException,
} from "@nestjs/common";
import { ApiPropertyOptional } from "@nestjs/swagger";
import { IsObject, ValidateIf } from "class-validator";
import type { ChangedMeanwhileResponse } from "@loreum/types";
import { KeepAsSent } from "../common/validation/keep-as-sent";

/** The `expected` field of an update: see assertAsExpected. */
export const ExpectedValues = () =>
  applyDecorators(
    ApiPropertyOptional({
      type: "object",
      additionalProperties: true,
      description:
        "Values of the record as the API last returned them, by their name in the response. An object such as `character` can hold only some of its values. When one of them is different now, nothing is saved and the response is 409 with their names in `fields`.",
      example: { summary: "A sailor." },
    }),
    // A null isn't "no values to check", so IsObject refuses it.
    ValidateIf((_, value) => value !== undefined),
    IsObject(),
    KeepAsSent(),
  );

/** A save that would replace a value someone else changed meanwhile. */
export class ChangedMeanwhile extends ConflictException {
  constructor(fields: string[]) {
    super({
      statusCode: 409,
      error: "changed_meanwhile",
      message:
        "Someone else changed this since you opened it, so nothing was saved. Load it again and check your changes.",
      fields,
    } satisfies ChangedMeanwhileResponse);
  }
}

type Json = Record<string, unknown>;

function isObject(value: unknown): value is Json {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

/**
 * Whether a value is still the expected one. An update can hold some of a
 * character's values and, inside them, some of its custom fields, so two
 * levels of objects are compared by the keys that are expected of them. A
 * key the record has no value for is null. Deeper objects, such as the value
 * of one custom field, are compared whole.
 */
function isAsExpected(
  expected: unknown,
  stored: unknown,
  partialLevels = 2,
): boolean {
  // An emptied text can be stored either way, and reads as empty.
  if ((expected ?? "") === "" && (stored ?? "") === "") return true;
  if (partialLevels === 0 || !isObject(expected) || !isObject(stored))
    return isDeepStrictEqual(expected, stored);
  return Object.keys(expected).every((key) =>
    isAsExpected(
      expected[key],
      Object.hasOwn(stored, key) ? stored[key] : null,
      partialLevels - 1,
    ),
  );
}

/** Whether two lists hold the same values, in any order. */
function holdTheSame(expected: unknown, stored: unknown): boolean {
  if (!Array.isArray(expected) || !Array.isArray(stored)) return false;
  const left: unknown[] = [...stored];
  return (
    expected.length === left.length &&
    expected.every((value) => {
      const at = left.findIndex((other) => isDeepStrictEqual(value, other));
      if (at !== -1) left.splice(at, 1);
      return at !== -1;
    })
  );
}

/**
 * Throws ChangedMeanwhile unless the record still has the values the client
 * was shown. `view` reads the record as its own GET answers this writer, so a
 * refusal tells a player nothing they can't read. Call it after the ledger's
 * capture, which locks the record: no other save can come between this check
 * and the write. The lists in `unordered` are read without an order, so theirs
 * says nothing.
 */
export async function assertAsExpected(
  expected: Record<string, unknown> | undefined,
  view: () => Promise<object>,
  unordered: readonly string[] = [],
): Promise<void> {
  if (expected === undefined) return;
  const stored = JSON.parse(JSON.stringify(await view())) as Json;
  const unknown = Object.keys(expected).find(
    (field) => !Object.hasOwn(stored, field),
  );
  if (unknown !== undefined) {
    throw new BadRequestException(
      `expected can't have the field "${unknown}": the record is returned without it.`,
    );
  }
  const changed = Object.keys(expected).filter(
    (field) =>
      !isAsExpected(expected[field], stored[field]) &&
      !(
        unordered.includes(field) && holdTheSame(expected[field], stored[field])
      ),
  );
  if (changed.length) throw new ChangedMeanwhile(changed);
}
