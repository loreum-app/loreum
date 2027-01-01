import type {
  HistoryPerson,
  HistoryRecord,
  RestoreExposure,
  RestoreFlag,
  RestoreHeading,
  RestorePreviewSummary,
  RestoreSitting,
} from "@loreum/types";
import type { Prisma } from "../../generated/prisma/client";
import type {
  DescribableEntry,
  EntryDescription,
} from "../audit/describe-entry";
import { json } from "../audit/entry-data";
import {
  captureRecords,
  countOf,
  listPhrase,
  MAIN_TABLE,
  type RecordSnapshot,
  type Table,
  type TableRows,
  type Tx,
  updateViews,
} from "../audit/record-snapshot";
import {
  RecordRows,
  type RestorePlan,
  snapshotsOf,
} from "../audit/restore-plan";
import { type Moment, sittingsAt, writersAfter } from "../audit/world-moments";
import { type OwnerRef, ownerKey } from "../audit/world-rows";
import { inBatches } from "../prisma/batches";

/* What an author is told of a planned restore. */

/** The part of a RestorePreviewSummary that is worked out once. */
export type StoredPreview = Pick<
  RestorePreviewSummary,
  | "counts"
  | "flagged"
  | "readers"
  | "losesPlayer"
  | "unsavedTexts"
  | "people"
  | "becomesPrivate"
  | "alsoReadable"
  | "unexplained"
  | "taken"
> & {
  sittings: Omit<RestoreSitting, "choice">[];
  exposures: Omit<RestoreExposure, "choice">[];
  /** The texts that stay in this preview, by ownerKey. */
  keptTexts: string[];
};

export type PreviewRecord = Omit<
  Prisma.WorldRestoreRecordCreateManyInput,
  "restoreId"
>;

/** How many records that the history doesn't explain a preview names. */
const UNEXPLAINED_NAMED = 20;
/** How many of a record's sentences a preview quotes. */
const PASSAGES_SHOWN = 20;

/** Parts worth naming of a record that comes back or goes away. */
const PARTS: readonly Table[] = [
  "entityName",
  "entityStatus",
  "textSection",
  "entityImage",
  "mapLayer",
  "mapPlacement",
  "mapRegion",
  "mapRoute",
  "questNode",
  "questPath",
  "conversationLine",
  "scriptText",
  "treePlace",
  "treeLevel",
];

const STORY_KINDS = ["Work", "Chapter", "Scene", "Plotline", "PlotPoint"];
const WIKI_KINDS = [
  "Entity",
  "LoreArticle",
  "TimelineEvent",
  "Era",
  "Relationship",
  "Map",
];

interface PreviewInput {
  projectId: string;
  moment: Pick<Moment, "after" | "at">;
  plan: RestorePlan;
  /** Describes changes as the history does. */
  describe: (
    changes: readonly DescribableEntry[],
  ) => Promise<EntryDescription[]>;
  /** Stores some of the preview's records. */
  store: (records: PreviewRecord[]) => Promise<void>;
}

/** Stores the records of a preview, some at a time, and returns the rest. */
export async function writePreview(
  tx: Tx,
  { projectId, moment, plan, describe, store }: PreviewInput,
): Promise<Omit<StoredPreview, "keptTexts">> {
  const audience = await audienceOf(tx, projectId);
  const unshared = new Set(
    plan.unshared.map(({ record: { model, id } }) =>
      ownerKey({ model, targetId: id }),
    ),
  );
  const counts = new Map<string, StoredPreview["counts"][number]>();
  const flagged = { unshared: 0, readable: 0, lostPictures: 0 };
  // The descriptions that the summary also needs.
  const named = new Map<string, HistoryRecord>();
  const wanted = new Set(plan.exposures.map(({ record }) => ownerKey(record)));
  const gone = new Map<string, HistoryRecord>();
  const returned: string[] = [];

  const lostPictures = new Map(plan.lostPictures);
  const records = await RecordRows.of(tx, projectId, plan.changes);
  let position = 0;
  for await (const some of records.now()) {
    const sideOf = (side: "before" | "after") =>
      snapshotsOf(
        tx,
        projectId,
        some.map(({ ref, rows }) => ({
          ref,
          rows:
            side === "before" ? rows : records.snapshotRows(ref, rows, side),
        })),
        plan.changes,
        side,
      );
    const befores = await sideOf("before");
    const afters = await sideOf("after");
    const changes = some.map(({ ref }, index) => {
      const heading = records.headingOf(ref);
      const [before, after] = [befores[index]!, afters[index]!];
      const [was, is] = updateViews(
        heading === "back" ? null : before,
        heading === "away" ? null : after,
      );
      return { ref, heading, before, after, was, is };
    });
    const described = await describe(
      changes.map(({ ref, heading, was, is }) => ({
        operation:
          heading === "back"
            ? ("CREATE" as const)
            : heading === "away"
              ? ("DELETE" as const)
              : ("UPDATE" as const),
        targetModel: ref.model,
        targetId: ref.targetId,
        beforeData: was,
        afterData: is,
      })),
    );
    await store(
      changes.map(({ ref, heading, before, after }, index) => {
        const { record, changes: fields } = described[index]!;
        const key = ownerKey(ref);
        if (wanted.has(key)) named.set(key, record);
        if (heading === "away") gone.set(ref.targetId, record);
        if (heading === "back") returned.push(ref.targetId);
        const flags: RestoreFlag[] = [
          ...(unshared.has(key) ? ["unshared" as const] : []),
          ...(heading === "back" && isReadable(after, audience)
            ? ["readable" as const]
            : []),
          ...(lostPictures.delete(key) ? ["lostPictures" as const] : []),
        ];
        for (const flag of flags) flagged[flag]++;
        const at = `${heading}:${record.kind}`;
        const count = counts.get(at) ?? {
          heading,
          kind: record.kind,
          count: 0,
        };
        count.count++;
        counts.set(at, count);
        return {
          position: position++,
          record: `${ref.model}:${ref.targetId}`,
          heading,
          kind: record.kind,
          name: record.name,
          flags,
          parts: partsOf(heading, heading === "back" ? after : before),
          changes: json(heading === "changed" ? fields : []) as object,
        };
      }),
    );
  }

  // Without the picture nothing of these changes, so no count has them.
  for (const some of inBatches([...lostPictures.values()], 100)) {
    const described = await describeRefs(tx, projectId, some, describe);
    await store(
      described.map(({ kind, name }, index) => ({
        position: position++,
        record: ownerKey(some[index]!),
        heading: "same",
        kind,
        name,
        flags: ["lostPictures"],
        parts: null,
        changes: [],
      })),
    );
  }
  flagged.lostPictures += lostPictures.size;

  const nameOf = async (
    refs: readonly OwnerRef[],
  ): Promise<HistoryRecord[]> => {
    const missing = refs.filter((ref) => !named.has(ownerKey(ref)));
    const found = await describeRefs(tx, projectId, missing, describe);
    missing.forEach((ref, index) => named.set(ownerKey(ref), found[index]!));
    return refs.map((ref) => named.get(ownerKey(ref))!);
  };
  const exposed = await nameOf(plan.exposures.map(({ record }) => record));
  const sittings = await sittingsAt(tx, projectId, moment);
  const written = await nameOf(sittings.map(refOf));
  return {
    counts: [...counts.values()].sort(
      (a, b) => b.count - a.count || a.kind.localeCompare(b.kind),
    ),
    flagged,
    readers: audience.readers,
    losesPlayer: await losingPlayers(tx, projectId, gone),
    sittings: sittings.map(({ entryId, openedAt, lastChangedAt }, index) => ({
      id: entryId,
      record: written[index]!,
      from: openedAt.toISOString(),
      to: lastChangedAt.toISOString(),
    })),
    exposures: plan.exposures.map(({ record, passages, comesBack }, index) => ({
      key: ownerKey(record),
      record: exposed[index]!,
      passages: passages.slice(0, PASSAGES_SHOWN),
      more: Math.max(0, passages.length - PASSAGES_SHOWN),
      comesBack,
    })),
    unsavedTexts: await nameOf(
      await unsavedTexts(tx, projectId, [...gone.keys(), ...returned]),
    ),
    people: await peopleOf(tx, projectId, moment.after),
    becomesPrivate: plan.becomesPrivate,
    alsoReadable: [],
    unexplained: await nameOf(plan.unexplained.slice(0, UNEXPLAINED_NAMED)),
    taken: await nameOf(plan.taken.slice(0, UNEXPLAINED_NAMED)),
  };
}

function refOf(target: { targetModel: string; targetId: string }): OwnerRef {
  return {
    model: target.targetModel as OwnerRef["model"],
    targetId: target.targetId,
  };
}

/** What records are now; one that is gone has only its kind. */
async function describeRefs(
  tx: Tx,
  projectId: string,
  refs: readonly OwnerRef[],
  describe: PreviewInput["describe"],
): Promise<HistoryRecord[]> {
  const described = [];
  for (const some of inBatches(refs, 100)) {
    const snapshots = await captureRecords(
      tx,
      some.map((ref) => ({ ...ref, projectId })),
    );
    described.push(
      ...(await describe(
        some.map(({ model, targetId }, index) => ({
          operation: "CREATE" as const,
          targetModel: model,
          targetId,
          beforeData: null,
          afterData: updateViews(null, snapshots[index] ?? null)[1],
        })),
      )),
    );
  }
  return described.map(({ record }) => record);
}

interface Audience {
  readers: RestorePreviewSummary["readers"];
  kinds: ReadonlySet<string>;
}

/** Who reads the world besides its authors, and what they can open. */
async function audienceOf(tx: Tx, projectId: string): Promise<Audience> {
  const project = await tx.project.findUniqueOrThrow({
    where: { id: projectId },
    select: { visibility: true, playersSeeStoryboard: true },
  });
  const players = await tx.worldMember.count({
    where: { projectId, role: "PLAYER", status: { not: "REMOVED" } },
  });
  const isOpen = project.visibility !== "PRIVATE";
  return {
    readers: isOpen ? "public" : players ? "players" : null,
    kinds: new Set([
      ...WIKI_KINDS,
      ...(isOpen || project.playersSeeStoryboard ? STORY_KINDS : []),
      ...(players ? ["Quest"] : []),
    ]),
  };
}

function isReadable(
  { model, rows }: RecordSnapshot,
  { readers, kinds }: Audience,
): boolean {
  const row = rows[MAIN_TABLE[model]]?.[0];
  return (
    readers !== null &&
    kinds.has(model) &&
    row?.secret !== true &&
    (model !== "Quest" || row?.shownToPlayers === true)
  );
}

function partsOf(
  heading: RestoreHeading,
  { rows }: { rows: TableRows },
): string | null {
  if (heading !== "back" && heading !== "away") return null;
  const parts = PARTS.flatMap((table) => {
    const count = rows[table]?.length ?? 0;
    return count ? [countOf(table, count)] : [];
  });
  return parts.length ? listPhrase(parts) : null;
}

async function losingPlayers(
  tx: Tx,
  projectId: string,
  gone: ReadonlyMap<string, HistoryRecord>,
): Promise<StoredPreview["losesPlayer"]> {
  const assignments = await tx.characterAssignment.findMany({
    where: { projectId },
    select: {
      entityId: true,
      member: { select: { user: { select: { name: true, username: true } } } },
    },
    orderBy: [{ entityId: "asc" }, { memberId: "asc" }],
  });
  const players = new Map<string, string[]>();
  for (const { entityId, member } of assignments) {
    if (!gone.has(entityId) || !member.user) continue;
    const names = players.get(entityId) ?? [];
    names.push(member.user.name?.trim() || member.user.username);
    players.set(entityId, names);
  }
  return [...players].map(([id, names]) => ({
    character: gone.get(id)!.name ?? "",
    players: names,
  }));
}

/** The texts with words that couldn't be saved, among these records. */
async function unsavedTexts(
  tx: Tx,
  projectId: string,
  ids: readonly string[],
): Promise<OwnerRef[]> {
  const found = new Map<string, OwnerRef>();
  for (const some of inBatches(ids)) {
    const texts = await tx.textDocument.findMany({
      where: { projectId, targetId: { in: some }, unsavedState: { not: null } },
      select: { model: true, targetId: true },
      orderBy: { id: "asc" },
    });
    for (const { model, targetId } of texts) {
      const ref = refOf({ targetModel: model, targetId });
      found.set(ownerKey(ref), ref);
    }
  }
  return [...found.values()];
}

async function peopleOf(
  tx: Tx,
  projectId: string,
  after: bigint,
): Promise<StoredPreview["people"]> {
  const writers = await writersAfter(tx, projectId, after);
  const names = await personsOf(
    tx,
    writers.map(({ userId }) => userId),
  );
  return writers.flatMap(({ userId, records }) => {
    const person = names.get(userId);
    return person ? [{ person, records }] : [];
  });
}

export async function personsOf(
  tx: Tx,
  ids: string[],
): Promise<Map<string, HistoryPerson>> {
  const users = await tx.user.findMany({
    where: { id: { in: ids } },
    select: { id: true, name: true, username: true },
  });
  return new Map(
    users.map(({ id, name, username }) => [
      id,
      { id, name: name?.trim() || username },
    ]),
  );
}
