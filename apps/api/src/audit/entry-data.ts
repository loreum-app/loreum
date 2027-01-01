import { Prisma } from "../../generated/prisma/client";
import { omit } from "../common/utils/omit";
import type { RewrittenDate } from "../timeline/calendar-dates";
import { actorImportId, actorUserId, type AuditContext } from "./audit.types";
import type { LedgerRecordInput } from "./audit-ledger.service";
import { alsoReplaced, rowsOfChange } from "./history-rows";
import {
  changedRowsOnly,
  compactForStorage,
  isOutlineModel,
  isReversible,
  type RecordSnapshot,
  type StoredRestore,
  updateViews,
  withUnshared,
} from "./record-snapshot";

/* What a history entry stores about a change. */

/**
 * What an undo needs: nothing for a CREATE (it deletes the current record),
 * the record's own rows for an UPDATE, and everything the delete removed for a
 * DELETE.
 */
export function restoreDataFor(
  operation: LedgerRecordInput["operation"],
  before: RecordSnapshot | null,
  beforeView: Record<string, unknown> | null,
  after: RecordSnapshot | null,
  calendarDates: readonly RewrittenDate[] = [],
  unshared?: ReadonlySet<string>,
): Prisma.InputJsonValue | typeof Prisma.DbNull {
  if (operation === "CREATE" || !before) return Prisma.DbNull;
  if (isOutlineModel(before.model)) {
    // An outline undo checks the order is still the one this change made.
    return {
      ...before,
      expectedRows: after?.rows ?? {},
    } as unknown as Prisma.InputJsonValue;
  }
  const stored: StoredRestore = {
    ...storedBefore(before, beforeView, operation === "UPDATE" ? after : null),
    ...(calendarDates.length && { calendarDates: [...calendarDates] }),
  };
  return (unshared?.size
    ? withUnshared(stored, unshared)
    : stored) as unknown as Prisma.InputJsonValue;
}

/**
 * A record as a change found it, in stored form: what the change left alone is
 * left out. `after` is null when the change removed the record.
 */
export function storedBefore(
  before: RecordSnapshot,
  beforeView: Record<string, unknown> | null,
  after: RecordSnapshot | null,
): StoredRestore {
  // Kept in the entry's replacedRows (see rowsOfChange).
  const snapshot = omit(before, "linkedRows");
  return compactForStorage(
    after ? changedRowsOnly(snapshot, after) : snapshot,
    beforeView,
    after,
  );
}

export function json(
  value: object | null,
): Prisma.InputJsonValue | typeof Prisma.JsonNull {
  return value === null ? Prisma.JsonNull : (value as Prisma.InputJsonValue);
}

/** What an entry stores about a change. */
export function entryData(
  input: LedgerRecordInput & { after: RecordSnapshot | null },
  actor: AuditContext,
) {
  const { after } = input;
  const before = input.before ?? null;
  const [beforeView, afterView] = updateViews(before, after);
  if (afterView && input.calendarDates?.shortened) {
    afterView.timelineDatesShortened = input.calendarDates.shortened;
  }
  return {
    projectId: input.projectId,
    operationId: input.operationId ?? null,
    operation: input.operation,
    targetModel: input.model,
    targetId: input.targetId,
    beforeData: json(beforeView),
    afterData: json(afterView),
    restoreData: restoreDataFor(
      input.operation,
      before,
      beforeView,
      after,
      input.calendarDates?.forUndo,
      input.unshared,
    ),
    ...alsoReplaced(
      rowsOfChange(input.operation, before, after),
      input.calendarDates?.replaced ?? {},
    ),
    reversible:
      isReversible(input.model, input.operation) &&
      (input.operation === "CREATE" || before !== null),
    actorType: actor.type,
    actorId: actor.id,
    actorLabel: actor.label,
    actorUserId: actorUserId(actor),
    importId: actorImportId(actor),
  };
}
