import type { ImportTableChoice } from "@loreum/types";
import { decodeText } from "../files/csv";
import { FileRefusal } from "../files/refusal";
import type { Proposal } from "../proposal";
import { openTree, type FileTree } from "./file-tree";
import { extensionOf, type InputFile, type ReadOptions } from "./input";
import { readSpreadsheets, SHEET_EXTENSIONS } from "./spreadsheet";
import { readVault } from "./vault";
import { isWorldAnvilRecord, readWorldAnvil } from "./world-anvil";

/** The most text that the records of one import hold together. */
const CHARACTERS_MAX = 10_000_000;
/** The most warnings that the author sees one by one. */
const WARNINGS_MAX = 300;
/** How many .json files are looked into for World Anvil's names. */
const JSON_LOOKED_INTO = 30;

const isSheet = ({ name }: InputFile) =>
  SHEET_EXTENSIONS.includes(extensionOf(name));

/** Finds out what the author's files are, and what records are in them. */
export async function readProposal(
  inputs: readonly InputFile[],
  tables: Record<string, ImportTableChoice>,
  options: ReadOptions,
): Promise<Proposal> {
  const proposal = await readBySource(inputs, tables, options);
  const characters = proposal.records.reduce(
    (total, record) =>
      total +
      record.text.length +
      record.backstory.length +
      record.notes.length +
      record.secrets.length +
      record.sections.reduce((all, { body }) => all + body.length, 0) +
      record.fields.reduce((all, { value }) => all + value.length, 0),
    0,
  );
  if (characters > CHARACTERS_MAX) {
    throw new FileRefusal(
      "These files hold too much text for one import. Import them in parts.",
    );
  }
  return {
    ...proposal,
    warnings: proposal.warnings.slice(0, WARNINGS_MAX),
    moreWarnings: Math.max(0, proposal.warnings.length - WARNINGS_MAX),
  };
}

async function readBySource(
  inputs: readonly InputFile[],
  tables: Record<string, ImportTableChoice>,
  options: ReadOptions,
): Promise<Omit<Proposal, "moreWarnings">> {
  if (inputs.every(isSheet)) {
    return {
      source: "SPREADSHEET",
      ...(await readSpreadsheets(inputs, tables, options.maxRecords)),
    };
  }
  if (inputs.some(isSheet)) {
    throw new FileRefusal(
      "Import spreadsheets on their own, and notes or a World Anvil export in another import.",
    );
  }
  const tree = await openTree(inputs);
  if (await isWorldAnvil(tree)) {
    return {
      source: "WORLD_ANVIL",
      tables: [],
      ...(await readWorldAnvil(tree, options)),
    };
  }
  const extensions = new Set(tree.files.map(({ path }) => extensionOf(path)));
  if (extensions.has("md") || extensions.has("markdown")) {
    return {
      source: "MARKDOWN",
      tables: [],
      ...(await readVault(tree, options)),
    };
  }
  throw new FileRefusal(
    SHEET_EXTENSIONS.some((extension) => extensions.has(extension))
      ? "This archive holds spreadsheets. Unpack it and choose the spreadsheets themselves."
      : "Loreum found no Markdown notes, spreadsheets, or World Anvil articles in these files.",
  );
}

async function isWorldAnvil(tree: FileTree): Promise<boolean> {
  const files = tree.files
    .filter(({ path }) => extensionOf(path) === "json")
    .slice(0, JSON_LOOKED_INTO);
  for (const file of files) {
    const bytes = await file.read(4 * 1024 * 1024);
    if (bytes && isWorldAnvilRecord(decodeText(bytes))) return true;
  }
  return false;
}
