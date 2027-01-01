import type { ImportColumnUse } from "@loreum/types";
import {
  isStateProperty,
  markOfName,
  markOfProperty,
} from "../text/hiding-words";

/** The heading that the blank spreadsheet has for each use, and the others that mean it. */
const USES: [ImportColumnUse, heading: string, RegExp][] = [
  [
    "name",
    "Name",
    /^(?:(?:full |character |item |place |display )?name|title)$/,
  ],
  [
    "otherNames",
    "Other names",
    /^(?:alias(?:es)?|other names?|aka|also known as|nicknames?)$/,
  ],
  ["tags", "Tags", /^(?:tags?|labels?|keywords?)$/],
  [
    "summary",
    "Summary",
    /^(?:summary|short description|tagline|blurb|excerpt)$/,
  ],
  [
    "description",
    "Description",
    /^(?:description|text|content|body|about|details|bio|biography|article)$/,
  ],
  ["backstory", "Backstory", /^(?:backstory|background|history)$/],
  ["notes", "Notes", /^(?:notes?|comments?|remarks?)$/],
  ["category", "Category", /^category$/],
];

/** Ends the heading of a field whose label alone would mean something else. */
const FIELD_END = " (field)";
const isMarkedField = (heading: string) =>
  heading.toLowerCase().endsWith(FIELD_END);

/** What a column fills, by its heading and, where that isn't enough, its values. */
export function guessedUse(
  heading: string,
  values: () => readonly string[],
): ImportColumnUse {
  if (isMarkedField(heading)) return "field";
  const word = heading
    .toLowerCase()
    .replace(/[\s_-]+/g, " ")
    .trim();
  const marks = () => values().map((value) => markOfProperty(heading, value));
  if (isStateProperty(heading)) {
    return marks().some((mark) => mark === "hidden" || mark === "unclear")
      ? "secret"
      : "field";
  }
  // "GM" can head a mark or the GM's words.
  if (/^(?:gm|dm)s?$/.test(word)) {
    return values().some(
      (value) => value.trim() && markOfProperty(heading, value) !== "unclear",
    )
      ? "secret"
      : "secrets";
  }
  if (markOfProperty(heading, "yes") !== null) return "secret";
  if (markOfName(heading) !== null) return "secrets";
  return USES.find(([, , pattern]) => pattern.test(word))?.[0] ?? "field";
}

/** The heading that the blank spreadsheet has for what is no field of a type. */
export function headingFor(use: Exclude<ImportColumnUse, "ignore" | "field">) {
  if (use === "secret") return "Secret";
  // "Secrets" is a mark to `guessedUse`, and would hide the whole record.
  if (use === "secrets") return "Secret notes";
  return USES.find(([known]) => known === use)![1];
}

/** A heading that is read as the field with this label, whatever the label says. */
export function headingForField(label: string): string {
  const isPlain =
    !isMarkedField(label) &&
    !isStateProperty(label) &&
    guessedUse(label, () => []) === "field";
  return isPlain ? label : `${label}${FIELD_END}`;
}

/** The label of the field that a heading names. */
export const fieldLabel = (heading: string) =>
  isMarkedField(heading) ? heading.slice(0, -FIELD_END.length) : heading;
