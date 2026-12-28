import { BadRequestException, ConflictException } from "@nestjs/common";
import { CLIENT_ID_PATTERN } from "@loreum/types";

/** The rows to write to turn the stored rows into the wanted ones. */
export interface RowChanges<T> {
  created: T[];
  updated: T[];
  deletedIds: string[];
}

/** Compares rows by id and content. Rows hold only strings, numbers, and lists of these or of objects made with their keys in one order. */
export function rowChanges<T extends { id: string }>(
  stored: readonly T[],
  wanted: readonly T[],
): RowChanges<T> {
  const before = new Map(stored.map((row) => [row.id, row]));
  const kept = new Set(wanted.map((row) => row.id));
  const isChanged = (row: T, old: T) =>
    (Object.keys(row) as (keyof T)[]).some(
      (key) => JSON.stringify(row[key]) !== JSON.stringify(old[key]),
    );
  return {
    created: wanted.filter((row) => !before.has(row.id)),
    updated: wanted.filter((row) => {
      const old = before.get(row.id);
      return old !== undefined && isChanged(row, old);
    }),
    deletedIds: stored.filter((row) => !kept.has(row.id)).map((row) => row.id),
  };
}

/** Whether writing these values to a stored row would change it. */
export function changesRow<T extends object>(
  stored: T,
  wanted: Partial<T>,
): boolean {
  return (Object.keys(wanted) as (keyof T)[]).some(
    (key) => wanted[key] !== stored[key],
  );
}

export function hasChanges(changes: RowChanges<unknown>): boolean {
  return (
    changes.created.length + changes.updated.length > 0 ||
    changes.deletedIds.length > 0
  );
}

/**
 * Refuses a change that names a row twice, or both changes and deletes it:
 * which of the two the client meant can't be known.
 */
export function assertDistinctIds(
  what: string,
  changed: readonly { id: string }[],
  deletedIds: readonly string[],
): void {
  const seen = new Set<string>();
  for (const { id } of changed) {
    if (seen.has(id)) {
      throw new BadRequestException(`The ${what} "${id}" is listed twice.`);
    }
    seen.add(id);
  }
  const both = deletedIds.find((id) => seen.has(id));
  if (both !== undefined) {
    throw new BadRequestException(
      `The ${what} "${both}" is both changed and deleted.`,
    );
  }
}

/** Refuses an id for a new row that isn't of the documented form. */
export function assertClientId(what: string, id: string): void {
  if (!CLIENT_ID_PATTERN.test(id)) {
    throw new BadRequestException(
      `"${id}" can't be the id of a new ${what}: use 20 to 32 lower-case letters and digits.`,
    );
  }
}

/** Refuses new ids that a row of another quest or conversation has. */
export function assertIdsUnused(
  what: string,
  taken: readonly { id: string }[],
): void {
  if (taken.length) {
    throw new ConflictException(
      `The id "${taken[0]!.id}" is already used by a ${what} in another record. Use a new id.`,
    );
  }
}
