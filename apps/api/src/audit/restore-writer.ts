import { randomUUID } from "node:crypto";
import { Prisma } from "../../generated/prisma/client";
import { inBatches, inRewriteBatches } from "../prisma/batches";
import { nameFields } from "../projects/export/field-export-names";
import { isSourceModel, reindexSources } from "../references/reference-index";
import { removedBefore, reportUnshared } from "../sections/removed-sections";
import { isSectionModel } from "../sections/section-text";
import { refreshWords } from "../story-facts/fact-uses";
import type { WrittenEntry } from "../world-access/reveals";
import type { AuditContext } from "./audit.types";
import { entryData } from "./entry-data";
import { alsoReplaced, type StoredRows } from "./history-rows";
import {
  captureRecords,
  keyWhere,
  type Table,
  type TableRows,
  type Tx,
} from "./record-snapshot";
import { RecordRows, type RestorePlan, snapshotsOf } from "./restore-plan";
import {
  changedColumns,
  grouped,
  type OwnerRef,
  type Row,
  type RowChange,
  type WorldChanges,
  writeWorldChanges,
} from "./world-rows";

/*
 * Writes a planned restore, and its history: one entry for each record it
 * changes, all in one operation that an entry about the world opens. The
 * caller holds the world's lock.
 */

export interface RestoreToWrite {
  projectId: string;
  restoreId: string;
  actor: AuditContext;
  plan: RestorePlan;
}

export async function writeRestore(
  tx: Tx,
  { projectId, restoreId, actor, plan }: RestoreToWrite,
): Promise<{ entryId: string; written: WrittenEntry[] }> {
  const { changes } = plan;
  const records = await RecordRows.of(tx, projectId, changes);
  const types = [
    ...idsOf(changes, "itemType", "any"),
    ...idsOf(changes, "entityFieldSchema", "any", "entityType"),
  ];
  // A field's name in the game data export stays once it is given.
  for (const type of types) await nameFields(tx, projectId, type);

  await writeWorldChanges(tx, projectId, changes);

  for (const type of types) await nameFields(tx, projectId, type);
  await refreshFactWords(tx, changes);
  for (const [model, refs] of grouped(records.refs, (ref) => ref.model)) {
    if (!isSourceModel(model)) continue;
    for (const some of inRewriteBatches(refs)) {
      await reindexSources(
        tx,
        projectId,
        model,
        some.map(({ targetId }) => targetId),
      );
    }
  }
  await settleOpenTexts(tx, projectId, records, changes);
  return writeEntries(tx, { projectId, restoreId, actor, plan }, records);
}

function idsOf(
  changes: WorldChanges,
  table: Table,
  which: "any" | "back" | "away" | "there",
  key = "id",
): string[] {
  const isWanted = ({ before, after }: RowChange) =>
    which === "any" ||
    (which === "back" && !before) ||
    (which === "away" && !after) ||
    (which === "there" && after !== null);
  return [...(changes.get(table)?.values() ?? [])]
    .filter(isWanted)
    .map(({ before, after }) => String((after ?? before)![key]));
}

/** Writes the words of conditions and outcomes again that may have changed. */
async function refreshFactWords(tx: Tx, changes: WorldChanges): Promise<void> {
  const uses = [...(changes.get("storyFactUse")?.values() ?? [])].flatMap(
    ({ before, after }) => [before, after].filter((use) => use !== null),
  );
  const factIds = idsOf(changes, "storyFact", "there");
  for (const ids of inBatches(factIds)) {
    const named = { factUses: { some: { factId: { in: ids } } } };
    await refreshWords(tx, { nodeId: named, pathId: named, lineId: named });
  }
  for (const [table, column] of [
    ["questNode", "nodeId"],
    ["questPath", "pathId"],
    ["conversationLine", "lineId"],
  ] as const) {
    const ids = new Set([
      ...idsOf(changes, table, "there"),
      ...uses.flatMap((use) => (use[column] ? [String(use[column])] : [])),
    ]);
    for (const some of inBatches([...ids])) {
      await refreshWords(tx, { [column]: { id: { in: some } } });
    }
  }
}

/**
 * Leaves what authors have open, or had, unable to undo the restore in parts:
 * a secret section that somebody brings back from an open text comes back
 * without its readers, and words of a deleted record's text that were never
 * saved don't return with it.
 */
async function settleOpenTexts(
  tx: Tx,
  projectId: string,
  records: RecordRows,
  changes: WorldChanges,
): Promise<void> {
  const withSections = records.refs.filter(({ model }) =>
    isSectionModel(model),
  );
  const back = new Set(idsOf(changes, "textSection", "back"));
  const hadReaders = new Set(
    [...(changes.get("knowledgeGrant")?.values() ?? [])].flatMap(
      ({ before }) => (before?.sectionId ? [String(before.sectionId)] : []),
    ),
  );
  for (const refs of inRewriteBatches(withSections)) {
    for (const { model, targetId } of refs) {
      if (!isSectionModel(model)) continue;
      const record = { projectId, model, recordId: targetId };
      const sections = records
        .changesOf({ model, targetId })
        .flatMap(({ table, change }) =>
          table === "textSection" ? [change] : [],
        );
      const returning = sections.flatMap(({ after }) =>
        after && back.has(String(after.id))
          ? [{ id: String(after.id), field: String(after.field) }]
          : [],
      );
      const known = returning.length
        ? await removedBefore(
            tx,
            record,
            returning.map(({ id }) => id),
          )
        : [];
      if (known.length) {
        await reportUnshared(
          tx,
          record,
          returning.filter(({ id }) => known.includes(id)),
        );
      }
    }
    const recordIds = refs.map(({ targetId }) => targetId);
    await tx.removedSection.deleteMany({
      where: { projectId, recordId: { in: recordIds } },
    });
    await tx.removedSection.createMany({
      data: refs.flatMap(({ model, targetId }) =>
        records.changesOf({ model, targetId }).flatMap(({ table, change }) =>
          table === "textSection" &&
          change.before &&
          !change.after &&
          hadReaders.has(String(change.before.id))
            ? [
                {
                  id: String(change.before.id),
                  projectId,
                  model,
                  recordId: targetId,
                  body: "",
                  grants: [],
                },
              ]
            : [],
        ),
      ),
      skipDuplicates: true,
    });
  }

  const returned = records.refs.flatMap(({ model, targetId }) =>
    isBack(records, { model, targetId }) ? [targetId] : [],
  );
  for (const ids of inBatches(returned)) {
    await tx.textDocument.updateMany({
      where: { projectId, targetId: { in: ids }, unsavedState: { not: null } },
      data: {
        unsavedState: null,
        unsavedByIds: [],
        unsavedReason: null,
        unsavedMessage: null,
        version: { increment: 1 },
      },
    });
  }
}

function isBack(records: RecordRows, ref: OwnerRef): boolean {
  return records.headingOf(ref) === "back";
}

async function writeEntries(
  tx: Tx,
  { projectId, restoreId, actor, plan }: RestoreToWrite,
  records: RecordRows,
): Promise<{ entryId: string; written: WrittenEntry[] }> {
  const entryId = randomUUID();
  const world: OwnerRef = { model: "Project", targetId: projectId };
  const others = records.refs.filter(({ model }) => model !== "Project");
  const written: WrittenEntry[] = [];
  for (const refs of inRewriteBatches([world, ...others])) {
    const after = await captureRecords(
      tx,
      refs.map((ref) => ({ ...ref, projectId })),
    );
    // What the rows held before the restore replaced them.
    const before = await snapshotsOf(
      tx,
      projectId,
      refs.map((ref, index) => ({
        ref,
        rows: records.snapshotRows(ref, after[index]?.rows ?? {}, "before"),
      })),
      plan.changes,
      "before",
    );
    const data: Prisma.LedgerEntryCreateManyInput[] = refs.map((ref, index) => {
      const was = records.isThere(ref, before[index]!.rows)
        ? before[index]!
        : null;
      const is = after[index] ?? null;
      const opens = ref === world;
      const entry = entryData(
        {
          projectId,
          operation: !was ? "CREATE" : is ? "UPDATE" : "DELETE",
          operationId: entryId,
          model: ref.model,
          targetId: ref.targetId,
          before: was,
          after: is,
          ...(opens && {
            unshared: new Set(plan.unshared.map(({ key }) => key)),
          }),
        },
        actor,
      );
      return {
        ...entry,
        ...(opens
          ? placedRows(entry, records.placedAgain)
          : addressRows(entry, records.addressesOf(ref))),
        ...(opens && { id: entryId, batch: true }),
        restoreId,
        // Undoing one record of a restore could break its links to others.
        reversible: false,
      };
    });
    await tx.ledgerEntry.createMany({ data });
    written.push(
      ...data.map(({ operation, targetModel, targetId }) => ({
        projectId,
        operation,
        targetModel,
        targetId,
      })),
    );
  }
  return { entryId, written };
}

/** The world's entry with the rows whose dates its calendar placed again. */
function placedRows(
  { rowsVersion, replacedRows }: StoredRows,
  placed: RecordRows["placedAgain"],
): StoredRows {
  const rows: TableRows = {};
  for (const { table, change } of placed) {
    const before = change.before!;
    const was = changedColumns(before, change.after!).map((column) => [
      column,
      before[column],
    ]);
    (rows[table] ??= []).push({
      ...keyWhere(table, before),
      ...Object.fromEntries(was),
    });
  }
  return alsoReplaced({ rowsVersion, replacedRows }, rows);
}

/** The entry's rows with the former addresses, which no snapshot holds. */
function addressRows(
  stored: StoredRows,
  changes: readonly RowChange[],
): StoredRows {
  const table = "entityFormerSlug";
  const replaced = changes.flatMap(({ before }) => (before ? [before] : []));
  const added = changes.flatMap(({ before, after }): Row[] =>
    before ? [] : [keyWhere(table, after!)],
  );
  return alsoReplaced(
    { rowsVersion: stored.rowsVersion, replacedRows: stored.replacedRows },
    { [table]: replaced },
    { [table]: added },
  );
}
