import { createHash } from "crypto";
import { factNameKey } from "@loreum/references";
import { slugify } from "../../common/utils/slug";

/*
 * The tables of a game data export (docs/GAME_DATA_EXPORT.md). Each table is
 * a JSON array of flat rows with the same columns in every row, and each
 * column has one type, so the rows load into a plain struct or class. No
 * value is null: an empty id or text is "", an empty number is 0.
 */

export const GAME_DATA_FORMAT = "loreum-game-data";
/** Raised when a column or table is removed or changes its meaning. */
export const GAME_DATA_VERSION = 1;

/** `id` and `ids` hold the Name of rows in the table `refersTo` names. */
export type GameColumnType =
  "text" | "texts" | "id" | "ids" | "number" | "integer" | "boolean" | "choice";

export interface GameColumn {
  name: string;
  type: GameColumnType;
  description: string;
  /** `choice` columns: the values, one of which every row has. */
  choices?: readonly string[];
  /** `choice` columns: whether a later export may add values. */
  open?: boolean;
  refersTo?: string;
}

export interface GameTable {
  name: string;
  description: string;
  columns: readonly GameColumn[];
}

export type GameValue = string | number | boolean | string[];
/** A row, with `Name` as its id. Columns left out get their empty value. */
export type GameRow = { Name: string } & Record<string, GameValue>;

const id = (
  name: string,
  refersTo: string,
  description: string,
): GameColumn => ({ name, type: "id", refersTo, description });
const ids = (
  name: string,
  refersTo: string,
  description: string,
): GameColumn => ({ name, type: "ids", refersTo, description });
/** A column of text. */
export const textColumn = (name: string, description: string): GameColumn => ({
  name,
  type: "text",
  description,
});
const choice = (
  name: string,
  choices: readonly string[],
  description: string,
  open = false,
): GameColumn => ({ name, type: "choice", choices, open, description });
const boolean = (name: string, description: string): GameColumn => ({
  name,
  type: "boolean",
  description,
});
const order: GameColumn = {
  name: "SortOrder",
  type: "integer",
  description: "The row's place among the rows with the same owner, from 0.",
};
const rowId = (description: string): GameColumn => ({
  name: "Name",
  type: "text",
  description,
});

/** The value a row has for a column it holds nothing in. */
export function emptyValue(column: GameColumn): GameValue {
  switch (column.type) {
    case "number":
    case "integer":
      return 0;
    case "boolean":
      return false;
    case "ids":
    case "texts":
      return [];
    case "choice":
      return column.choices![0]!;
    default:
      return "";
  }
}

/** A row with every column of its table, in the table's order. */
export function completeRow(table: GameTable, row: GameRow): GameRow {
  return Object.fromEntries(
    table.columns.map((column) => [
      column.name,
      row[column.name] ?? emptyValue(column),
    ]),
  ) as GameRow;
}

const conditionIds = ids(
  "ConditionIds",
  "Conditions",
  "What has to hold for this to be available. All of them must.",
);
const outcomeIds = ids(
  "OutcomeIds",
  "Outcomes",
  "What changes when the player gets here or picks this.",
);

export const QUESTS: GameTable = {
  name: "Quests",
  description: "One row per quest.",
  columns: [
    rowId("The quest's id."),
    textColumn("DisplayName", "The quest's name."),
    textColumn("Summary", "Markdown."),
    choice(
      "Status",
      ["Planned", "Active", "Completed", "Failed", "Abandoned"],
      "The status the writer gave the quest in Loreum.",
    ),
    id("GiverId", "Records", "Who gives the quest."),
    id("LocationId", "Records", "Where the quest is."),
    textColumn("Reward", "The reward, as the writer described it."),
    textColumn("RecommendedLevel", "As the writer typed it, such as 3-5."),
    ids(
      "StartStepIds",
      "QuestSteps",
      "Where the quest starts. More than one when the writer left several ways in.",
    ),
    textColumn("Notes", "The writer's notes. Empty when secrets are left out."),
  ],
};

export const QUEST_STEPS: GameTable = {
  name: "QuestSteps",
  description: "One row per card of a quest's flowchart.",
  columns: [
    rowId("The step's id."),
    id("QuestId", "Quests", "The quest it belongs to."),
    choice(
      "Kind",
      ["Step", "Choice", "Conversation", "Ending"],
      "A step has at most one path out, a choice one per option, a conversation one per ending of the conversation, and an ending none.",
    ),
    textColumn("DisplayName", "The step's title, or the conversation's name."),
    textColumn("Description", "Markdown."),
    id("LocationId", "Records", "Where it happens."),
    ids("CharacterIds", "Records", "Who is there."),
    id("ConversationId", "Conversations", "Set when Kind is Conversation."),
    outcomeIds,
  ],
};

export const QUEST_PATHS: GameTable = {
  name: "QuestPaths",
  description: "One row per way from one step to the next.",
  columns: [
    rowId(
      "The path's id. A path out of a conversation has the ids of its step and of the ending line, joined with _.",
    ),
    id("QuestId", "Quests", "The quest it belongs to."),
    id("FromStepId", "QuestSteps", "The step it leaves."),
    id("ToStepId", "QuestSteps", "Empty while it leads nowhere yet."),
    order,
    textColumn("Label", "The option's text, or the ending's name."),
    id(
      "EndingLineId",
      "ConversationLines",
      "The ending of the conversation it continues. Empty from a conversation for any other way it ends.",
    ),
    conditionIds,
    outcomeIds,
  ],
};

export const CONVERSATIONS: GameTable = {
  name: "Conversations",
  description: "One row per conversation.",
  columns: [
    rowId("The conversation's id."),
    textColumn("DisplayName", "The conversation's name."),
    ids(
      "StartLineIds",
      "ConversationLines",
      "The opening lines, in order. Speak the first whose conditions hold.",
    ),
    textColumn("Notes", "The writer's notes. Empty when secrets are left out."),
  ],
};

export const CONVERSATION_LINES: GameTable = {
  name: "ConversationLines",
  description: "One row per line, reply, check, jump, and ending.",
  columns: [
    rowId("The line's id."),
    id("ConversationId", "Conversations", "The conversation it belongs to."),
    id("ParentId", "ConversationLines", "The line it follows."),
    order,
    choice(
      "Kind",
      ["Line", "Reply", "Ending", "Jump", "Check", "Section"],
      "Line is spoken, Reply is picked by the player, Ending ends the conversation, Jump continues at GoesToId, Check tests a skill, and Section groups lines.",
    ),
    textColumn(
      "Text",
      "What is said, the ending's or section's name, or what a check tests.",
    ),
    id(
      "SpeakerId",
      "Records",
      "Who says a line. Empty for a narrator and for every other kind.",
    ),
    boolean(
      "SpeakerLeftOut",
      "Whether the line has a speaker who is secret and was left out.",
    ),
    textColumn("Direction", "How it is said."),
    id("GoesToId", "ConversationLines", "Where a jump continues."),
    textColumn(
      "Difficulty",
      "What a check has to reach, as the writer typed it.",
    ),
    choice(
      "Outcome",
      ["None", "Pass", "Fail"],
      "For a line that follows a check: which result leads here.",
    ),
    ids(
      "NextLineIds",
      "ConversationLines",
      "The lines that follow, in order. After a line with none, go back to the replies last offered.",
    ),
    conditionIds,
    outcomeIds,
  ],
};

export const FACTS: GameTable = {
  name: "Facts",
  description:
    "Every story fact, which conditions read and outcomes change, such as having met someone or a companion's approval.",
  columns: [
    rowId("The fact's id, made from its first name. Renaming it keeps the id."),
    textColumn("DisplayName", "The fact's name."),
    textColumn(
      "Description",
      "The writer's notes. Empty when secrets are left out.",
    ),
    choice(
      "Type",
      ["Boolean", "Number", "Text"],
      "What the fact's values are. Later exports may add types.",
      true,
    ),
    textColumn("DefaultValue", "The value at the start of the game, as text."),
    boolean(
      "SetByStory",
      "Whether an outcome changes it. When false, your game decides it, as for a skill or the time of day.",
    ),
    {
      name: "MergedIds",
      type: "texts",
      description:
        "Ids of facts the writer merged into this one, so a game can find them in its saved data.",
    },
  ],
};

const factUse = (
  verb: string,
  operators: readonly string[],
  owners: readonly string[],
): GameColumn[] => [
  choice("OwnerTable", owners, "The table the owner is in."),
  { name: "OwnerId", type: "id", description: `The row that ${verb} it.` },
  order,
  id("FactId", "Facts", "The fact."),
  choice("Operator", operators, "Later exports may add operators.", true),
  textColumn("Value", "The value, as text in the form the fact's Type uses."),
];

export const CONDITIONS: GameTable = {
  name: "Conditions",
  description:
    "One row per condition of a path or line. All of an owner's conditions must hold.",
  columns: [
    rowId(
      "The condition's id: its owner's and its fact's, with a number after the first on one fact.",
    ),
    ...factUse(
      "needs",
      ["Equals", "NotEquals", "AtLeast", "AtMost", "MoreThan", "LessThan"],
      ["QuestPaths", "ConversationLines"],
    ),
  ],
};

export const OUTCOMES: GameTable = {
  name: "Outcomes",
  description:
    "One row per change that a step, path, or line makes to a fact, in order.",
  columns: [
    rowId(
      "The outcome's id: its owner's and its fact's, with a number after the first on one fact.",
    ),
    ...factUse(
      "changes",
      ["Set", "Add", "Subtract"],
      ["QuestSteps", "QuestPaths", "ConversationLines"],
    ),
  ],
};

export const RECORDS: GameTable = {
  name: "Records",
  description:
    "One row per character, place, organization, and entry of the world's own types. Its sheet has the same id in the table SheetTable names.",
  columns: [
    rowId("The record's id."),
    textColumn("DisplayName", "The record's name."),
    choice(
      "Type",
      ["Character", "Location", "Organization", "Custom"],
      "Custom for the world's own types, such as creatures and items.",
    ),
    textColumn("SheetTable", "The table that holds its sheet."),
    textColumn(
      "Kind",
      "The kind of character, place, or organization, if any.",
    ),
    textColumn("Summary", "Markdown."),
    textColumn("Description", "Markdown."),
    textColumn("Backstory", "Markdown."),
    boolean("Secret", "Whether the record is marked secret in Loreum."),
    textColumn("Secrets", "Its secrets. Empty when secrets are left out."),
    textColumn("Notes", "The writer's notes. Empty when secrets are left out."),
    textColumn("VoiceNotes", "How it speaks. Empty when secrets are left out."),
  ],
};

export const RECORD_LINKS: GameTable = {
  name: "RecordLinks",
  description:
    "One row per relationship that says what needs what, as in a skill tree, or what is strong against what, and per relationship in the family tree. A relationship without any of these meanings is not here.",
  columns: [
    rowId("The relationship's id."),
    id(
      "FromId",
      "Records",
      "The record that needs, or is strong against. The first person of a family relationship.",
    ),
    id(
      "ToId",
      "Records",
      "The record that is needed, or is weak. The second person of a family relationship.",
    ),
    choice(
      "Kind",
      ["Needs", "StrongAgainst", "Family"],
      "Needs: a player has to have ToId before FromId. All of them, when there are several. Family: a family relationship that has neither of the other meanings. Later exports may add kinds.",
      true,
    ),
    textColumn(
      "Family",
      "What FromId is to ToId in the family tree: Parent, AdoptiveParent, StepParent, FosterParent, OtherParent, Child, AdoptiveChild, StepChild, FosterChild, OtherChild, Partner, or Sibling. Empty when it isn't in the tree.",
    ),
    textColumn("Label", "The writer's words for it, read from FromId."),
    textColumn("Note", "The relationship's description. Markdown."),
    boolean("Secret", "Whether the relationship is marked secret in Loreum."),
  ],
};

export const RECORD_REQUIREMENTS: GameTable = {
  name: "RecordRequirements",
  description:
    "One row per record that needs a level, because it is past a level line of a skill tree or tech tree, or needs a record that is.",
  columns: [
    rowId("The record's id."),
    id("RecordId", "Records", "The same id."),
    {
      name: "Level",
      type: "integer",
      description: "The level a player needs. 0 for none.",
    },
    textColumn(
      "LevelName",
      "The name of the line, for a line without a level, such as Bronze Age.",
    ),
    {
      name: "LevelNameOrder",
      type: "integer",
      description:
        "The place of LevelName among the world's names, from 1. A higher one comes later. 0 for none.",
    },
  ],
};

export const FIELDS: GameTable = {
  name: "Fields",
  description: "What each column of the sheet tables is, for labels in a UI.",
  columns: [
    rowId("The table's and the column's names, joined with _."),
    textColumn("Table", "The sheet table."),
    textColumn("Column", "The column."),
    textColumn("FieldKey", "The field's key in Loreum."),
    textColumn("DisplayName", "The field's label."),
    textColumn(
      "FieldType",
      "The field's type in Loreum, such as number or dice.",
    ),
    textColumn("Unit", "The unit, such as rounds."),
    textColumn("Section", "The part of the sheet it is under."),
    textColumn("Kind", "The kind of record that has it. Empty for every kind."),
    { name: "Options", type: "texts", description: "The choices, if any." },
  ],
};

/** The table of one language's translations. */
export const translationsTable = (language: string): GameTable => ({
  name: `Translations_${language.replaceAll("-", "_")}`,
  description:
    "One row per translated text, for the language the manifest names.",
  columns: [
    rowId(
      "The text's id in voice scripts and translation sheets: a line's id, or a row's id and its column joined with _.",
    ),
    choice(
      "Table",
      ["ConversationLines", "Quests", "QuestSteps", "QuestPaths"],
      "The table that has the original.",
    ),
    { name: "RowId", type: "id", description: "The row it is in." },
    textColumn("Column", "The column it is in."),
    textColumn("Text", "The translation."),
    boolean(
      "UpToDate",
      "Whether it was made from the original as it is now. When false, the original changed since.",
    ),
  ],
});

/** The tables every world has the same columns in. */
export const FIXED_TABLES: readonly GameTable[] = [
  QUESTS,
  QUEST_STEPS,
  QUEST_PATHS,
  CONVERSATIONS,
  CONVERSATION_LINES,
  CONDITIONS,
  OUTCOMES,
  FACTS,
  RECORDS,
  RECORD_LINKS,
  RECORD_REQUIREMENTS,
  FIELDS,
];

/** The JSON Schema of a table's file. */
export function tableSchema(table: GameTable): Record<string, unknown> {
  return {
    $schema: "https://json-schema.org/draft/2020-12/schema",
    title: table.name,
    description: table.description,
    type: "array",
    items: {
      type: "object",
      required: table.columns.map((column) => column.name),
      properties: Object.fromEntries(
        table.columns.map((column) => [column.name, columnSchema(column)]),
      ),
    },
  };
}

function columnSchema(column: GameColumn): Record<string, unknown> {
  const refersTo = column.refersTo
    ? ` The Name of ${column.type === "ids" ? "rows" : "a row"} in ${column.refersTo}.`
    : "";
  const description = column.description + refersTo;
  switch (column.type) {
    case "ids":
    case "texts":
      return { description, type: "array", items: { type: "string" } };
    case "number":
    case "integer":
    case "boolean":
      return { description, type: column.type };
    case "choice":
      return column.open
        ? { description, type: "string", examples: column.choices }
        : { description, type: "string", enum: column.choices };
    default:
      return column.name === "Name"
        ? { description, type: "string", minLength: 1 }
        : { description, type: "string" };
  }
}

export function shortHash(value: string): string {
  return createHash("sha256").update(value).digest("hex").slice(0, 8);
}

/**
 * The id of the fact with an export key. Keys that differ only in case get the
 * same id, and no two others do: words of plain letters and digits read as
 * written, and anything else gets a hash of the key.
 */
export function factId(exportKey: string): string {
  const key = factNameKey(exportKey);
  // "none" is the empty name in Unreal Engine.
  if (/^[a-z0-9]+(?: [a-z0-9]+)*$/.test(key) && key.length <= 64) {
    if (key !== "none") return key.replaceAll(" ", "_");
  }
  const words = slugify(key, "fact")
    .replace(/[^a-z0-9]+/g, "_")
    .slice(0, 48)
    .replace(/^_+|_+$/g, "");
  return `${words || "fact"}_${shortHash(key)}`;
}

/**
 * A key such as hit_points as the start of a column or table name: letters
 * and digits, starting with a letter, which every engine's language accepts.
 */
export function pascalName(key: string, fallback: string): string {
  const name = key
    .split(/[^A-Za-z0-9]+/)
    .filter(Boolean)
    .map((word) => word[0]!.toUpperCase() + word.slice(1))
    .join("");
  if (!name) return `${fallback}${shortHash(key)}`;
  return /^[0-9]/.test(name) ? `${fallback}${name}` : name;
}

/** A name, and whether it has a hash because another item would share it. */
export interface DistinctName {
  name: string;
  clashes: boolean;
}

/**
 * Names for `items`, given oldest first, that differ from each other and from
 * `reserved` even without regard to case, as Unreal Engine compares them. The
 * oldest of those that would clash keeps the plain name and the others get a
 * hash of their own key, so adding an item changes no other's name.
 */
export function namesByAge<T>(
  items: readonly T[],
  options: {
    keyOf: (item: T) => string;
    fallback: string;
    reserved: readonly string[];
  },
): Map<T, DistinctName> {
  const { keyOf, fallback, reserved } = options;
  const reservedNames = new Set(reserved.map((name) => name.toLowerCase()));
  const taken = new Set(reservedNames);
  return new Map(
    items.map((item) => {
      let base = pascalName(keyOf(item), fallback);
      if (reservedNames.has(base.toLowerCase())) base += fallback;
      const clashes = taken.has(base.toLowerCase());
      const name = clashes ? `${base}_${shortHash(keyOf(item))}` : base;
      taken.add(name.toLowerCase());
      return [item, { name, clashes }];
    }),
  );
}
