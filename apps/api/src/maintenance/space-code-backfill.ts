import { countWords } from "@loreum/references";
import { SPACE_CODE, withoutEdgeSpaceCodes } from "@loreum/rich-text";
import { Prisma, type PrismaClient } from "../../generated/prisma/client";
import { markHistoryIncomplete } from "../audit/history-rows";
import { whenWorldIsFree } from "../common/database-conflicts";
import {
  lockRecord,
  type LedgerModel,
  type RecordRef,
  type Table,
  type Tx,
} from "../audit/record-snapshot";
import { isSourceModel, reindexSource } from "../references/reference-index";

/** Where each kind of record keeps the texts written in the editor. */
interface TextColumns {
  /** The table's name in snapshots, and in the database. */
  table: Table;
  sqlTable: string;
  columns: string[];
}

const TEXTS: Partial<Record<LedgerModel, TextColumns>> = {
  Entity: {
    table: "entity",
    sqlTable: "entities",
    columns: ["summary", "description", "backstory", "secrets", "notes"],
  },
  Relationship: {
    table: "relationship",
    sqlTable: "relationships",
    columns: ["description"],
  },
  LoreArticle: {
    table: "loreArticle",
    sqlTable: "lore_articles",
    columns: ["content"],
  },
  TimelineEvent: {
    table: "timelineEvent",
    sqlTable: "timeline_events",
    columns: ["description"],
  },
  Era: { table: "era", sqlTable: "eras", columns: ["description"] },
  Plotline: {
    table: "plotline",
    sqlTable: "plotlines",
    columns: ["description", "thematicStatement"],
  },
  PlotPoint: {
    table: "plotPoint",
    sqlTable: "plot_points",
    columns: ["description", "guidance"],
  },
  PlotStructure: {
    table: "plotStructure",
    sqlTable: "plot_structures",
    columns: ["description"],
  },
  Work: { table: "work", sqlTable: "works", columns: ["synopsis"] },
  Chapter: { table: "chapter", sqlTable: "chapters", columns: ["notes"] },
  Scene: {
    table: "scene",
    sqlTable: "scenes",
    columns: ["description", "content", "styleNotes"],
  },
  Quest: {
    table: "quest",
    sqlTable: "quests",
    columns: ["summary", "notes"],
  },
  Conversation: {
    table: "conversation",
    sqlTable: "conversations",
    columns: ["notes"],
  },
};

const COLUMNS_OF_TABLE = new Map<string, string[]>(
  Object.values(TEXTS).map(({ table, columns }) => [table, columns]),
);

type Values = Record<string, unknown>;

/** One transaction covers a record's whole history, which can be long. */
const TIMEOUT_MS = 60_000;

/**
 * Removes the codes "&#x20;" that the editor wrote until 0.17 for spaces at
 * the start and end of lines (see withoutEdgeSpaceCodes), from records' texts
 * and from their history.
 *
 * A record is changed together with all of its history entries, in one
 * transaction that holds the record's lock. The view and the restore data of
 * an entry share some of their texts, and both restoring a version and the
 * automatic saves that extend an entry compare its texts with the record's,
 * so they have to change alike. It adds no entry, because an entry newer than
 * the ones there would keep them from being undone. The record's newest entry
 * gets this transaction's id, as when an automatic save extends it, so that
 * incremental exports send the record again. The world can't be restored to a
 * moment before the change.
 *
 * Secret sections stay as they are: the history has only digests of their
 * words, which would no longer match them.
 *
 * A record that can't be cleaned, such as one whose history takes longer than
 * the timeout, stays as it was and is listed in the result.
 *
 * Run it once no release before 0.17 serves, because those write the codes.
 * Safe to run again.
 */
export async function backfillSpaceCodes(
  prisma: PrismaClient,
  options: {
    /** Write the changes. Without it, the run only counts them. */
    apply: boolean;
    /** Called as soon as a record can't be cleaned. */
    onFailure?: (failure: SpaceCodeFailure) => void;
  },
): Promise<SpaceCodeResult> {
  const total: SpaceCodeResult = { records: 0, entries: 0, failed: [] };
  for (const ref of await recordsWithCodes(prisma)) {
    try {
      const clean = () =>
        prisma.$transaction(
          async (tx) => {
            await lockRecord(tx, ref);
            return {
              record: await cleanRecord(tx, ref, options.apply),
              entries: await cleanHistory(tx, ref, options.apply),
            };
          },
          { timeout: TIMEOUT_MS },
        );
      const cleaned = await whenWorldIsFree(clean, Infinity);
      if (cleaned.record) total.records += 1;
      total.entries += cleaned.entries;
    } catch (error) {
      const reason = error instanceof Error ? error.message : String(error);
      const failure = { ...ref, reason: reason.trim() };
      total.failed.push(failure);
      options.onFailure?.(failure);
    }
  }
  return total;
}

/** A record that was left as it is. */
export interface SpaceCodeFailure extends RecordRef {
  reason: string;
}

export interface SpaceCodeResult {
  /** Records whose own texts were cleaned, or that a dry run would clean. */
  records: number;
  /** The same of history entries. */
  entries: number;
  failed: SpaceCodeFailure[];
}

const WITH_CODE = `%${SPACE_CODE}%`;

const column = (name: string) => Prisma.raw(`"${name}"`);

/** The records with a code in a text or in their history, deleted ones too. */
async function recordsWithCodes(prisma: PrismaClient): Promise<RecordRef[]> {
  const own = Object.entries(TEXTS).map(
    ([model, { sqlTable, columns }]) => Prisma.sql`
      SELECT "projectId", ${model} AS "model", "id" AS "targetId"
      FROM ${column(sqlTable)}
      WHERE concat_ws(' ', ${Prisma.join(columns.map(column))}) LIKE ${WITH_CODE}`,
  );
  return prisma.$queryRaw<RecordRef[]>`
    ${Prisma.join(own, " UNION ")}
    UNION
    SELECT "projectId", "targetModel", "targetId" FROM "ledger_entries"
    WHERE ${HISTORY_WITH_CODE}
    ORDER BY 1, 2, 3`;
}

const HISTORY_WITH_CODE = Prisma.sql`concat_ws(
  ' ', "beforeData"::text, "afterData"::text, "restoreData"::text
) LIKE ${WITH_CODE}`;

/** Returns whether the record's own texts change. */
async function cleanRecord(
  tx: Tx,
  { projectId, model, targetId }: RecordRef,
  apply: boolean,
): Promise<boolean> {
  const texts = TEXTS[model];
  if (!texts) return false;
  const table = column(texts.sqlTable);
  const [row] = await tx.$queryRaw<Values[]>`
    SELECT ${Prisma.join(texts.columns.map(column))} FROM ${table}
    WHERE "id" = ${targetId}`;
  const changed = row ? changedTexts(row, texts.columns) : {};
  if (Object.keys(changed).length === 0) return false;
  if (!apply) return true;
  const values: Values = { ...changed };
  if (model === "Scene" && typeof changed.content === "string") {
    values.wordCount = countWords(changed.content);
  }
  // Raw SQL leaves updatedAt alone: nobody edited the record.
  const set = Object.entries(values).map(
    ([name, value]) => Prisma.sql`${column(name)} = ${value}`,
  );
  await tx.$executeRaw`
    UPDATE ${table} SET ${Prisma.join(set)} WHERE "id" = ${targetId}`;
  // The index holds the place of each [[link]] in the text.
  if (isSourceModel(model)) await reindexSource(tx, projectId, model, targetId);
  await tx.$executeRaw`
    UPDATE "ledger_entries" SET "xactId" = pg_current_xact_id()::text::bigint
    WHERE "id" = (
      SELECT "id" FROM "ledger_entries"
      WHERE "targetModel" = ${model} AND "targetId" = ${targetId}
      ORDER BY "createdAt" DESC, "sequence" DESC LIMIT 1)`;
  await markHistoryIncomplete(tx, [projectId]);
  return true;
}

/** Returns how many of the record's history entries change. */
async function cleanHistory(
  tx: Tx,
  { projectId, model, targetId }: RecordRef,
  apply: boolean,
): Promise<number> {
  const entries = await tx.$queryRaw<
    Record<"id" | "beforeData" | "afterData" | "restoreData", unknown>[]
  >`
    SELECT "id", "beforeData", "afterData", "restoreData"
    FROM "ledger_entries"
    WHERE "projectId" = ${projectId} AND "targetModel" = ${model}
      AND "targetId" = ${targetId} AND ${HISTORY_WITH_CODE}`;
  const columns = TEXTS[model]?.columns ?? [];
  let count = 0;
  for (const { id, ...stored } of entries) {
    const cleaned: typeof stored = {
      beforeData: cleanRow(stored.beforeData, columns),
      afterData: cleanRow(stored.afterData, columns),
      restoreData: cleanSnapshot(stored.restoreData),
    };
    const changed = Object.entries(cleaned).filter(
      ([name, value]) => value !== stored[name as keyof typeof stored],
    );
    if (changed.length === 0) continue;
    count += 1;
    if (!apply) continue;
    await tx.ledgerEntry.updateMany({
      where: { id: String(id) },
      data: Object.fromEntries(
        changed,
      ) as Prisma.LedgerEntryUpdateManyArgs["data"],
    });
  }
  return count;
}

const isObject = (value: unknown): value is Values =>
  typeof value === "object" && value !== null && !Array.isArray(value);

/** The texts of a row that change, cleaned. */
function changedTexts(row: Values, columns: string[]): Values {
  const changed: Values = {};
  for (const name of columns) {
    const text = row[name];
    if (typeof text !== "string") continue;
    const cleaned = withoutEdgeSpaceCodes(text);
    if (cleaned !== text) changed[name] = cleaned;
  }
  return changed;
}

/** A stored row or view with its texts cleaned; the same one if none change. */
function cleanRow(row: unknown, columns: string[]): unknown {
  if (!isObject(row)) return row;
  const changed = changedTexts(row, columns);
  if (Object.keys(changed).length === 0) return row;
  // Only a scene has a word count, which is that of its content.
  if (typeof changed.content === "string" && "wordCount" in row) {
    changed.wordCount = countWords(changed.content);
  }
  return { ...row, ...changed };
}

/**
 * Restore data with the texts in all its rows cleaned, those of records that
 * a delete took along included; the same one if none change.
 */
function cleanSnapshot(stored: unknown): unknown {
  if (!isObject(stored)) return stored;
  const cleaned = Object.entries(stored).map(([name, value]) => {
    const columns = COLUMNS_OF_TABLE.get(name);
    if (!columns || !Array.isArray(value)) return [name, cleanSnapshot(value)];
    const rows = value.map((row) => cleanRow(row, columns));
    return [name, rows.some((row, i) => row !== value[i]) ? rows : value];
  });
  return cleaned.some(([name, value]) => value !== stored[name as string])
    ? Object.fromEntries(cleaned)
    : stored;
}
