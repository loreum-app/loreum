import { calculatedValues } from "@loreum/references";
import type { Prisma } from "../../../generated/prisma/client";
import {
  fieldsForKind,
  fieldsForKinds,
  linkedIds,
  readFieldSchema,
  type FieldDefinition,
} from "../../entity-field-schemas/field-schema";
import { speciesLinkOf, withSpeciesNames } from "../../entities/species-link";
import { loadLinkedRecords } from "../../entity-field-schemas/linked-records";
import { withinWorld } from "../../quests/quest-view";
import { conversationOutlines } from "../../quests/conversation-outlines";
import { loadPrefixes } from "../../references/reference-index";
import { Visibility } from "../../world-access/visibility";
import {
  completeRow,
  FACTS,
  FIELDS,
  FIXED_TABLES,
  GAME_DATA_FORMAT,
  GAME_DATA_VERSION,
  namesByAge,
  RECORDS,
  RECORD_LINKS,
  RECORD_REQUIREMENTS,
  tableSchema,
  translationsTable,
  type GameRow,
  type GameTable,
} from "./game-data-tables";
import {
  sheetTables,
  type GameDataWarning,
  type SheetRecord,
  type SheetTable,
} from "./game-data-sheets";
import {
  conversationRows,
  ExportedFacts,
  questRows,
  storyConversationSelect,
  storyFactSelect,
  storyQuestSelect,
  type StoryContext,
  type StoryRows,
} from "./game-data-story";
import { loadFieldNames } from "./field-export-names";
import { recordLinkRows, recordRequirementRows } from "./record-links";
import { pages } from "./pages";
import { exportedText, plainLinks } from "./plain-text";
import { loadSources, readStoryTexts } from "../../script-sheets/story-texts";
import type { ZipFile, ZipStream } from "./zip-stream";

type Tx = Prisma.TransactionClient;

const QUEST_BATCH = 20;
const CONVERSATION_BATCH = 10;
const RECORD_BATCH = 200;
/** Warnings the manifest lists; it counts the rest. */
const MAX_WARNINGS = 1000;

const byId = { id: "asc" } as const;

/** A type of record, with the query for its records and its own columns. */
interface RecordType {
  sheet: string;
  label: string;
  /** Set for the world's own types. */
  typeId: string | null;
  /** Whether an older type has the name its table would have. */
  clashes: boolean;
  where: Prisma.EntityWhereInput;
  schema: FieldDefinition[];
}

const RECORD_TYPE = {
  CHARACTER: "Character",
  LOCATION: "Location",
  ORGANIZATION: "Organization",
  ITEM: "Custom",
} as const;

const recordSelect = {
  id: true,
  name: true,
  type: true,
  kind: true,
  secret: true,
  summary: true,
  description: true,
  backstory: true,
  secrets: true,
  notes: true,
  character: { select: { voiceNotes: true } },
  item: { select: { itemTypeId: true } },
  textSections: { select: { id: true, body: true } },
} satisfies Prisma.EntitySelect;

const sheetSelect = {
  id: true,
  name: true,
  kind: true,
  character: true,
  location: true,
  organization: true,
  item: { select: { fields: true } },
} satisfies Prisma.EntitySelect;

type SheetEntity = Prisma.EntityGetPayload<{ select: typeof sheetSelect }>;

/** A table's file, started with its first row: an empty table has none. */
class TableFile {
  private file: ZipFile | null = null;
  rows = 0;

  constructor(
    private readonly zip: ZipStream,
    readonly table: GameTable,
  ) {}

  async write(rows: readonly GameRow[]) {
    if (!rows.length) return;
    this.file ??= this.zip.open(`tables/${this.table.name}.json`);
    const json = rows.map((row) =>
      JSON.stringify(completeRow(this.table, row), null, 2),
    );
    await this.file.write((this.rows ? ",\n" : "[\n") + json.join(",\n"));
    this.rows += rows.length;
  }

  async close() {
    await this.file?.write("\n]\n");
    await this.file?.close();
  }
}

/**
 * Writes a world's quests, conversations, and sheets as the tables of
 * docs/GAME_DATA_EXPORT.md. Without `secrets`, records marked secret, secret
 * sections, secrets, and notes are left out, an id that would name a secret
 * record is empty, and nothing names a type or kind that only secret records
 * have, or a field of such a kind.
 */
export async function writeGameData(
  tx: Tx,
  project: { id: string; name: string; slug: string; usePronouns: boolean },
  options: { secrets: boolean; exportedAt: Date },
  zip: ZipStream,
): Promise<void> {
  const { secrets, exportedAt } = options;
  const projectId = project.id;
  const secretIds = new Set(
    secrets
      ? []
      : (
          await tx.entity.findMany({
            where: { projectId, secret: true },
            select: { id: true },
          })
        ).map((row) => row.id),
  );
  const prefixes = await loadPrefixes(tx, projectId);
  const types = await recordTypes(tx, projectId);
  const namesOf = await loadFieldNames(tx, projectId);
  const fieldNames = (type: RecordType) => {
    const names = namesOf(typeKeyOf(type));
    // Only for a field added after nameWorldFields, just before this snapshot.
    names.complete(type.schema);
    return names;
  };
  /** Keys of the fields that no exported record can have. */
  const leftOutKeys = new Set<string>();
  const sheets: ({ type: RecordType } & ReturnType<typeof sheetTables>)[] = [];
  for (const type of types) {
    const schema = secrets
      ? type.schema
      : await openFields(tx, projectId, type);
    for (const field of type.schema) {
      if (!schema.includes(field)) leftOutKeys.add(field.key);
    }
    sheets.push({
      type,
      ...sheetTables({
        name: type.sheet,
        label: type.label,
        typeKey: typeKeyOf(type),
        schema,
        // Named with every field, so a name is the same in every export.
        names: fieldNames(type),
      }),
    });
  }

  const written: Record<string, unknown>[] = [];
  const writeTable = async (
    table: GameTable,
    batches: AsyncIterable<readonly GameRow[]> | Iterable<readonly GameRow[]>,
    details: object = {},
  ) => {
    const file = new TableFile(zip, table);
    for await (const rows of batches) await file.write(rows);
    await file.close();
    if (!file.rows) return;
    const schema = `schemas/${table.name}.schema.json`;
    await zip.file(schema, `${JSON.stringify(tableSchema(table), null, 2)}\n`);
    written.push({
      name: table.name,
      file: `tables/${table.name}.json`,
      schema,
      rows: file.rows,
      ...details,
    });
  };

  const facts = new ExportedFacts(
    await tx.storyFact.findMany({
      where: { projectId },
      select: storyFactSelect,
    }),
  );
  const story: StoryContext = {
    secrets,
    isSecret: (id) => secretIds.has(id),
    text: (value) => plainLinks(value, prefixes),
  };
  for (const table of FIXED_TABLES) {
    if (table === FACTS) {
      // Written after every outcome, which decide SetByStory.
      await writeTable(table, [facts.rows(story)]);
    } else if (table === RECORDS) {
      await writeTable(
        table,
        recordRows(tx, projectId, { types, secrets, prefixes }),
      );
    } else if (table === RECORD_LINKS) {
      await writeTable(table, recordLinkRows(tx, projectId, story));
    } else if (table === RECORD_REQUIREMENTS) {
      await writeTable(table, recordRequirementRows(tx, projectId, story));
    } else if (table !== FIELDS) {
      await writeTable(table, storyRows(tx, projectId, table, facts, story));
    }
  }

  const clashes: GameDataWarning[] = [];
  const warnings: GameDataWarning[] = [];
  let warningCount = 0;
  const warn = (warning: GameDataWarning) => {
    warningCount += 1;
    if (warnings.length >= MAX_WARNINGS) return;
    // A formula's error can name the field it looks for in a linked record.
    const words = warning.message.match(/\w+/g) ?? [];
    warnings.push(
      words.some((word) => leftOutKeys.has(word))
        ? { ...warning, message: "The formula has no result for this record." }
        : warning,
    );
  };
  for (const { type, tables } of sheets) {
    for (const table of tables) {
      await writeTable(
        table.table,
        sheetRows(tx, project, type, table, { secretIds, secrets, warn }),
        { type: type.label, typeId: type.typeId },
      );
    }
  }

  // Only what is about a table that has rows: a type with secret records
  // alone looks the same as one with none.
  const isWritten = (table: unknown) =>
    written.some(({ name }) => name === table);
  await writeTable(
    FIELDS,
    sheets.map(({ fields }) => fields.filter((row) => isWritten(row.Table))),
  );
  const languages = await tx.scriptTrack.findMany({
    where: { projectId, language: { not: "" } },
    distinct: ["language"],
    orderBy: { language: "asc" },
    select: { language: true },
  });
  for (const { language } of languages) {
    await writeTable(
      translationsTable(language),
      translationRows(tx, projectId, language),
      { language },
    );
  }
  for (const { type, clashes: columns } of sheets) {
    // Without secrets, the older type is mentioned only if it is there too.
    const hasOlder =
      secrets ||
      types
        .slice(0, types.indexOf(type))
        .some(
          (older) =>
            plainSheet(older) === plainSheet(type) && isWritten(older.sheet),
        );
    if (type.clashes && hasOlder) {
      clashes.push({
        table: type.sheet,
        row: "",
        column: "",
        message: `An older type would have the same table name as ${type.label}, so this one has a code.`,
      });
    }
    clashes.push(...columns);
  }
  const writtenClashes = clashes.filter(({ table }) => isWritten(table));

  const manifest = {
    format: GAME_DATA_FORMAT,
    version: GAME_DATA_VERSION,
    exportedAt: exportedAt.toISOString(),
    world: { id: project.id, name: project.name, slug: project.slug },
    containsSecrets: secrets,
    tables: written,
    warnings: [...writtenClashes, ...warnings].slice(0, MAX_WARNINGS),
    warningCount: writtenClashes.length + warningCount,
  };
  await zip.file("manifest.json", `${JSON.stringify(manifest, null, 2)}\n`);
}

/** What a type's field names are stored under. */
const typeKeyOf = ({ typeId, where }: RecordType) => typeId ?? `${where.type}`;

/** A type's table name without the code, as names are compared. */
const plainSheet = ({ sheet }: RecordType) =>
  sheet.replace(/_[0-9a-f]{8}$/, "").toLowerCase();

/** A type's fields without those of kinds that only secret records have. */
async function openFields(
  tx: Tx,
  projectId: string,
  { schema, where }: RecordType,
): Promise<FieldDefinition[]> {
  if (!schema.some((field) => field.kind)) return schema;
  const open = await tx.entity.findMany({
    where: { ...where, projectId, secret: false },
    distinct: ["kind"],
    select: { kind: true },
  });
  return fieldsForKinds(schema, new Set(open.map((row) => row.kind)));
}

async function recordTypes(tx: Tx, projectId: string): Promise<RecordType[]> {
  const builtIn = new Map(
    (await tx.entityFieldSchema.findMany({ where: { projectId } })).map(
      (row) => [row.entityType, readFieldSchema(row.fieldSchema)],
    ),
  );
  const custom = await tx.itemType.findMany({
    where: { projectId },
    orderBy: [{ createdAt: "asc" }, { id: "asc" }],
  });
  const names = namesByAge(custom, {
    keyOf: (type) => type.slug,
    fallback: "Type",
    reserved: ["Characters", "Locations", "Organizations", "Untyped"],
  });
  return [
    {
      sheet: "Sheet_Characters",
      label: "Characters",
      typeId: null,
      clashes: false,
      where: { type: "CHARACTER" },
      schema: builtIn.get("CHARACTER") ?? [],
    },
    {
      sheet: "Sheet_Locations",
      label: "Locations",
      typeId: null,
      clashes: false,
      where: { type: "LOCATION" },
      schema: builtIn.get("LOCATION") ?? [],
    },
    {
      sheet: "Sheet_Organizations",
      label: "Organizations",
      typeId: null,
      clashes: false,
      where: { type: "ORGANIZATION" },
      schema: builtIn.get("ORGANIZATION") ?? [],
    },
    ...custom.map((type): RecordType => ({
      sheet: `Sheet_${names.get(type)!.name}`,
      label: type.name,
      typeId: type.id,
      clashes: names.get(type)!.clashes,
      where: { type: "ITEM", item: { itemTypeId: type.id } },
      schema: readFieldSchema(type.fieldSchema),
    })),
    {
      sheet: "Sheet_Untyped",
      label: "Entries without a type",
      typeId: null,
      clashes: false,
      where: {
        type: "ITEM",
        OR: [{ item: null }, { item: { itemTypeId: null } }],
      },
      schema: [],
    },
  ];
}

/**
 * The rows of one quest or conversation table. Conditions and outcomes come
 * from both. The records are read again for each table, since a table's file
 * must be finished before the next begins and keeping every row would hold
 * the world in memory.
 */
async function* storyRows(
  tx: Tx,
  projectId: string,
  table: GameTable,
  facts: ExportedFacts,
  context: StoryContext,
): AsyncGenerator<GameRow[]> {
  const rowsOf = (rows: StoryRows) => rows[table.name] ?? [];
  if (!table.name.startsWith("Conversation")) {
    const quests = pages(QUEST_BATCH, (after) =>
      tx.quest.findMany({
        where: { projectId, id: { gt: after } },
        orderBy: byId,
        take: QUEST_BATCH,
        select: storyQuestSelect,
      }),
    );
    for await (const batch of quests) {
      const outlines = await conversationOutlines(
        tx,
        projectId,
        batch.flatMap((quest) =>
          quest.nodes.flatMap((node) => node.conversation?.id ?? []),
        ),
        { paths: true },
      );
      yield batch.flatMap((quest) =>
        rowsOf(questRows(withinWorld(quest), outlines, facts, context)),
      );
    }
  }
  if (!table.name.startsWith("Quest")) {
    const conversations = pages(CONVERSATION_BATCH, (after) =>
      tx.conversation.findMany({
        where: { projectId, id: { gt: after } },
        orderBy: byId,
        take: CONVERSATION_BATCH,
        select: storyConversationSelect,
      }),
    );
    for await (const batch of conversations) {
      yield batch.flatMap((conversation) =>
        rowsOf(conversationRows(conversation, facts, context)),
      );
    }
  }
}

/** The translations of the texts the world has now. */
async function* translationRows(
  tx: Tx,
  projectId: string,
  language: string,
): AsyncGenerator<GameRow[]> {
  const sources = await loadSources(tx, projectId);
  // By id, as every table, so that a rename moves no rows.
  sources.sort((a, b) => (a.id < b.id ? -1 : 1));
  for await (const { texts } of readStoryTexts(tx, projectId, {
    language,
    sources,
  })) {
    yield texts.flatMap(({ id, table, rowId, column, text, stored }) =>
      stored?.translation == null
        ? []
        : {
            Name: id,
            Table: table,
            RowId: rowId,
            Column: column,
            Text: stored.translation,
            UpToDate: stored.translatedFrom === text,
          },
    );
  }
}

async function* recordRows(
  tx: Tx,
  projectId: string,
  {
    types,
    secrets,
    prefixes,
  }: {
    types: readonly RecordType[];
    secrets: boolean;
    prefixes: Awaited<ReturnType<typeof loadPrefixes>>;
  },
): AsyncGenerator<GameRow[]> {
  const sheetOf = (row: {
    type: string;
    item: { itemTypeId: string | null } | null;
  }) =>
    row.type === "ITEM"
      ? (types.find(
          (type) =>
            type.typeId !== null && type.typeId === row.item?.itemTypeId,
        )?.sheet ?? "Sheet_Untyped")
      : types.find((type) => type.where.type === row.type)!.sheet;
  const batches = pages(RECORD_BATCH, (after) =>
    tx.entity.findMany({
      where: {
        projectId,
        id: { gt: after },
        ...(!secrets && { secret: false }),
      },
      orderBy: byId,
      take: RECORD_BATCH,
      select: recordSelect,
    }),
  );
  for await (const batch of batches) {
    yield batch.map((row): GameRow => {
      const written = (value: string | null | undefined) =>
        exportedText(value, row.textSections, secrets, prefixes);
      const secret = (value: string | null | undefined) =>
        secrets ? written(value) : "";
      return {
        Name: row.id,
        DisplayName: row.name,
        Type: RECORD_TYPE[row.type],
        SheetTable: sheetOf(row),
        Kind: row.kind ?? "",
        Summary: written(row.summary),
        Description: written(row.description),
        Backstory: written(row.backstory),
        Secret: row.secret,
        Secrets: secret(row.secrets),
        Notes: secret(row.notes),
        VoiceNotes: secret(row.character?.voiceNotes),
      };
    });
  }
}

/** The rows of one table of a type's sheet. */
async function* sheetRows(
  tx: Tx,
  project: { id: string; usePronouns: boolean },
  type: RecordType,
  table: SheetTable,
  options: {
    secretIds: ReadonlySet<string>;
    secrets: boolean;
    warn: (warning: GameDataWarning) => void;
  },
): AsyncGenerator<GameRow[]> {
  const { secretIds, secrets, warn } = options;
  const isLeftOut = (id: string) => secretIds.has(id);
  const batches = pages(RECORD_BATCH, (after) =>
    tx.entity.findMany({
      where: {
        ...type.where,
        projectId: project.id,
        id: { gt: after },
        ...(!secrets && { secret: false }),
      },
      orderBy: byId,
      take: RECORD_BATCH,
      select: sheetSelect,
    }),
  );
  for await (const batch of batches) {
    const values = new Map(batch.map((row) => [row.id, storedValues(row)]));
    const linked = linkedIds(type.schema, ...values.values());
    // A record left out is as absent to formulas as to links. Quests are
    // never left out, so the reader here is one who sees the whole world.
    const { links, entities } = await loadLinkedRecords(
      tx,
      project.id,
      type.schema,
      {
        ...linked,
        entities: linked.entities.filter((id) => !isLeftOut(id)),
      },
      Visibility.all(),
    );
    const withSpecies = await withSpeciesNames(
      tx,
      project.id,
      batch,
      Visibility.all(),
    );
    yield withSpecies.flatMap((row) => {
      const fields = fieldsForKind(type.schema, row.kind);
      const stored = values.get(row.id)!;
      const record: SheetRecord = {
        id: row.id,
        name: row.name,
        kind: row.kind,
        own: ownValues(row, project.usePronouns, isLeftOut),
        values: stored,
        fields,
        calculated: calculatedValues(fields, stored, { links }),
        hasLink: (id) => entities.has(id),
        isLeftOut,
      };
      return table.rows(record, warn);
    });
  }
}

function storedValues(row: SheetEntity): Record<string, unknown> {
  const stored =
    row.item?.fields ??
    (row.character ?? row.location ?? row.organization)?.customFields;
  return stored && typeof stored === "object" && !Array.isArray(stored)
    ? (stored as Record<string, unknown>)
    : {};
}

function ownValues(
  { character, location, organization }: SheetEntity,
  usePronouns: boolean,
  isLeftOut: (id: string) => boolean,
): Record<string, string> {
  if (character) {
    const species = speciesLinkOf(character.customFields);
    return {
      Species: species && isLeftOut(species) ? "" : (character.species ?? ""),
      Age: character.age ?? "",
      Role: character.role ?? "",
      Gender: character.gender ?? "",
      Pronouns: usePronouns ? (character.pronouns ?? "") : "",
    };
  }
  if (location) {
    return {
      Region: location.region ?? "",
      Condition: location.condition ?? "",
    };
  }
  if (organization) {
    const parent = organization.parentOrgId;
    return {
      ParentId: parent && !isLeftOut(parent) ? parent : "",
      Ideology: organization.ideology ?? "",
      Territory: organization.territory ?? "",
    };
  }
  return {};
}
