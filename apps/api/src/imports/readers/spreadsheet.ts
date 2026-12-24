import type {
  ImportColumnUse,
  ImportKind,
  ImportTable,
  ImportTableChoice,
} from "@loreum/types";
import { readCsv } from "../files/csv";
import { FileRefusal } from "../files/refusal";
import type { Sheet, SheetRow } from "../files/sheet";
import { readWorkbook } from "../files/xlsx";
import { proposedRecord, withoutMarks, type ProposedRecord } from "../proposal";
import { HiddenParts } from "../text/hidden-parts";
import { hidesByHeading, hidesByProperty } from "../text/hiding-words";
import { htmlToMarkdown, keepCode } from "../text/html-to-markdown";
import {
  extensionOf,
  TEXT_MAX,
  Warnings,
  type FileProposal,
  type InputFile,
} from "./input";
import { kindNamed, knownKind } from "./kinds";
import { otherNamesOf, safeName } from "./names";

export const SHEET_EXTENSIONS = ["csv", "tsv", "xlsx"];

/** How many of a column's values the author sees when matching it. */
const SAMPLES = 3;
const SAMPLE_LENGTH = 80;

/** Reads each sheet as one kind of record, a row for each. */
export async function readSpreadsheets(
  inputs: readonly InputFile[],
  choices: Record<string, ImportTableChoice>,
  maxRecords: number,
): Promise<FileProposal & { tables: ImportTable[] }> {
  const warnings = new Warnings();
  const tables: ImportTable[] = [];
  const records: ProposedRecord[] = [];
  let rowsLeft = maxRecords;
  for (const input of inputs) {
    const sheets =
      extensionOf(input.name) === "xlsx"
        ? await readWorkbook(input.bytes, input.name, rowsLeft)
        : [readCsv(input.bytes, rowsLeft)];
    for (const sheet of sheets) {
      const [titles, ...rows] = sheet.rows;
      if (!titles || !rows.length) continue;
      rowsLeft -= rows.length;
      const id = `t${tables.length + 1}`;
      const table = tableOf(id, input.name, sheet, choices[id] ?? {});
      tables.push(table);
      records.push(...recordsOf(table, sheet.hidden, rows, warnings));
    }
  }
  if (!tables.length) {
    throw new FileRefusal(
      "These spreadsheets have no rows under their headings.",
    );
  }
  return { records, tables, warnings: warnings.list, pictures: [] };
}

const nameOf = (table: Pick<ImportTable, "file" | "sheet">) =>
  table.sheet === null ? table.file : `${table.file} › ${table.sheet}`;

function tableOf(
  id: string,
  file: string,
  sheet: Sheet,
  choice: ImportTableChoice,
): ImportTable {
  const [titles, ...rows] = sheet.rows;
  const samples = new Map<number, string[]>();
  for (const { cells } of rows) {
    for (const [index, cell] of cells) {
      const known = samples.get(index) ?? [];
      if (!("text" in cell) || known.length >= SAMPLES) continue;
      const text = withoutMarks(cell.text).slice(0, SAMPLE_LENGTH);
      samples.set(index, [...known, text]);
    }
  }
  const indexes = [...new Set([...titles!.cells.keys(), ...samples.keys()])];
  const used = new Set<string>();
  const columns = indexes
    .sort((a, b) => a - b)
    .map((index) => {
      const cell = titles!.cells.get(index);
      const written =
        cell && "text" in cell ? withoutMarks(cell.text).slice(0, 100) : "";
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
        use: guessedUse(heading),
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
    kind: choice.kind ?? kindOfTable(sheet.name, file),
    columns,
  };
}

function letters(index: number): string {
  const rest = Math.floor(index / 26);
  return (
    (rest ? letters(rest - 1) : "") + String.fromCharCode(65 + (index % 26))
  );
}

/** What the sheet's name, or else the file's, says that its rows are. */
function kindOfTable(sheet: string | null, file: string): ImportKind {
  const names = [sheet ?? "", file.replace(/\.[^.]+$/, "")];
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

const USES: [ImportColumnUse, RegExp][] = [
  ["name", /^(?:(?:full |character |item |place |display )?name|title)$/],
  [
    "otherNames",
    /^(?:alias(?:es)?|other names?|aka|also known as|nicknames?)$/,
  ],
  ["tags", /^(?:tags?|labels?|keywords?)$/],
  ["summary", /^(?:summary|short description|tagline|blurb|excerpt)$/],
  [
    "description",
    /^(?:description|text|content|body|about|details|bio|biography|article)$/,
  ],
  ["backstory", /^(?:backstory|background|history)$/],
  ["notes", /^(?:notes?|comments?)$/],
  ["category", /^category$/],
];

function guessedUse(heading: string): ImportColumnUse {
  const word = heading
    .toLowerCase()
    .replace(/[\s_-]+/g, " ")
    .trim();
  if (hidesByHeading(heading) && !/^(?:secret|hidden|private)$/.test(word)) {
    return "secrets";
  }
  if (hidesByProperty(heading, "yes") !== null) return "secret";
  return USES.find(([, pattern]) => pattern.test(word))?.[0] ?? "field";
}

function recordsOf(
  table: ImportTable,
  hidden: boolean,
  rows: readonly SheetRow[],
  warnings: Warnings,
): ProposedRecord[] {
  const group = nameOf(table);
  return rows.flatMap((row): ProposedRecord[] => {
    const draft = draftOf(table, row, (heading) =>
      warnings.add(
        group,
        `The column "${heading}" holds an error in this row, so it was left empty.`,
        row.number,
      ),
    );
    const name = safeName(draft.names.join(" "));
    if (!name) {
      warnings.add(
        group,
        "This row has no name, so it was left out.",
        row.number,
      );
      return [];
    }
    if (name !== draft.names.join(" ").replace(/\s+/g, " ").trim()) {
      warnings.add(
        group,
        `Its name was changed to "${name}", because names can't be that long or hold those characters.`,
        row.number,
      );
    }
    const texts = cleanTexts(draft.texts);
    if (Object.values(texts.texts).some((text) => text.length > TEXT_MAX)) {
      warnings.add(
        group,
        "A text in this row is too long, so the row was left out. Split it into two records.",
        row.number,
      );
      return [];
    }
    return [
      proposedRecord({
        key: `${table.id}r${row.number}`,
        kind: table.kind,
        name,
        group,
        place: { file: group, row: row.number },
        secret: hidden || draft.secret,
        summary: texts.texts.summary.replace(/\s*\n\s*/g, " "),
        text: texts.texts.description,
        backstory: texts.texts.backstory,
        notes: texts.texts.notes,
        secrets: texts.texts.secrets,
        sections: texts.sections,
        otherNames: otherNamesOf(name, draft.otherNames),
        tags: [...new Set(draft.tags)],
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
  onError: (heading: string) => void,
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
  for (const { index, heading, use } of table.columns) {
    const cell = cells.get(index);
    if (!cell || use === "ignore") continue;
    if (!("text" in cell)) {
      onError(heading);
      // An error can't say that the row is open.
      if (use === "secret") draft.secret = true;
      continue;
    }
    const value = withoutMarks(cell.text);
    switch (use) {
      case "name":
        draft.names.push(value);
        break;
      case "otherNames":
        draft.otherNames.push(...value.split(/[,;\n]/));
        break;
      case "tags":
        draft.tags.push(
          ...value
            .split(/[,;\n]/)
            .map((tag) => tag.trim().replace(/^#/, ""))
            .filter(Boolean),
        );
        break;
      case "category":
        draft.category ??= value.replace(/\s+/g, " ").slice(0, 100).trim();
        break;
      case "secret":
        draft.secret ||=
          hidesByProperty(heading, value) ?? hidesByProperty("secret", value)!;
        break;
      case "field":
        draft.fields.push({ label: heading, value });
        break;
      default:
        draft.texts[use] = [draft.texts[use], value]
          .filter(Boolean)
          .join("\n\n");
    }
  }
  return draft;
}

/** The texts without HTML. What a comment hides becomes a section of the description. */
function cleanTexts(texts: Record<TextUse, string>) {
  const sections: ProposedRecord["sections"] = [];
  const clean = Object.fromEntries(
    Object.entries(texts).map(([use, source]) => {
      if (!source.includes("<")) return [use, source];
      const hidden = new HiddenParts();
      const code = keepCode(source);
      const html = htmlToMarkdown(code.text, {
        comment: (words) => hidden.hide(words),
        picture: (_source, caption) => caption,
      });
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
  return { texts: clean, sections };
}

const marker = (id: string) => `<!-- loreum:section ${id} -->`;
