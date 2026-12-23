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

function untouchedIds(
  rows: readonly { id: string }[],
  removed: ReadonlySet<string>,
  changes: ReadonlyMap<string, object>,
): Set<string> {
  // A change to who knows an entry leaves the entry itself as it is.
  const changed = (id: string) =>
    Object.entries(changes.get(id) ?? {}).some(
      ([key, value]) =>
        key !== "id" && key !== "knowledge" && value !== undefined,
    );
  return new Set(
    rows.map((row) => row.id).filter((id) => !removed.has(id) && !changed(id)),
  );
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

/**
 * A patched list: the full list a replacement would carry, and the ids of
 * stored entries the patch leaves as they are. Those keep their stored
 * period or event unchecked, so an entry that later checks would refuse
 * (a period out of order, a bound written for another calendar) doesn't
 * block changes to the others.
 */
export interface PatchedList<T> {
  inputs: T[];
  untouched: Set<string>;
}

/** The full names list after the patch: kept names in order, then new ones. */
export function namesFromPatch(
  rows: readonly StoredNameRow[],
  patch: EntityNamesPatch,
): PatchedList<EntityNameInput> {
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
        knowledge: change?.knowledge,
      };
    });
  return {
    inputs: [...kept, ...add],
    untouched: untouchedIds(rows, removed, changes),
  };
}

/** The full status list after the patch: kept changes in order, then new ones. */
export function statusesFromPatch(
  rows: readonly StoredStatusRow[],
  patch: EntityStatusesPatch,
): PatchedList<EntityStatusInput> {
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
        knowledge: change?.knowledge,
      };
    });
  return {
    inputs: [...kept, ...add],
    untouched: untouchedIds(rows, removed, changes),
  };
}
