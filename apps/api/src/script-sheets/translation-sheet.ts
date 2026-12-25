import { BadRequestException } from "@nestjs/common";
import { SCRIPT_SHEET_LIMITS } from "@loreum/types";
import { languageCode } from "./languages";
import { MAX_CELL_LENGTH } from "./xlsx";
import { readXlsx, type ReadFor } from "./read-xlsx";
import type { Cell, SheetRow } from "./xlsx-reader";

/** A filled row of an uploaded translation sheet. */
export interface SheetTranslation {
  /** The row's number in the sheet. */
  row: number;
  id: string;
  original: string;
  translation: string;
}

const ID_HEADING = /^Id$/;
const ORIGINAL_HEADING = /^Original$/;
const TRANSLATION_HEADING = /^Translation \(([^()]+)\)$/;

const PROBLEM: Record<Extract<Cell, { problem: string }>["problem"], string> = {
  formula: "holds a formula",
  number: "holds a number or a date",
  error: "holds an error",
};

/**
 * Reads the translations of a sheet that was downloaded from Loreum and
 * filled in. The columns are found by their headings, in any order, and other
 * columns are ignored. Refuses what can't be read with the row's number.
 */
export async function readTranslationSheet(
  file: Buffer,
  reader: ReadFor,
): Promise<{
  language: string;
  rows: SheetTranslation[];
  /** How many rows have no translation. */
  empty: number;
}> {
  const [heading, ...rows] = await readXlsx(
    file,
    {
      maxRows: SCRIPT_SHEET_LIMITS.rows,
      titles: ["Id", "Original"],
      columns: [ID_HEADING, ORIGINAL_HEADING, TRANSLATION_HEADING],
    },
    reader,
  );
  const columns = columnsOf(heading);
  const seen = new Map<string, number>();
  const translations: SheetTranslation[] = [];
  let empty = 0;
  for (const row of rows) {
    const read = (column: keyof typeof columns.at, title: string) =>
      textIn(row, columns.at[column], title);
    // A formula left in an empty row says nothing about any text.
    if (!Object.values(columns.at).some((at) => holdsWords(row, at))) continue;
    const id = read("id", "Id").trim();
    const translation = read("translation", columns.title);
    if (!id) {
      if (!translation.trim()) continue;
      throw new BadRequestException(
        `Row ${row.number} has a translation but no id. Copy the id from the sheet you downloaded.`,
      );
    }
    const earlier = seen.get(id);
    if (earlier !== undefined) {
      throw new BadRequestException(
        `Rows ${earlier} and ${row.number} have the same id. Keep one of them.`,
      );
    }
    seen.set(id, row.number);
    if (!translation.trim()) {
      empty += 1;
      continue;
    }
    translations.push({
      row: row.number,
      id,
      original: read("original", "Original"),
      translation,
    });
  }
  return { language: columns.language, rows: translations, empty };
}

function columnsOf(heading: SheetRow | undefined) {
  const titles = [...(heading?.cells ?? [])].map(
    ([column, cell]) =>
      [column, "text" in cell ? cell.text.trim() : ""] as const,
  );
  const find = (heading: RegExp, name: string) => {
    const [first, second] = titles.filter(([, title]) => heading.test(title));
    if (!first) {
      throw new BadRequestException(
        `The first row has no column called ${name}. Upload the translation sheet you downloaded, with its first row unchanged.`,
      );
    }
    if (second) {
      throw new BadRequestException(
        `The first row has two columns called ${name}. Keep one of them.`,
      );
    }
    return first;
  };
  const [id] = find(ID_HEADING, "Id");
  const [original] = find(ORIGINAL_HEADING, "Original");
  const [translation, title] = find(
    TRANSLATION_HEADING,
    "Translation with its language, such as Translation (fr)",
  );
  const code = TRANSLATION_HEADING.exec(title)![1]!;
  const language = languageCode(code);
  if (!language) {
    throw new BadRequestException(
      `"${code.slice(0, 40)}" in the heading ${title.slice(0, 60)} isn't a language code such as fr or pt-BR.`,
    );
  }
  return { language, title, at: { id, original, translation } };
}

function holdsWords(row: SheetRow, column: number): boolean {
  const cell = row.cells.get(column);
  return cell !== undefined && "text" in cell && cell.text.trim() !== "";
}

function textIn(row: SheetRow, column: number, title: string): string {
  const cell = row.cells.get(column);
  if (!cell) return "";
  if ("problem" in cell) {
    throw new BadRequestException(
      `Row ${row.number}: the column ${title} ${PROBLEM[cell.problem]}, so its words can't be read. Format the cell as text and type them again.`,
    );
  }
  if (cell.text.length > MAX_CELL_LENGTH) {
    throw new BadRequestException(
      `Row ${row.number}: the column ${title} holds more than ${MAX_CELL_LENGTH.toLocaleString("en-US")} characters.`,
    );
  }
  return cell.text;
}
