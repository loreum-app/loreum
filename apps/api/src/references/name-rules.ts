import { ValidateBy, ValidationOptions } from "class-validator";

/**
 * Names that references point at can't contain the reference syntax itself or
 * line breaks: "[[A|B]]" couldn't be written as a reference to a record named
 * "A|B", and a rename to such a name couldn't be rewritten safely.
 */
const UNSAFE = /\[\[|\]\]|\||[\r\n]/;

export function isReferenceSafeName(value: unknown): boolean {
  return typeof value !== "string" || !UNSAFE.test(value);
}

export function referenceSafeNameMessage(field: string): string {
  return `${field} can't contain [[, ]], |, or line breaks, because references to it would break.`;
}

/** class-validator rule for names and titles that references point at. */
export function IsReferenceSafeName(options?: ValidationOptions) {
  return ValidateBy(
    {
      name: "isReferenceSafeName",
      validator: {
        validate: (value: unknown) => isReferenceSafeName(value),
        defaultMessage: (args) =>
          referenceSafeNameMessage(args?.property ?? "name"),
      },
    },
    options,
  );
}

/**
 * Custom entity type names double as reference prefixes ("[[Spell:Fireball]]"),
 * so a colon in one would make every prefixed reference to its items ambiguous.
 */
export function isPrefixSafeTypeName(value: unknown): boolean {
  return typeof value !== "string" || !value.includes(":");
}

export const PREFIX_SAFE_TYPE_NAME_MESSAGE =
  "name can't contain a colon, because custom type names are used as reference prefixes, as in [[Spell:Fireball]].";

/** class-validator rule for custom entity type names. */
export function IsPrefixSafeTypeName(options?: ValidationOptions) {
  return ValidateBy(
    {
      name: "isPrefixSafeTypeName",
      validator: {
        validate: (value: unknown) => isPrefixSafeTypeName(value),
        defaultMessage: () => PREFIX_SAFE_TYPE_NAME_MESSAGE,
      },
    },
    options,
  );
}
