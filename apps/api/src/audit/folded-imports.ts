import type { HistoryImport } from "@loreum/types";
import type { Prisma } from "../../generated/prisma/client";
import type { PrismaService } from "../prisma/prisma.service";
import { undosUnderway } from "./undo-underway";

/*
 * An import writes an entry for each record, and so does its undo. The
 * history lists each of the two as one entry: the oldest one that it still
 * holds stands for them all.
 */

/** What one entry of the list stands for. */
export interface FoldedImport {
  importId: string;
  isUndo: boolean;
  /** When the last of the entries was made. */
  lastMade: Date;
}

/**
 * The entries that stand for an import, by their sequence, among those that
 * `where` finds.
 */
export async function foldedImports(
  prisma: PrismaService,
  where: Prisma.LedgerEntryWhereInput,
): Promise<Map<bigint, FoldedImport>> {
  const groups = await prisma.ledgerEntry.groupBy({
    by: ["importId", "operation"],
    where: { AND: [where, { importId: { not: null } }] },
    _min: { sequence: true },
    _max: { createdAt: true },
  });
  const oldest = new Map<string, FoldedImport & { sequence: bigint }>();
  for (const { importId, operation, _min, _max } of groups) {
    const isUndo = operation === "UNDO";
    const key = `${importId} ${isUndo}`;
    const known = oldest.get(key);
    const sequence = _min.sequence!;
    const lastMade = _max.createdAt!;
    oldest.set(key, {
      importId: importId!,
      isUndo,
      sequence: known && known.sequence < sequence ? known.sequence : sequence,
      lastMade: known && known.lastMade > lastMade ? known.lastMade : lastMade,
    });
  }
  return new Map(
    [...oldest.values()].map(({ sequence, ...folded }) => [sequence, folded]),
  );
}

interface FoldableEntry {
  id: string;
  createdAt: Date;
  lastChangedAt: Date | null;
  undoneByEntryId: string | null;
}

const countedRecords = (count: number) =>
  count === 1 ? "1 record" : `${count.toLocaleString("en")} records`;

/**
 * The entries whose undo takes back what is left of each import, newest
 * first: the entry that opens a part takes back all that is left of the part
 * (see EntriesToUndo). `retained` leaves out the parts that the history no
 * longer shows.
 */
async function entriesLeft(
  prisma: PrismaService,
  projectId: string,
  importIds: readonly string[],
  retained: Prisma.LedgerEntryWhereInput | null,
): Promise<{ id: string; importId: string | null }[]> {
  return prisma.ledgerEntry.findMany({
    where: {
      AND: [
        retained ?? {},
        {
          projectId,
          importId: { in: [...importIds] },
          operationId: { equals: prisma.ledgerEntry.fields.id },
          operation: { not: "UNDO" },
          undoneByEntryId: null,
        },
      ],
    },
    orderBy: [{ createdAt: "desc" }, { sequence: "desc" }],
    select: { id: true, importId: true },
  });
}

/**
 * The entries with what the history shows of an import on those in `standing`,
 * by entry id. Such an entry shows no change or undo of its own. `userId` is
 * the reader, and `retained` finds the entries that the world's plan keeps.
 */
export async function withImports<T extends FoldableEntry>(
  prisma: PrismaService,
  projectId: string,
  entries: readonly T[],
  standing: ReadonlyMap<string, FoldedImport>,
  userId: string,
  retained: Prisma.LedgerEntryWhereInput | null,
) {
  const ids = [
    ...new Set([...standing.values()].map(({ importId }) => importId)),
  ];
  const [counts, kept, left] = ids.length
    ? await Promise.all([
        prisma.$queryRaw<
          {
            importId: string;
            isUndo: boolean;
            records: number;
            undone: HistoryImport["undone"];
          }[]
        >`
          SELECT "importId", "operation" = 'UNDO' AS "isUndo",
                 (count(DISTINCT ("targetModel", "targetId")) FILTER
                   (WHERE "targetModel" IN ('Entity', 'LoreArticle')))::int
                   AS "records",
                 CASE WHEN bool_and("undoneByEntryId" IS NOT NULL) THEN 'all'
                      WHEN bool_or("undoneByEntryId" IS NOT NULL) THEN 'partly'
                      ELSE 'none' END AS "undone"
          FROM "ledger_entries"
          WHERE "projectId" = ${projectId} AND "importId" = ANY(${ids})
          GROUP BY 1, 2`,
        prisma.worldImport.findMany({
          where: { id: { in: ids }, projectId },
          select: { id: true, userId: true, state: true },
        }),
        entriesLeft(prisma, projectId, ids, retained),
      ])
    : [[], [], []];
  const keptById = new Map(kept.map((one) => [one.id, one]));
  // Someone can also undo the parts one after the other, without the import.
  const underway = await undosUnderway(
    prisma,
    left.map(({ id }) => id),
  );
  const undoneOf = new Map(
    counts
      .filter(({ isUndo }) => !isUndo)
      .map(({ importId, undone }) => [importId, undone]),
  );

  return entries.map((entry) => {
    const folded = standing.get(entry.id);
    if (!folded) return { ...entry, import: null };
    const { importId, isUndo, lastMade } = folded;
    const records =
      counts.find(
        (count) => count.importId === importId && count.isUndo === isUndo,
      )?.records ?? 0;
    // Without the entries of the import, its undo is all the history holds.
    const undone = undoneOf.get(importId) ?? "all";
    const ofImport = isUndo
      ? []
      : left.filter((entry) => entry.importId === importId);
    const work = keptById.get(importId);
    const isOwn = work?.userId === userId;
    const canUndo = isOwn && work?.state === "DONE" && ofImport.length > 0;
    const shown: HistoryImport = {
      id: importId,
      isUndo,
      records,
      undone,
      canUndo,
      left: undone === "partly" && !canUndo ? ofImport.map(({ id }) => id) : [],
      hasProgress: isOwn && work?.state === "UNDOING",
    };
    return {
      ...entry,
      import: shown,
      record: { kind: "import", name: null },
      summary: isUndo
        ? `Undid an import of ${countedRecords(records)}`
        : `Imported ${countedRecords(records)}`,
      changes: [],
      beforeData: null,
      afterData: null,
      restorableTexts: [],
      // The entry's own undo would take back only its part of the import.
      reversible: false,
      undoes: null,
      undoneByEntryId: undone === "all" ? entry.undoneByEntryId : null,
      undoing:
        !isUndo &&
        (work?.state === "UNDOING" ||
          ofImport.some(({ id }) => underway.has(id))),
      lastChangedAt: lastMade > entry.createdAt ? lastMade : null,
    };
  });
}
