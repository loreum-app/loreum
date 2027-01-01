import type { ImportKind } from "@loreum/types";

/** The most characters that Excel allows in the name of a sheet. */
const SHEET_NAME_MAX = 31;

export const GUIDE_SHEET = "Instructions";

/** The sheets of the built-in types in the blank spreadsheet. */
export const BUILT_IN_SHEETS = [
  ["CHARACTER", "Characters"],
  ["LOCATION", "Locations"],
  ["ORGANIZATION", "Organizations"],
  ["ARTICLE", "Lore"],
] as const satisfies readonly [ImportKind, string][];

/**
 * The sheet of each of the world's own types in the blank spreadsheet. Reading
 * a spreadsheet looks here first, as a type named "Ship" or "City" would
 * otherwise be read as one that Loreum knows by such a word.
 */
export function typeSheets(
  typeNames: readonly string[],
): { type: string; sheet: string }[] {
  // Excel keeps "History" for itself.
  const taken = new Set(["history", GUIDE_SHEET.toLowerCase()]);
  for (const [, sheet] of BUILT_IN_SHEETS) taken.add(sheet.toLowerCase());
  return typeNames.map((type) => {
    const base =
      type
        .replace(/[[\]:*?/\\]/g, " ")
        .replace(/\s+/g, " ")
        .replace(/^[' ]+|[' ]+$/g, "") || "Type";
    for (let number = 1; ; number += 1) {
      const end = number === 1 ? "" : ` (${number})`;
      const sheet = `${base
        .slice(0, SHEET_NAME_MAX - end.length)
        .replace(/\p{Surrogate}$/u, "")
        .replace(/[' ]+$/, "")}${end}`;
      if (taken.has(sheet.toLowerCase())) continue;
      taken.add(sheet.toLowerCase());
      return { type, sheet };
    }
  });
}
