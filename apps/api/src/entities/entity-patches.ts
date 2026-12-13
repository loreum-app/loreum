import { BadRequestException } from "@nestjs/common";
import type {
  EntityNameBoundInput,
  EntityNameInput,
  EntityNamesPatch,
  EntityStatusesPatch,
  EntityStatusInput,
} from "@loreum/types";

/*
 * Turns a patch (add, update, remove) into the full list that `names` or
 * `statuses` would carry, so a patched write goes through the same checks and
 * the same row matching as a replacement. The ids a patch names must belong
 * to the entity: a patch built from a stale read fails instead of changing
 * something else.
 */

interface StoredNameRow {
  id: string;
  name: string;
  secret: boolean;
  position: number;
  startEventId: string | null;
  startDate: string | null;
  startDateValue: number | null;
  endEventId: string | null;
  endDate: string | null;
  endDateValue: number | null;
}

interface StoredStatusRow {
  id: string;
  status: string;
  secret: boolean;
  position: number;
  eventId: string | null;
}

function invalid(message: string): never {
  throw new BadRequestException(message);
}

/** The ids a patch removes or updates, checked against the stored ids. */
function patchedIds(
  noun: string,
  stored: ReadonlySet<string>,
  patch: { update?: { id: string }[]; remove?: string[] },
): { removed: Set<string>; updated: Set<string> } {
  const removed = new Set<string>();
  for (const id of patch.remove ?? []) {
    if (!stored.has(id)) invalid(`This entity has no ${noun} with id ${id}.`);
    removed.add(id);
  }
  const updated = new Set<string>();
  for (const { id } of patch.update ?? []) {
    if (!stored.has(id)) invalid(`This entity has no ${noun} with id ${id}.`);
    if (removed.has(id)) {
      invalid(`The ${noun} ${id} is removed and updated in one patch.`);
    }
    if (updated.has(id)) invalid(`The ${noun} ${id} is updated twice.`);
    updated.add(id);
  }
  return { removed, updated };
}

function assertNoIds(noun: string, added: readonly { id?: string }[]) {
  if (added.some((entry) => entry.id !== undefined)) {
    invalid(`A new ${noun} takes no id. Update an existing one with update.`);
  }
}

function storedBound(
  eventId: string | null,
  date: string | null,
  dateValue: number | null,
): EntityNameBoundInput | null {
  if (eventId) return { eventId };
  if (date === null && dateValue === null) return null;
  return { date, dateValue };
}

/** The full names list after the patch: kept names in order, then new ones. */
export function namesFromPatch(
  rows: readonly StoredNameRow[],
  patch: EntityNamesPatch,
): EntityNameInput[] {
  const add = patch.add ?? [];
  assertNoIds("name", add);
  const { removed } = patchedIds(
    "name",
    new Set(rows.map((row) => row.id)),
    patch,
  );
  const changes = new Map((patch.update ?? []).map((u) => [u.id, u]));
  const kept = [...rows]
    .sort((a, b) => a.position - b.position)
    .filter((row) => !removed.has(row.id))
    .map((row): EntityNameInput => {
      const change = changes.get(row.id);
      return {
        id: row.id,
        name: change?.name ?? row.name,
        secret: change?.secret ?? row.secret,
        start:
          change?.start !== undefined
            ? change.start
            : storedBound(row.startEventId, row.startDate, row.startDateValue),
        end:
          change?.end !== undefined
            ? change.end
            : storedBound(row.endEventId, row.endDate, row.endDateValue),
      };
    });
  return [...kept, ...add];
}

/** The full status list after the patch: kept changes in order, then new ones. */
export function statusesFromPatch(
  rows: readonly StoredStatusRow[],
  patch: EntityStatusesPatch,
): EntityStatusInput[] {
  const add = patch.add ?? [];
  assertNoIds("status change", add);
  const { removed } = patchedIds(
    "status change",
    new Set(rows.map((row) => row.id)),
    patch,
  );
  const changes = new Map((patch.update ?? []).map((u) => [u.id, u]));
  const kept = [...rows]
    .sort((a, b) => a.position - b.position)
    .filter((row) => !removed.has(row.id))
    .map((row): EntityStatusInput => {
      const change = changes.get(row.id);
      return {
        id: row.id,
        status: change?.status ?? row.status,
        secret: change?.secret ?? row.secret,
        // A change whose event was deleted has none; sending the id alone
        // keeps it where it is.
        eventId: change?.eventId ?? row.eventId,
      };
    });
  return [...kept, ...add];
}
