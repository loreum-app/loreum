import {
  WORLD_KIND_RULES,
  type FieldDefinition,
  type ImportKind,
} from "@loreum/types";
import { writeWorkbook, type SheetToWrite } from "../script-sheets/xlsx";
import { GUIDE_MARK, MAX_COLUMNS } from "./files/sheet";
import { MAX_SHEETS } from "./files/xlsx";
import { fieldsForWords } from "./plan/fields";
import type { WorldTypes } from "./plan/world-snapshot";
import { headingFor, headingForField } from "./readers/headings";
import {
  BUILT_IN_SHEETS,
  GUIDE_SHEET,
  typeSheets,
} from "./readers/type-sheets";

/** A column of the blank spreadsheet, with what its instructions say of it. */
interface TemplateColumn {
  heading: string;
  help: string;
  width: number;
}

const NAME = {
  heading: headingFor("name"),
  help: "The main name. Every row needs one.",
  width: 28,
};
const TAGS = {
  heading: headingFor("tags"),
  help: "Short words to group records by. Put commas between them.",
  width: 24,
};
const SECRETS = {
  heading: headingFor("secrets"),
  help: "What readers and players must not know yet. It stays hidden until you share it.",
  width: 40,
};
const HIDDEN = [
  {
    heading: headingFor("notes"),
    help: "Notes for you and your co-authors. Loreum hides them from everyone else.",
    width: 40,
  },
  SECRETS,
  {
    heading: headingFor("secret"),
    help: "Write yes to hide the whole record from readers and players. Leave it empty to show it.",
    width: 10,
  },
];

/** The columns that every record has, apart from lore articles. */
const RECORD_COLUMNS: TemplateColumn[] = [
  NAME,
  {
    heading: headingFor("otherNames"),
    help: "Nicknames, titles, and earlier names. Put commas between them.",
    width: 28,
  },
  {
    heading: headingFor("summary"),
    help: "One or two sentences.",
    width: 40,
  },
  { heading: headingFor("description"), help: "The main text.", width: 60 },
  {
    heading: headingFor("backstory"),
    help: "What happened before the story begins.",
    width: 40,
  },
  TAGS,
  ...HIDDEN,
];

const LORE_COLUMNS: TemplateColumn[] = [
  { ...NAME, help: "The title of the article. Every row needs one." },
  {
    heading: headingFor("category"),
    help: "One group that the article belongs to, such as Religion or History.",
    width: 24,
  },
  {
    heading: headingFor("description"),
    help: "The text of the article.",
    width: 80,
  },
  TAGS,
  ...HIDDEN,
];

const RULES = [
  "Give each record its own row, on the sheet for its type.",
  "Keep the names of the sheets and the headings in the first row as they are.",
  "Leave a cell empty when you don't know what to write. You can leave whole sheets empty.",
  "To link to another record in a text, write its name in double square brackets, such as [[Mara Voss]].",
  "A spreadsheet can't bring in relationships, timeline events, or maps.",
  "Loreum doesn't import this sheet. You can keep it or delete it.",
];

/** What else to know of a record's secrets where players have characters. */
function ownPlayerHelp({ kind }: WorldTypes): string {
  if (kind && !WORLD_KIND_RULES[kind].playedAtTable) return "";
  return ` ${kind ? "A" : "In a tabletop game, a"} player can read this for their own character, so put what that player must not know under ${headingFor("notes")}.`;
}

/**
 * A blank spreadsheet with a sheet for each type and headings that reading a
 * spreadsheet matches without help (readers/spreadsheet.ts). Its first sheet
 * explains them.
 */
export function importTemplate(world: WorldTypes): Promise<Buffer> {
  const sheets = [
    ...BUILT_IN_SHEETS.map(([kind, name]) =>
      kind === "ARTICLE"
        ? { name, columns: LORE_COLUMNS, own: [], left: [] }
        : sheetOf(name, kind, world.fields[kind], world),
    ),
    ...typeSheets(world.types.map(({ name }) => name)).map(
      ({ type, sheet }, index) =>
        sheetOf(sheet, `TYPE:${type}`, world.types[index]!.fields, world),
    ),
  ];
  const written = sheets.slice(0, MAX_SHEETS - 1);
  const guide: SheetToWrite = {
    name: GUIDE_SHEET,
    columns: [
      { title: GUIDE_MARK, width: 32 },
      { title: "Heading", width: 28 },
      { title: "What to write", width: 90 },
    ],
    rows: [
      ...RULES.map((rule) => ["How it works", "", rule]),
      ...RECORD_COLUMNS.map((column) => [
        "Every sheet except Lore",
        column.heading,
        column === SECRETS ? column.help + ownPlayerHelp(world) : column.help,
      ]),
      ...LORE_COLUMNS.map(({ heading, help }) => ["Lore", heading, help]),
      ...written.flatMap(({ name, own, left }) => [
        ...own.map(({ heading, help }) => [name, heading, help]),
        ...(left.length
          ? [
              [
                name,
                "",
                `Fill these in after the import, as a spreadsheet can't hold them: ${left.join(", ")}.`,
              ],
            ]
          : []),
      ]),
      ...(written.length < sheets.length
        ? [
            [
              "How it works",
              "",
              `There is no room here for these types: ${sheets
                .slice(written.length)
                .map(({ name }) => name)
                .join(", ")}.`,
            ],
          ]
        : []),
    ],
  };
  return writeWorkbook([
    guide,
    ...written.map(({ name, columns }) => ({
      name,
      columns: columns.map(({ heading, width }) => ({ title: heading, width })),
      rows: [],
    })),
  ]);
}

function sheetOf(
  name: string,
  kind: ImportKind,
  fields: readonly FieldDefinition[],
  world: WorldTypes,
) {
  const fillable = fieldsForWords(kind, fields, world);
  const written = fillable.slice(0, MAX_COLUMNS - RECORD_COLUMNS.length);
  const own = written.map(({ label, field }) => ({
    heading: headingForField(label),
    help: field ? helpFor(field) : BUILT_IN_HELP[label]!,
    width: field?.type === "textarea" ? 40 : 20,
  }));
  const known = new Set(written.map(({ field }) => field));
  return {
    name,
    columns: [...RECORD_COLUMNS, ...own],
    own,
    left: fields
      // Loreum works out the calculated ones itself.
      .filter((field) => !known.has(field) && field.type !== "calculated")
      .map(({ label }) => label),
  };
}

const BUILT_IN_HELP: Record<string, string> = {
  Age: "A number or words, such as 34 or about 300.",
  Gender: "In your own words.",
  Pronouns: "Such as she/her or they/them.",
  Species: "Such as Human or Elf.",
  Role: "What the character does, such as Captain or Healer.",
  Region: "The larger area that the place is in.",
  Condition: "The state that the place is in, such as In ruins.",
  Ideology: "What the organization believes in.",
  Territory: "The area that the organization controls.",
};

/** What a field of the world's own takes, as reading the spreadsheet does. */
function helpFor(field: FieldDefinition): string {
  const { description, unit } = field;
  return [
    description?.replace(/([^.!?])\s*$/, "$1."),
    valueHelp(field),
    unit && `The unit is ${unit}. Leave it out of the cell.`,
  ]
    .filter(Boolean)
    .join(" ");
}

const hasComma = (options: readonly string[]) =>
  options.some((option) => option.includes(","));
const listed = (options: readonly string[]) =>
  options.join(hasComma(options) ? "; " : ", ");

function valueHelp({ type, options = [], min, max }: FieldDefinition): string {
  switch (type) {
    case "number":
      return min !== undefined && max !== undefined
        ? `A number from ${min} to ${max}.`
        : min !== undefined
          ? `A number, ${min} or more.`
          : max !== undefined
            ? `A number, ${max} or less.`
            : "A number.";
    case "boolean":
      return "Yes or no.";
    case "date":
      return "A date written as year-month-day, such as 2071-04-30.";
    case "url":
      return "A web address.";
    case "dice":
      return "Dice, such as 2d6+3.";
    case "select":
      return `One of these: ${listed(options)}.`;
    case "multi_select":
      return `One or more of these, with ${hasComma(options) ? "semicolons" : "commas"} between them: ${listed(options)}.`;
    default:
      return "In your own words.";
  }
}
