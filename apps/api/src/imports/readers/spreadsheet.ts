import type { ImportKind, ImportTable, ImportTableChoice } from "@loreum/types";
import { readCsv } from "../files/csv";
import { FileRefusal } from "../files/refusal";
import { isGuide, type Sheet, type SheetRow } from "../files/sheet";
import { readWorkbook } from "../files/xlsx";
import { proposedRecord, withoutMarks, type ProposedRecord } from "../proposal";
import {
  HiddenParts,
  withoutComments,
  withoutHiddenWords,
} from "../text/hidden-parts";
import {
  isOnlyMark,
  isStateProperty,
  markOfName,
  markOfProperty,
  markOfTitle,
  type Mark,
} from "../text/hiding-words";
import { htmlToMarkdown, keepCode } from "../text/html-to-markdown";
import { oneLine } from "../text/lines";
import {
  extensionOf,
  Warnings,
  type FileProposal,
  type InputFile,
  type ReadOptions,
} from "./input";
import { found } from "./record-limits";
import { fieldLabel, guessedUse } from "./headings";
import { kindNamed, knownKind } from "./kinds";
import { otherNamesOf, safeName } from "./names";
import { typeSheets } from "./type-sheets";

export const SHEET_EXTENSIONS = ["csv", "tsv", "xlsx"];

/** How many of a column's values the author sees when matching it. */
const SAMPLES = 3;
const SAMPLE_LENGTH = 80;
/** Room for the longest label of a field, and for what `headingForField` adds. */
const HEADING_MAX = 120;

/** The most sheets, and columns of them all, that an author can look through. */
const TABLES_MAX = 200;
const COLUMNS_MAX = 3_000;

/** Reads each sheet as one kind of record, a row for each. */
export async function readSpreadsheets(
  inputs: readonly InputFile[],
  choices: Record<string, ImportTableChoice>,
  { maxRecords, typeNames = [] }: Omit<ReadOptions, "keepPicture">,
): Promise<FileProposal & { tables: ImportTable[] }> {
  const warnings = new Warnings();
  const tables: ImportTable[] = [];
  const records: ProposedRecord[] = [];
  const ownTypes = new Map(
    typeSheets(typeNames).map(({ type, sheet }) => [sheet.toLowerCase(), type]),
  );
  let rowsLeft = maxRecords;
  let columns = 0;
  for (const input of inputs) {
    const sheets =
      extensionOf(input.name) === "xlsx"
        ? await readWorkbook(input.bytes, input.name, rowsLeft)
        : [readCsv(input.bytes, rowsLeft)];
    const guide = sheets.find((sheet) => isGuide(sheet.rows));
    for (const sheet of sheets) {
      const [titles, ...rows] = sheet.rows;
      if (!titles || !rows.length || sheet === guide) continue;
      rowsLeft -= rows.length;
      if (isGuide(sheet.rows)) continue;
      const id = `t${tables.length + 1}`;
      const table = tableOf(id, input.name, sheet, ownTypes, choices[id] ?? {});
      tables.push(table);
      columns += table.columns.length;
      if (tables.length > TABLES_MAX || columns > COLUMNS_MAX) {
        throw new FileRefusal(
          "These spreadsheets have too many sheets or columns for one import. Split them into smaller imports.",
        );
      }
      for (const record of recordsOf(
        table,
        sheet.hidden,
        ownTypeOf(sheet.name, input.name, ownTypes) !== undefined,
        rows,
        warnings,
      )) {
        records.push(record);
      }
    }
  }
  if (!tables.length) {
    throw new FileRefusal(
      "These spreadsheets have no rows under their headings.",
    );
  }
  return { tables, ...found(records, warnings) };
}

const nameOf = (table: Pick<ImportTable, "file" | "sheet">) =>
  table.sheet === null ? table.file : `${table.file} › ${table.sheet}`;

function tableOf(
  id: string,
  file: string,
  sheet: Sheet,
  ownTypes: ReadonlyMap<string, string>,
  choice: ImportTableChoice,
): ImportTable {
  const [titles, ...rows] = sheet.rows;
  const samples = new Map<number, string[]>();
  for (const { cells } of rows) {
    for (const [index, cell] of cells) {
      const known = samples.get(index) ?? [];
      if (!("text" in cell) || known.length >= SAMPLES) continue;
      known.push(withoutMarks(cell.text).slice(0, SAMPLE_LENGTH));
      samples.set(index, known);
    }
  }
  const indexes = [...new Set([...titles!.cells.keys(), ...samples.keys()])];
  const used = new Set<string>();
  const columns = indexes
    .sort((a, b) => a - b)
    .map((index) => {
      const cell = titles!.cells.get(index);
      const written =
        cell && "text" in cell
          ? withoutMarks(cell.text).slice(0, HEADING_MAX)
          : "";
      const base =
        written.replace(/\s+/g, " ").trim() || `Column ${letters(index)}`;
      let heading = base;
      for (let n = 2; used.has(heading.toLowerCase()); n += 1) {
        heading = `${base} (${n})`;
      }
      used.add(heading.toLowerCase());
      return {
        index,
        heading,
        samples: samples.get(index) ?? [],
        use: guessedUse(heading, () =>
          rows.map(({ cells }) => {
            const cell = cells.get(index);
            return cell && "text" in cell ? cell.text : "";
          }),
        ),
      };
    });
  // One column holds the names: the first that says so, or the first of all.
  const name =
    columns.find(({ use }) => use === "name") ??
    columns.find(({ use }) => use === "field") ??
    columns[0]!;
  for (const column of columns) {
    if (column === name) column.use = "name";
    else if (column.use === "name") column.use = "field";
    column.use = choice.columns?.[column.index] ?? column.use;
  }
  return {
    id,
    file,
    sheet: sheet.name,
    rowCount: rows.length,
    kind: choice.kind ?? kindOfTable(sheet.name, file, ownTypes),
    columns,
  };
}

function letters(index: number): string {
  const rest = Math.floor(index / 26);
  return (
    (rest ? letters(rest - 1) : "") + String.fromCharCode(65 + (index % 26))
  );
}

const withoutEnding = (file: string) => file.replace(/\.[^.]+$/, "");

/** The world's type whose sheet this is, by its name or that of a CSV file. */
const ownTypeOf = (
  sheet: string | null,
  file: string,
  ownTypes: ReadonlyMap<string, string>,
) => ownTypes.get((sheet ?? withoutEnding(file)).trim().toLowerCase());

/** What the sheet's name, or else the file's, says that its rows are. */
function kindOfTable(
  sheet: string | null,
  file: string,
  ownTypes: ReadonlyMap<string, string>,
): ImportKind {
  const names = [sheet ?? "", withoutEnding(file)];
  const ownType = ownTypeOf(sheet, file, ownTypes);
  if (ownType) return `TYPE:${ownType}`;
  for (const name of names) {
    const known =
      knownKind(name) ??
      name
        .split(/[^\p{L}]+/u)
        .map(knownKind)
        .find((kind) => kind !== null);
    if (known) return known;
  }
  const own = names.find(
    (name) =>
      name &&
      !/^(?:sheet|data|table|export|book|untitled)?[\s\d_-]*$/i.test(name),
  );
  return (
    (own && kindNamed(own.replace(/[_-]+/g, " ").replace(/([^s])s$/, "$1"))) ||
    "CHARACTER"
  );
}

function recordsOf(
  table: ImportTable,
  hidden: boolean,
  /** Whether the table's name is that of a type, and so says nothing else. */
  isNamedAsType: boolean,
  rows: readonly SheetRow[],
  warnings: Warnings,
): ProposedRecord[] {
  const group = nameOf(table);
  const names = [table.sheet, withoutEnding(table.file)]
    .filter((name) => name !== null)
    .slice(isNamedAsType ? 1 : 0);
  return rows.flatMap((row): ProposedRecord[] => {
    const key = `${table.id}r${row.number}`;
    const draft = draftOf(table, row, {
      error: (heading) =>
        warnings.add(
          group,
          `The cell under "${heading}" contains a spreadsheet error, so it was left empty.`,
          row.number,
        ),
      unclear: (what) => warnings.hidRecord(what, group, key, row.number),
    });
    const given = draft.names.join(" ");
    for (const [what, name, mark] of [
      ...names.map((name) => ["name", name, markOfName(name)] as const),
      ["name", given.slice(0, 80), markOfTitle(given)] as const,
      ...draft.tags.map((tag) => ["tag", tag, markOfName(tag)] as const),
      [
        "category",
        draft.category ?? "",
        markOfName(draft.category ?? ""),
      ] as const,
    ]) {
      if (mark !== null) draft.secret = true;
      if (mark === "unclear") {
        warnings.hidRecord(`The ${what} "${name}"`, group, key, row.number);
      }
    }
    const name = safeName(given);
    if (!name) {
      warnings.add(
        group,
        "This row has no name, so it was left out.",
        row.number,
      );
      return [];
    }
    if (name !== given.replace(/\s+/g, " ").trim()) {
      warnings.add(
        group,
        `The name was too long or had characters that names can't have, so it's now "${name}".`,
        row.number,
      );
    }
    const texts = cleanTexts(draft.texts);
    if (texts.isTooDeep) {
      warnings.hidUnreadable(group, key, row.number);
    }
    return [
      proposedRecord({
        key,
        kind: table.kind,
        name,
        group,
        place: { file: group, row: row.number },
        secret: hidden || draft.secret,
        summary: oneLine(texts.texts.summary),
        text: texts.texts.description,
        backstory: texts.texts.backstory,
        notes: texts.texts.notes,
        secrets: texts.texts.secrets,
        sections: texts.sections,
        otherNames: otherNamesOf(name, draft.otherNames),
        tags: [...new Set(draft.tags)].filter((tag) => !isOnlyMark(tag)),
        fields: draft.fields,
        category: draft.category,
      }),
    ];
  });
}

type TextUse = "summary" | "description" | "backstory" | "notes" | "secrets";

function draftOf(
  table: ImportTable,
  { cells }: SheetRow,
  tell: {
    error: (heading: string) => void;
    unclear: (what: string) => void;
  },
) {
  const draft = {
    names: [] as string[],
    otherNames: [] as string[],
    tags: [] as string[],
    fields: [] as ProposedRecord["fields"],
    category: null as string | null,
    secret: false,
    texts: {
      summary: "",
      description: "",
      backstory: "",
      notes: "",
      secrets: "",
    },
  };
  const labelled = (heading: string, words: string) =>
    `**${heading}**\n\n${words}`;
  // One cell can hold any number of hidden parts, so they are joined once.
  const secrets: string[] = [];
  const addSecret = (words: string) => secrets.push(words);
  const hasManySecrets =
    table.columns.filter(({ use }) => use === "secrets").length > 1;
  for (const { index, heading, use } of table.columns) {
    const cell = cells.get(index);
    if (use === "ignore") continue;
    if (use === "secret") {
      if (cell && !("text" in cell)) {
        tell.error(heading);
        // An error can't say that the row is open.
        draft.secret = true;
        continue;
      }
      const value = cell ? withoutMarks(cell.text) : "";
      const mark = markOfCell(heading, value);
      if (mark === null) {
        if (value) draft.fields.push({ label: heading, value });
      } else if (mark !== "open") {
        draft.secret = true;
        if (mark === "unclear") {
          tell.unclear(`The column "${heading}"`);
          // What isn't only a mark can be the secret itself.
          if (value) addSecret(labelled(heading, value));
        }
      }
      continue;
    }
    if (!cell) continue;
    if (!("text" in cell)) {
      tell.error(heading);
      continue;
    }
    const written = withoutMarks(cell.text);
    if (use === "secrets") {
      addSecret(hasManySecrets ? labelled(heading, written) : written);
      continue;
    }
    const isText = use in draft.texts;
    const value = isText
      ? written
      : withoutComments(written, (comment) => {
          if (comment.trim()) addSecret(labelled(heading, comment.trim()));
          return "";
        });
    if (!value.trim()) continue;
    switch (use) {
      case "name":
        draft.names.push(value);
        break;
      case "otherNames":
        draft.otherNames = draft.otherNames.concat(value.split(/[,;\n]/));
        break;
      case "tags":
        draft.tags = draft.tags.concat(
          value
            .split(/[,;\n]/)
            .map((tag) => tag.trim().replace(/^#/, ""))
            .filter(Boolean),
        );
        break;
      case "category":
        draft.category ??= value.replace(/\s+/g, " ").slice(0, 100).trim();
        break;
      case "field":
        draft.fields.push({ label: fieldLabel(heading), value });
        break;
      default:
        draft.texts[use] = joined(draft.texts[use], value);
    }
  }
  draft.texts.secrets = secrets.filter(Boolean).join("\n\n");
  return draft;
}

const joined = (...texts: string[]) => texts.filter(Boolean).join("\n\n");

/**
 * What a cell says about its row in a column that the author or Loreum took
 * for a mark. Null for a fact in a column such as "Status".
 */
function markOfCell(heading: string, value: string): Mark | null {
  const mark = markOfProperty(heading, value);
  if (mark !== null || isStateProperty(heading)) return mark;
  return markOfProperty("secret", value);
}

/** The texts without HTML. What a comment hides becomes a section of the description. */
function cleanTexts(texts: Record<TextUse, string>) {
  const sections: ProposedRecord["sections"] = [];
  let isTooDeep = false;
  const clean = Object.fromEntries(
    Object.entries(texts).map(([use, source]) => {
      if (!/<|\|\||%%/.test(source)) return [use, source];
      const hidden = new HiddenParts();
      const code = keepCode(source);
      const words = withoutHiddenWords(code.text, (inner) =>
        hidden.hide(inner),
      );
      const html = htmlToMarkdown(words, {
        comment: (words) => hidden.hide(words),
        picture: (_source, caption) => caption,
      });
      isTooDeep ||= html.isTooDeep;
      const settled = hidden.settle(html.text);
      sections.push(
        ...settled.sections.map(({ id, body }) => ({
          id,
          body: code.restore(body),
        })),
      );
      const open = settled.sections.reduce(
        (text, { id }) => text.replace(marker(id), ""),
        settled.text,
      );
      return [use, code.restore(open).trim()];
    }),
  ) as Record<TextUse, string>;
  clean.description = [
    clean.description,
    ...sections.map(({ id }) => marker(id)),
  ]
    .filter(Boolean)
    .join("\n\n");
  return { texts: clean, sections, isTooDeep };
}

const marker = (id: string) => `<!-- loreum:section ${id} -->`;
