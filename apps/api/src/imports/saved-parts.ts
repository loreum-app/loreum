import { Injectable } from "@nestjs/common";
import type { ImportPart, ImportResult, ImportWarning } from "@loreum/types";
import type { WorldImport } from "../../generated/prisma/client";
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

/** What is left in the world of the parts that an import saved. */
@Injectable()
export class SavedParts {
  constructor(
    private prisma: PrismaService,
    private entitlements: EntitlementsService,
  ) {}

  /**
   * The records that are saved and still there. One that was undone, or
   * deleted since, is saved again like any other.
   */
  async records(
    row: Pick<WorldImport, "saved" | "result">,
    world: WorldSnapshot,
  ): Promise<Record<string, SavedRecord>> {
    const saved = Object.entries(
      row.saved as unknown as Record<string, SavedRecord>,
    );
    if (!saved.length) return {};
    const undone = new Set(
      (await this.entriesOf(row.result as StoredResult | null))
        .filter(({ undoneByEntryId }) => undoneByEntryId !== null)
        .map(({ id }) => id),
    );
    const inWorld = new Set(world.records.map(({ id }) => id));
    return Object.fromEntries(
      saved.filter(
        ([, { id, entry }]) => inWorld.has(id) && !undone.has(entry),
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
      (await this.entriesOf(stored)).map((entry) => [entry.id, entry]),
    );
    const parts = stored.parts.map((part) => {
      const entry = entries.get(part.historyEntryId);
      const undo: ImportPart["undo"] = !entry
        ? "expired"
        : entry.undoneByEntryId
          ? "done"
          : "possible";
      return { ...part, undo };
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
   * Marks the parts that leave the history while the newer ones are undone.
   * An undo adds as many entries as it takes back.
   */
  private async findOutOfReach(
    projectId: string | null,
    parts: { historyEntryId: string; undo: ImportPart["undo"] }[],
  ): Promise<void> {
    const possible = parts.filter(({ undo }) => undo === "possible").reverse();
    if (projectId === null || possible.length < 2) return;
    const { ownerId } = await this.prisma.project.findUniqueOrThrow({
      where: { id: projectId },
      select: { ownerId: true },
    });
    const { maxHistoryEntries } = await this.entitlements.limits(ownerId);
    // Close to the limit only: most worlds are far from it.
    const all = await this.prisma.ledgerEntry.count({ where: { projectId } });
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
        WHERE o."id" = ${part.historyEntryId}`;
      if (Number(counts!.newer) + added > maxHistoryEntries) {
        part.undo = "beyond";
      }
      added += Number(counts!.own);
    }
  }

  private async entriesOf(result: StoredResult | null) {
    if (!result?.parts.length) return [];
    return this.prisma.ledgerEntry.findMany({
      where: { id: { in: result.parts.map((part) => part.historyEntryId) } },
      select: { id: true, undoneByEntryId: true },
    });
  }
}
