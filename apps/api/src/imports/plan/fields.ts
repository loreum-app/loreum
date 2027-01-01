import {
  SPECIES_FIELD_KEY,
  type FieldDefinition,
  type ImportKind,
} from "@loreum/types";
import { mergeCustomFields } from "../../entity-field-schemas/field-schema";
import type { BuiltInKind, WorldSnapshot, WorldTypes } from "./world-snapshot";

/** The most fields that one type has after an import. */
const MAX_FIELDS = 60;
/** The longest label of a custom field, as FieldDefinitionDto has it. */
const LABEL_MAX = 100;
const KEY_MAX = 64;
/** A value longer than this makes a new field a text area. */
const LINE_MAX = 120;

/** Built-in fields by the headings that mean them. */
const BUILT_IN: Record<BuiltInKind, ReadonlyMap<string, string>> = {
  CHARACTER: new Map(
    Object.entries({
      age: "age",
      gender: "gender",
      sex: "gender",
      pronouns: "pronouns",
      species: "species",
      race: "species",
      role: "role",
      occupation: "role",
    }),
  ),
  LOCATION: new Map(
    Object.entries({ region: "region", condition: "condition" }),
  ),
  ORGANIZATION: new Map(
    Object.entries({ ideology: "ideology", territory: "territory" }),
  ),
};
/** The longest text of built-in fields that have a limit. */
const BUILT_IN_MAX: Record<string, number> = { gender: 60, pronouns: 60 };

type Target =
  | { to: "builtIn"; name: string }
  | { to: "custom"; field: FieldDefinition }
  | { to: "text" };

export interface FittedFields {
  builtIn: Record<string, string>;
  custom: Record<string, unknown>;
  /** Values that fit no field, which the record's text gets. */
  rest: { label: string; value: string }[];
}

const plain = (label: string) =>
  label
    .toLowerCase()
    .replace(/[\s_-]+/g, " ")
    .trim();

/** The field that every record of the type has and that a heading means. */
function fieldNamed(
  fields: readonly FieldDefinition[],
  heading: string,
): FieldDefinition | undefined {
  const word = plain(heading);
  const ofAll = fields.filter(({ kind }) => kind === undefined);
  return (
    ofAll.find(({ label }) => plain(label) === word) ??
    ofAll.find(({ key }) => plain(key) === word)
  );
}

/**
 * Whether the species of these characters is a link to a record, which words
 * can't set. The words would contradict a link that is already there.
 */
const linksSpecies = (fields: readonly FieldDefinition[]) =>
  fields.some(
    ({ key, type }) => key === SPECIES_FIELD_KEY && type === "entity_ref",
  );

/** Links, pools, and tables need more than words, and formulas take none. */
const takesWords = ({ type }: FieldDefinition) =>
  type !== "entity_ref" &&
  type !== "pool" &&
  type !== "table" &&
  type !== "calculated";

/**
 * The fields of a type that a spreadsheet can fill, by a label that
 * `TypeFields` finds them with. A built-in field has no definition.
 */
export function fieldsForWords(
  kind: ImportKind,
  existing: readonly FieldDefinition[],
  { usePronouns }: Pick<WorldTypes, "usePronouns">,
): { label: string; field: FieldDefinition | null }[] {
  const builtIn = Object.hasOwn(BUILT_IN, kind)
    ? [...new Set(BUILT_IN[kind as BuiltInKind].values())]
    : [];
  return [
    ...builtIn
      .filter(
        (name) =>
          !fieldNamed(existing, name) &&
          (name !== "pronouns" || usePronouns) &&
          (name !== "species" || !linksSpecies(existing)),
      )
      .map((name) => ({
        label: `${name[0]!.toUpperCase()}${name.slice(1)}`,
        field: null,
      })),
    ...existing.flatMap((field) => {
      // The key finds a field whose label another field has, too.
      const label = [field.label, field.key].find(
        (words) => fieldNamed(existing, words) === field,
      );
      return label && takesWords(field) ? [{ label, field }] : [];
    }),
  ];
}

/**
 * Where the values of one type go: its built-in fields, the custom fields
 * that the world has, or new ones, made from the values that come in.
 */
export class TypeFields {
  readonly added: FieldDefinition[] = [];
  private readonly targets = new Map<string, Target>();

  constructor(
    kind: ImportKind,
    private readonly existing: readonly FieldDefinition[],
    world: Pick<WorldSnapshot, "usePronouns">,
    values: Iterable<{ label: string; value: string }>,
  ) {
    const byLabel = new Map<string, { label: string; values: string[] }>();
    for (const { label, value } of values) {
      const known = byLabel.get(plain(label));
      if (known) known.values.push(value);
      else byLabel.set(plain(label), { label, values: [value] });
    }
    const builtIn = Object.hasOwn(BUILT_IN, kind)
      ? BUILT_IN[kind as BuiltInKind]
      : undefined;
    const keys = new Set(existing.map(({ key }) => key));
    const usedBuiltIns = new Set<string>();
    for (const [word, found] of byLabel) {
      const field = fieldNamed(existing, word);
      const name = builtIn?.get(word);
      if (field) this.targets.set(word, { to: "custom", field });
      else if (name === "species" && linksSpecies(existing))
        this.targets.set(word, { to: "text" });
      else if (
        name &&
        !usedBuiltIns.has(name) &&
        (name !== "pronouns" || world.usePronouns)
      ) {
        usedBuiltIns.add(name);
        this.targets.set(word, { to: "builtIn", name });
      } else if (existing.length + this.added.length >= MAX_FIELDS) {
        this.targets.set(word, { to: "text" });
      } else {
        const made = newField(found.label, found.values, keys);
        keys.add(made.key);
        this.added.push(made);
        this.targets.set(word, { to: "custom", field: made });
      }
    }
  }

  /** All fields of the type once the new ones are added. */
  get fields(): FieldDefinition[] {
    return [...this.existing, ...this.added];
  }

  fit(values: readonly { label: string; value: string }[]): FittedFields {
    const fitted: FittedFields = { builtIn: {}, custom: {}, rest: [] };
    for (const { label, value } of values) {
      const target = this.targets.get(plain(label)) ?? { to: "text" };
      if (
        target.to === "builtIn" &&
        !Object.hasOwn(fitted.builtIn, target.name) &&
        value.length <= (BUILT_IN_MAX[target.name] ?? LINE_MAX * 4)
      ) {
        fitted.builtIn[target.name] = value;
        continue;
      }
      if (
        target.to === "custom" &&
        !Object.hasOwn(fitted.custom, target.field.key)
      ) {
        const read = readValue(target.field, value);
        if (read !== null) {
          fitted.custom[target.field.key] = read;
          continue;
        }
      }
      fitted.rest.push({ label, value });
    }
    return fitted;
  }
}

function newField(
  label: string,
  values: readonly string[],
  taken: ReadonlySet<string>,
): FieldDefinition {
  const base =
    label
      .normalize("NFKD")
      .replace(/\p{M}/gu, "")
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "_")
      .replace(/^_+|_+$/g, "")
      .slice(0, KEY_MAX - 5)
      .replace(/_+$/, "") || "field";
  let key = base;
  for (let n = 2; taken.has(key); n += 1) key = `${base}_${n}`;
  return {
    key,
    label: label.slice(0, LABEL_MAX).trim(),
    type: typeFor(values),
  };
}

function typeFor(values: readonly string[]): FieldDefinition["type"] {
  if (values.every((value) => numberIn(value) !== null)) return "number";
  if (values.every((value) => /^(?:yes|no|true|false)$/i.test(value.trim()))) {
    return "boolean";
  }
  return values.some((value) => value.length > LINE_MAX || value.includes("\n"))
    ? "textarea"
    : "text";
}

/** A number written plainly. "007" is a name and not the number 7. */
function numberIn(value: string): number | null {
  const text = value.trim();
  if (!/^-?(?:0|[1-9]\d{0,14})(?:\.\d{1,10})?$/.test(text)) return null;
  return Number(text);
}

/** The value as the field stores it, or null when the field can't hold it. */
function readValue(field: FieldDefinition, text: string): unknown {
  const read = parsedValue(field, text.trim());
  if (read === null) return null;
  try {
    return mergeCustomFields([field], {}, { [field.key]: read })[field.key];
  } catch {
    return null;
  }
}

/**
 * The options that a text lists, or null when any part of it is none of them.
 * An option can hold a separator itself, so the longest that fits is taken.
 */
function optionsIn(options: readonly string[], text: string): string[] | null {
  const known = new Map<string, string>();
  let widest = 1;
  for (const option of options) {
    if (!known.has(plain(option))) known.set(plain(option), option);
    widest = Math.max(widest, option.split(/[,;\n]/).length);
  }
  // The words, with the separator after each but the last.
  const parts = text.split(/(?<=[,;\n])/);
  // From the end, so that a choice is only made when the rest can be read too.
  const steps: ({ option: string; end: number } | undefined)[] = [];
  for (let start = parts.length - 1; start >= 0; start -= 1) {
    const most = Math.min(widest, parts.length - start);
    for (let width = most; width > 0 && !steps[start]; width -= 1) {
      const end = start + width;
      if (end < parts.length && !steps[end]) continue;
      const words = parts.slice(start, end).join("");
      const option = known.get(
        plain(end < parts.length ? words.slice(0, -1) : words),
      );
      if (option !== undefined) steps[start] = { option, end };
    }
  }
  const chosen = new Set<string>();
  for (let at = 0; at < parts.length;) {
    const step = steps[at];
    if (!step) return null;
    chosen.add(step.option);
    at = step.end;
  }
  return [...chosen];
}

function parsedValue(field: FieldDefinition, text: string): unknown {
  const option = (word: string) =>
    field.options?.find((known) => plain(known) === plain(word)) ?? null;
  switch (field.type) {
    case "text":
    case "textarea":
    case "url":
    case "dice":
      return text;
    case "date":
      return /^-?\d{1,6}-\d\d-\d\d$/.test(text) ? text : null;
    case "number":
      return numberIn(text);
    case "boolean":
      return /^(?:yes|true)$/i.test(text)
        ? true
        : /^(?:no|false)$/i.test(text)
          ? false
          : null;
    case "select":
      return option(text);
    case "multi_select":
      return optionsIn(field.options ?? [], text);
    // The types that `takesWords` leaves out.
    default:
      return null;
  }
}
