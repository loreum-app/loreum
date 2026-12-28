import type { Prisma } from "../../generated/prisma/client";
import { inRewriteBatches } from "../prisma/batches";
import { referenceKey } from "@loreum/references";
import { isRenameableModel } from "../references/reference-index";
import {
  expandStored,
  type RecordSnapshot,
  type StoredRestore,
  type Tx,
} from "./record-snapshot";

export type EntryRow = Awaited<
  ReturnType<Tx["ledgerEntry"]["findFirstOrThrow"]>
>;

export interface PlaceInHistory {
  createdAt: Date;
  sequence: bigint;
}

export type PlacedEntry = EntryRow & PlaceInHistory;

/** A history entry with what its reversal writes back. */
export type EntryToUndo = PlacedEntry & { restore: RecordSnapshot | null };

/** What an undo checks of an entry before it reads the stored data. */
const memberSelect = {
  id: true,
  projectId: true,
  targetModel: true,
  targetId: true,
  operation: true,
  operationId: true,
  batch: true,
  reversible: true,
  undoneByEntryId: true,
  createdAt: true,
  sequence: true,
  restoreId: true,
} satisfies Prisma.LedgerEntrySelect;

export type UndoMember = Prisma.LedgerEntryGetPayload<{
  select: typeof memberSelect;
}>;

/**
 * The entries that undoing one reverses: its own, and those of the operation
 * it opens. Their stored data is read in parts, so an operation that changed
 * thousands of long texts fits in memory.
 */
export class EntriesToUndo {
  private lastPart: { key: string; entries: Promise<EntryToUndo[]> } | null =
    null;

  private constructor(
    private readonly tx: Tx,
    /** The entry the undo is asked for. */
    readonly opener: UndoMember,
    /**
     * The others. Newest first: a batch may create a record and then change
     * it, or create a chapter in a work it created.
     */
    readonly group: readonly UndoMember[],
  ) {}

  /** Null when the world has no such entry. */
  static async find(
    tx: Tx,
    projectId: string,
    entryId: string,
  ): Promise<EntriesToUndo | null> {
    const opener = await tx.ledgerEntry.findFirst({
      where: { id: entryId, projectId },
      select: memberSelect,
    });
    if (!opener) return null;
    const group =
      opener.operationId === opener.id
        ? await tx.ledgerEntry.findMany({
            where: {
              projectId,
              operationId: opener.id,
              id: { not: opener.id },
              operation: { not: "UNDO" },
              undoneByEntryId: null,
            },
            select: memberSelect,
            orderBy: { sequence: "desc" },
          })
        : [];
    return new EntriesToUndo(tx, opener, group);
  }

  /** Every entry, in the order in which the undo reverses them. */
  get all(): readonly UndoMember[] {
    return [...this.group, this.opener];
  }

  /** The stored data of all entries, in the order of `all`. */
  async *parts(): AsyncGenerator<EntryToUndo[]> {
    for (const members of inRewriteBatches(this.all)) {
      yield await this.read(members);
    }
  }

  /** Like parts, with all entries about one record in the same part. */
  async *partsByRecord(): AsyncGenerator<EntryToUndo[]> {
    const byRecord = new Map<string, UndoMember[]>();
    for (const member of this.all) {
      const key = `${member.targetModel}:${member.targetId}`;
      const ofRecord = byRecord.get(key);
      if (ofRecord) ofRecord.push(member);
      else byRecord.set(key, [member]);
    }
    for (const records of inRewriteBatches([...byRecord.values()])) {
      yield await this.read(records.flat());
    }
  }

  /** Newest first. */
  read(members: readonly UndoMember[]): Promise<EntryToUndo[]> {
    // A small operation is one part, read once for all that needs it.
    const key = members
      .map(({ id }) => id)
      .sort()
      .join();
    if (this.lastPart?.key !== key) {
      this.lastPart = {
        key,
        entries: readEntries(
          this.tx,
          members.map(({ id }) => id),
        ),
      };
    }
    return this.lastPart.entries;
  }
}

/** Reads entries with their stored data, newest first. */
export async function readEntries(
  tx: Tx,
  ids: string[],
): Promise<EntryToUndo[]> {
  const entries = await tx.ledgerEntry.findMany({
    where: { id: { in: ids } },
    omit: { sequence: false },
    orderBy: { sequence: "desc" },
  });
  return entries.map((entry) => ({ ...entry, restore: restoreOf(entry) }));
}

/** An entry's restore data, with the fields stored only in its view put back. */
export function restoreOf(
  entry: Pick<EntryRow, "beforeData" | "restoreData">,
): RecordSnapshot | null {
  const stored = entry.restoreData as unknown as StoredRestore | null;
  return (
    stored &&
    expandStored(stored, entry.beforeData as Record<string, unknown> | null)
  );
}

/** An entry that changed the name by which links find its record. */
export interface RenameEntry {
  id: string;
  model: string;
  /** Names as links compare them; null when a view holds none. */
  from: string | null;
  to: string | null;
}

export function renamesIn(
  entries: readonly Pick<
    EntryRow,
    "id" | "operation" | "targetModel" | "beforeData" | "afterData"
  >[],
): RenameEntry[] {
  return entries.flatMap(
    ({ id, operation, targetModel, beforeData, afterData }) => {
      if (operation !== "UPDATE" || !isRenameableModel(targetModel)) return [];
      const from = nameKey(beforeData);
      const to = nameKey(afterData);
      return from === to ? [] : [{ id, model: targetModel, from, to }];
    },
  );
}

/** The name in a record's view, as links compare names. */
export function nameKey(view: unknown): string | null {
  const { name, title } = (view ?? {}) as Record<string, unknown>;
  const shown = name ?? title;
  return typeof shown === "string" ? referenceKey(shown) : null;
}
