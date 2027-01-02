import { Prisma } from "../../generated/prisma/client";
import type { Tx } from "../audit/record-snapshot";
import { inBatches } from "../prisma/batches";

/**
 * Every model and field that what the public may not see is computed from
 * (loadHiddenForReader, with loadStoryCutoff and loadEntityLives under it).
 * A write that changes none of these can't change what is hidden, so the
 * ledger skips its before-and-after comparison (see changesWhatIsHidden).
 * hidden-set-reads.spec.ts records the loader's queries and fails when it
 * reads anything not listed here, so the list can't fall behind the code.
 */
export const HIDDEN_SET_READS = {
  Chapter: ["id", "projectId", "scenes", "sequenceNumber", "work"],
  Conversation: ["id", "projectId"],
  Entity: ["id", "projectId", "secret"],
  EntityName: [
    "endDate",
    "endDateValue",
    "endDateWritten",
    "endDetachedEventId",
    "endEvent",
    "endEventId",
    "entity",
    "entityId",
    "id",
    "name",
    "position",
    "secret",
    "slug",
    "startDate",
    "startDateValue",
    "startDateWritten",
    "startDetachedEventId",
    "startEvent",
    "startEventId",
  ],
  EntityStatus: [
    "date",
    "dateValue",
    "dateWritten",
    "detachedEventId",
    "entity",
    "entityId",
    "event",
    "eventId",
    "id",
    "position",
    "secret",
    "status",
  ],
  Era: [
    "endDate",
    "endWritten",
    "id",
    "projectId",
    "secret",
    "sortOrder",
    "startDate",
    "startWritten",
  ],
  LoreArticle: ["eraId", "id", "projectId", "secret", "timelineEventId"],
  LoreCategory: ["articles", "id", "projectId", "sortOrder"],
  PlotPoint: [
    "description",
    "entities",
    "id",
    "label",
    "locationId",
    "plotline",
    "projectId",
    "sceneId",
    "timelineEventId",
    "title",
  ],
  PlotPointEntity: ["entityId", "plotPointId"],
  PlotStructure: ["id", "projectId"],
  Plotline: ["id", "projectId"],
  Project: [
    "id",
    "publicUntilDate",
    "publicUntilValue",
    "publicUntilWritten",
    "timelineBeforeZeroPrefix",
    "timelineBeforeZeroSuffix",
    "timelineCalendar",
    "timelineLabelPrefix",
    "timelineLabelSuffix",
    "timelineMode",
    "timelineZeroSide",
  ],
  Quest: ["id", "projectId", "shownToPlayers"],
  Relationship: [
    "description",
    "endDate",
    "endDateValue",
    "endDateWritten",
    "endDetachedEventId",
    "endEvent",
    "endEventId",
    "family",
    "id",
    "kind",
    "label",
    "meaning",
    "projectId",
    "secret",
    "sourceEntity",
    "sourceEntityId",
    "startDate",
    "startDateValue",
    "startDateWritten",
    "startDetachedEventId",
    "startEvent",
    "startEventId",
    "targetEntityId",
    "targetLabel",
  ],
  Scene: [
    "chapter",
    "chapterId",
    "id",
    "projectId",
    "sequenceNumber",
    "timelineEventId",
  ],
  ScriptTrack: ["id", "projectId"],
  StoryFact: ["id", "projectId"],
  TimelineEvent: [
    "date",
    "dateValue",
    "dateWritten",
    "endDate",
    "endDateValue",
    "endDateWritten",
    "id",
    "name",
    "projectId",
    "secret",
    "sortOrder",
  ],
  Work: ["chapters", "id", "projectId"],
} as const satisfies Record<string, readonly string[]>;

type ReadModel = keyof typeof HIDDEN_SET_READS;

/** The stored fields of a model, from the schema. */
function storedFields(model: string): ReadonlySet<string> {
  const scalars = (Prisma as unknown as Record<string, unknown>)[
    `${model}ScalarFieldEnum`
  ];
  return new Set(
    scalars && typeof scalars === "object"
      ? Object.values(scalars).map(String)
      : [],
  );
}

/** The fields of a model that the hidden set reads and the table stores. */
function readStoredFields(model: ReadModel): string[] {
  const stored = storedFields(model);
  return (HIDDEN_SET_READS[model] as readonly string[]).filter((field) =>
    stored.has(field),
  );
}

/** A Prisma model delegate by model name, for the reads below. */
function delegate(db: Tx, model: string) {
  const name = model[0]!.toLowerCase() + model.slice(1);
  return (
    db as unknown as Record<
      string,
      { findMany: (args: object) => Promise<unknown[]> }
    >
  )[name]!;
}

/**
 * The rows of read models that belong to records of one model: their own
 * rows, and rows of models that point to them with a "<model>Id" field (an entity's other
 * names and status changes), each with only the fields the hidden set
 * reads. Derived from HIDDEN_SET_READS, so a new read is compared too.
 */
async function readRowsOf(
  db: Tx,
  model: string,
  ids: string[],
): Promise<string> {
  const reads: [string, object][] = [];
  if (model in HIDDEN_SET_READS) {
    reads.push([model, { id: { in: ids } }]);
  }
  const foreignKey = `${model[0]!.toLowerCase()}${model.slice(1)}Id`;
  for (const other of Object.keys(HIDDEN_SET_READS) as ReadModel[]) {
    if (other !== model && readStoredFields(other).includes(foreignKey)) {
      reads.push([other, { [foreignKey]: { in: ids } }]);
    }
  }
  const rows = await Promise.all(
    reads.map(([readModel, where]) => {
      const fields = readStoredFields(readModel as ReadModel);
      return delegate(db, readModel).findMany({
        where,
        select: Object.fromEntries(fields.map((f) => [f, true])),
        // A join row has no id; its fields together are its key.
        orderBy: fields.includes("id")
          ? { id: "asc" }
          : fields.map((f) => ({ [f]: "asc" })),
      });
    }),
  );
  return JSON.stringify(rows);
}

/**
 * Whether a transaction's history entries may change what the public may
 * not see: one creates, deletes, or undoes a record of a model the hidden
 * set reads, or changes, in a record it updates or in the rows that belong
 * to it, a field the hidden set reads. Compares the rows as committed
 * (`committed`, outside the transaction) with the rows as the transaction
 * leaves them (`tx`), so it doesn't depend on what the entries' snapshots
 * say, nor on when a write took them.
 */
export async function changesWhatIsHidden(
  tx: Tx,
  committed: Tx,
  entries: readonly {
    targetModel: string;
    targetId: string;
    operation: string;
  }[],
): Promise<boolean> {
  const updated = new Map<string, Set<string>>();
  for (const { operation, targetModel, targetId } of entries) {
    if (operation !== "UPDATE") {
      if (targetModel in HIDDEN_SET_READS) return true;
      continue;
    }
    const ids = updated.get(targetModel);
    if (ids) ids.add(targetId);
    else updated.set(targetModel, new Set([targetId]));
  }
  for (const [model, all] of updated) {
    for (const ids of inBatches([...all])) {
      const [before, after] = await Promise.all([
        readRowsOf(committed, model, ids),
        readRowsOf(tx, model, ids),
      ]);
      if (before !== after) return true;
    }
  }
  return false;
}
