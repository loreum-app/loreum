import type { ImportTableChoice } from "@loreum/types";
import { decodeText } from "../files/csv";
import { FileRefusal } from "../files/refusal";
import type { Proposal } from "../proposal";
import { openTree, type FileTree } from "./file-tree";
import { extensionOf, type InputFile, type ReadOptions } from "./input";
import { readSpreadsheets, SHEET_EXTENSIONS } from "./spreadsheet";
import { readVault } from "./vault";
import { isWorldAnvilRecord, readWorldAnvil } from "./world-anvil";

/** The most text in one proposal, counting every name, label, and path. */
const CHARACTERS_MAX = 10_000_000;
/** The most that a proposal takes as JSON, which it is stored and planned as. */
const PROPOSAL_MAX_BYTES = 40 * 1024 * 1024;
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
  const { warnings, ...read } = await readBySource(inputs, tables, options);
  return {
    ...read,
    warnings: warnings.slice(0, WARNINGS_MAX),
    moreWarnings: Math.max(0, warnings.length - WARNINGS_MAX),
  };
}

/** The proposal as JSON, or a refusal when it is too large to work with. */
export function proposalFile(proposal: Proposal): Uint8Array<ArrayBuffer> {
  if (charactersIn(proposal) > CHARACTERS_MAX) throw new FileRefusal(TOO_MUCH);
  const bytes = new TextEncoder().encode(JSON.stringify(proposal));
  if (bytes.byteLength > PROPOSAL_MAX_BYTES) throw new FileRefusal(TOO_MUCH);
  return bytes;
}

const TOO_MUCH =
  "These files have too much text for one import. Split them into smaller imports.";

function charactersIn(value: unknown): number {
  if (typeof value === "string") return value.length;
  if (typeof value !== "object" || value === null) return 0;
  let characters = 0;
  for (const inner of Object.values(value)) characters += charactersIn(inner);
  return characters;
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
      "You can't import spreadsheets together with other files. Import the spreadsheets first, and then the other files.",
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
      ? "This .zip file contains spreadsheets. Unzip it and upload the spreadsheets themselves."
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
