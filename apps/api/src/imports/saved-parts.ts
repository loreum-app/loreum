import { Injectable } from "@nestjs/common";
import type { ImportPart, ImportResult, ImportWarning } from "@loreum/types";
import type { WorldImport } from "../../generated/prisma/client";
import { COUNTED } from "../audit/audit-ledger.service";
import { EntitlementsService } from "../billing/entitlements.service";
import { PrismaService } from "../prisma/prisma.service";
import type { SavedRecord } from "./plan/decide";
import type { WorldSnapshot } from "./plan/world-snapshot";

/** An import's result as its row stores it. */
export interface StoredResult {
  parts: StoredPart[];
  warnings: ImportWarning[];
  moreWarnings: number;
}

export interface StoredPart {
  historyEntryId: string;
  created: number;
  updated: number;
  pictures: number;
}

export const NO_RESULT: StoredResult = {
  parts: [],
  warnings: [],
  moreWarnings: 0,
};

/** Records of one part that were undone on their own, without the part. */
interface UndoneAlone {
  ids: Set<string>;
  created: number;
  updated: number;
}

/** What is left in the world of the parts that an import saved. */
@Injectable()
export class SavedParts {
  constructor(
    private prisma: PrismaService,
    private entitlements: EntitlementsService,
  ) {}

  /**
   * The records that are saved and still there. One that was undone, deleted
   * since, or taken back by a restore of the world is saved again like any
   * other.
   */
  async records(
    row: Pick<WorldImport, "projectId" | "saved" | "result">,
    world: WorldSnapshot,
  ): Promise<Record<string, SavedRecord>> {
    const saved = Object.entries(
      row.saved as unknown as Record<string, SavedRecord>,
    );
    if (!saved.length) return {};
    const result = row.result as StoredResult | null;
    const undone = new Set(
      (await this.entriesOf(row.projectId, result))
        .filter(({ isUndone }) => isUndone)
        .map(({ id }) => id),
    );
    const undoneAlone = await this.undoneAlone(row.projectId, result);
    const inWorld = new Set(world.records.map(({ id }) => id));
    return Object.fromEntries(
      saved.filter(
        ([, { id, entry }]) =>
          inWorld.has(id) &&
          !undone.has(entry) &&
          !undoneAlone.get(entry)?.ids.has(id),
      ),
    );
  }

  /**
   * The result as the author sees it, with what can still be undone.
   * `findsBeyond` false saves the search for the parts that are out of reach.
   */
  async result(
    row: WorldImport,
    { findsBeyond = true } = {},
  ): Promise<ImportResult | null> {
    const stored = row.result as StoredResult | null;
    if (!stored) return null;
    const entries = new Map(
      (await this.entriesOf(row.projectId, stored)).map((entry) => [
        entry.id,
        entry,
      ]),
    );
    const undoneAlone = await this.undoneAlone(row.projectId, stored);
    const parts = stored.parts.map((part) => {
      const entry = entries.get(part.historyEntryId);
      const undo: ImportPart["undo"] = !entry
        ? "expired"
        : entry.isUndone
          ? "done"
          : "possible";
      const alone = undoneAlone.get(part.historyEntryId);
      return {
        ...part,
        created: part.created - (alone?.created ?? 0),
        updated: part.updated - (alone?.updated ?? 0),
        undo,
      };
    });
    if (findsBeyond) await this.findOutOfReach(row.projectId, parts);
    const total = (count: "created" | "updated" | "pictures") =>
      parts
        .filter(({ undo }) => undo !== "done")
        .reduce((sum, part) => sum + part[count], 0);
    return {
      created: total("created"),
      updated: total("updated"),
      pictures: total("pictures"),
      parts: parts.map(({ historyEntryId, created, updated, undo }) => ({
        historyEntryId,
        records: created + updated,
        undo,
      })),
      warnings: stored.warnings,
      moreWarnings: stored.moreWarnings,
    };
  }

  /**
   * The parts that an undo of the import takes back, newest first, because a
   * part can link to records of the ones before it.
   */
  async toUndo(row: WorldImport): Promise<ImportPart[]> {
    const result = await this.result(row);
    return (result?.parts ?? [])
      .filter(({ undo }) => undo === "possible")
      .reverse();
  }

  async isUndone(projectId: string, historyEntryId: string): Promise<boolean> {
    const entry = await this.prisma.ledgerEntry.findUnique({
      where: { id: historyEntryId, projectId },
      select: { undoneByEntryId: true },
    });
    return entry !== null && entry.undoneByEntryId !== null;
  }

  /**
   * Marks the parts that leave the history while the newer ones are undone.
   * An undo adds as many entries as it takes back. A restore of the world
   * counts as one (see COUNTED).
   */
  private async findOutOfReach(
    projectId: string | null,
    parts: { historyEntryId: string; undo: ImportPart["undo"] }[],
  ): Promise<void> {
    const possible = parts.filter(({ undo }) => undo === "possible").reverse();
    if (projectId === null || !possible.length) return;
    const { ownerId } = await this.prisma.project.findUniqueOrThrow({
      where: { id: projectId },
      select: { ownerId: true },
    });
    const { maxHistoryEntries } = await this.entitlements.limits(ownerId);
    // Close to the limit only: most worlds are far from it.
    const all = await this.prisma.ledgerEntry.count({
      where: { projectId, ...COUNTED },
    });
    if (all * 2 <= maxHistoryEntries) return;
    let added = 0;
    for (const part of possible) {
      const [counts] = await this.prisma.$queryRaw<
        { own: bigint; newer: bigint }[]
      >`
        SELECT count(*) FILTER (WHERE e."operationId" = o."id") AS "own",
               count(*) AS "newer"
        FROM "ledger_entries" o
        JOIN "ledger_entries" e
          ON e."projectId" = o."projectId"
         AND (e."createdAt", e."sequence") >= (o."createdAt", o."sequence")
         AND (e."restoreId" IS NULL OR e."batch")
        WHERE o."id" = ${part.historyEntryId}
          AND o."projectId" = ${projectId}`;
      if (Number(counts!.newer) + added > maxHistoryEntries) {
        part.undo = "beyond";
      }
      added += Number(counts!.own);
    }
  }

  /**
   * The records whose own entry was undone in the history, by part. The first
   * entry that a part has for a record is the one that saved it; later ones
   * add pictures to its gallery.
   */
  private async undoneAlone(
    projectId: string | null,
    result: StoredResult | null,
  ): Promise<Map<string, UndoneAlone>> {
    const parts = new Map<string, UndoneAlone>();
    if (projectId === null || !result?.parts.length) return parts;
    const undone = await this.prisma.$queryRaw<
      { part: string; targetId: string; operation: string }[]
    >`
      SELECT "part", "targetId", "operation"
      FROM (
        SELECT DISTINCT ON ("operationId", "targetModel", "targetId")
               "operationId" AS "part", "targetId",
               "operation"::text AS "operation", "undoneByEntryId"
        FROM "ledger_entries"
        WHERE "projectId" = ${projectId}
          AND "operationId" = ANY(${result.parts.map((part) => part.historyEntryId)})
          AND "targetModel" IN ('Entity', 'LoreArticle')
          AND "operation" <> 'UNDO'
        ORDER BY "operationId", "targetModel", "targetId", "sequence"
      ) AS "saves"
      WHERE "undoneByEntryId" IS NOT NULL`;
    for (const { part, targetId, operation } of undone) {
      const known = parts.get(part) ?? {
        ids: new Set(),
        created: 0,
        updated: 0,
      };
      known.ids.add(targetId);
      known[operation === "CREATE" ? "created" : "updated"] += 1;
      parts.set(part, known);
    }
    return parts;
  }

  /** The entries of the parts, and whether an undo or a restore took them back. */
  private async entriesOf(
    projectId: string | null,
    result: StoredResult | null,
  ): Promise<{ id: string; isUndone: boolean }[]> {
    if (projectId === null || !result?.parts.length) return [];
    const entries = await this.prisma.ledgerEntry.findMany({
      where: {
        projectId,
        id: { in: result.parts.map((part) => part.historyEntryId) },
      },
      select: { id: true, sequence: true, undoneByEntryId: true },
    });
    const isInWorld = await this.changesInWorld(projectId);
    return entries.map(({ id, sequence, undoneByEntryId }) => ({
      id,
      isUndone: undoneByEntryId !== null || !isInWorld(sequence),
    }));
  }

  /**
   * Says of a history entry, by its sequence, whether the world is one in which
   * it happened. A restore goes back to a moment, and with it to the restores
   * before that moment, so a later one can take an earlier one back.
   */
  private async changesInWorld(
    projectId: string,
  ): Promise<(sequence: bigint) => boolean> {
    const restores = await this.prisma.$queryRaw<
      { from: bigint; to: bigint }[]
    >`
      SELECT r."afterSequence" AS "from", max(e."sequence") AS "to"
      FROM "world_restores" r
      JOIN "ledger_entries" e
        ON e."projectId" = r."projectId" AND e."restoreId" = r."id"
      WHERE r."projectId" = ${projectId} AND r."status" = 'DONE'
      GROUP BY r."id"
      ORDER BY "to" DESC`;
    const skipped: { from: bigint; to: bigint }[] = [];
    for (const restore of restores) {
      const last = skipped.at(-1);
      if (!last || restore.to <= last.from) skipped.push(restore);
    }
    return (sequence) =>
      !skipped.some(({ from, to }) => sequence > from && sequence <= to);
  }
}
