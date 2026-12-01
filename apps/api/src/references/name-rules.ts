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
