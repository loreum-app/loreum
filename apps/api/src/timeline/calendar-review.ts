import { createHash } from "node:crypto";
import type {
  CalendarReview,
  CalendarReviewList,
  CalendarReviewRecord,
} from "@loreum/types";
import type { Table, Tx } from "../audit/record-snapshot";
import { loadStoryCutoff, type StoryCutoff } from "../projects/story-cutoff";
import { loadHiddenForReader, PUBLIC_READER } from "../world-access/visibility";
import { isActive, loadWorldKnowledge } from "../world-access/world-knowledge";
import type { BrokenPeriods, DateRewrite, PeriodRef } from "./calendar-dates";
import type { StatusCalendar } from "./era-calendar";

/*
 * What a change of a world's calendar does, for its author to accept before
 * it is saved: the dates that lose a part, the periods it would turn around or
 * make overlap, and what readers would start or stop seeing.
 */

/** The most items of each list a review names. */
export const REVIEW_ITEMS = 100;

type Kind = CalendarReviewRecord["kind"];

interface RecordRef {
  kind: Kind;
  id: string;
}

type ReaderChange = RecordRef & {
  part: "record" | "end";
  audience: "public" | "players";
  change: "shown" | "hidden";
};

/** The records of each kind that the cutoff can hide. */
const HIDDEN_KINDS = {
  entities: "entity",
  names: "name",
  statuses: "status",
  relationships: "relationship",
  events: "event",
  eras: "era",
  lore: "lore",
  scenes: "scene",
  plotPoints: "plotPoint",
} as const satisfies Partial<Record<keyof StoryCutoff, Kind>>;

/** The shown records of each kind whose end the cutoff hides. */
const OPEN_KINDS = {
  openNames: "name",
  openRelationships: "relationship",
  openEvents: "event",
  openEras: "era",
} as const satisfies Partial<Record<keyof StoryCutoff, Kind>>;

/** The records in some of a cutoff's sets, as `kind id`. */
const recordsIn = <S extends string>(
  sets: Record<NoInfer<S>, ReadonlySet<string>>,
  kinds: Record<S, Kind>,
): string[] =>
  (Object.entries(kinds) as [S, Kind][]).flatMap(([set, kind]) =>
    [...sets[set]].map((id) => `${kind} ${id}`),
  );

/** Players see nothing of the storyboard, whatever the cutoff is. */
const PUBLIC_KINDS: ReadonlySet<Kind> = new Set(["scene", "plotPoint"]);

/** What a world's readers see, as far as its dates decide it. */
export interface ReaderView {
  /**
   * Whom the story cutoff hides records from: the public and the players, or
   * the players alone while the world is private. Named by the wider one.
   */
  cutoffReaders: "public" | "players";
  /** The records hidden from them, as `kind id`. */
  hidden: ReadonlySet<string>;
  /** The records that end after the cutoff, which hides their end. */
  open: ReadonlySet<string>;
  /**
   * The records that some player knows of, and those of them that the cutoff
   * hides all the same. A secret record among them is hidden from the public
   * before and after a change, but not from that player.
   */
  known: ReadonlySet<string>;
  knownHidden: ReadonlySet<string>;
  /** Whether each grant shows its record, by whom it is for and the record. */
  grants: Map<string, { record: RecordRef; active: boolean }>;
}

const GRANT_KINDS = [
  ["entityId", "entity"],
  ["loreArticleId", "lore"],
  ["timelineEventId", "event"],
  ["eraId", "era"],
  ["relationshipId", "relationship"],
  ["entityNameId", "name"],
  ["entityStatusId", "status"],
  ["questId", "quest"],
  ["sectionId", "section"],
] as const;

export async function loadReaderView(
  tx: Tx,
  projectId: string,
): Promise<ReaderView> {
  const { visibility } = await tx.project.findUniqueOrThrow({
    where: { id: projectId },
    select: { visibility: true },
  });
  const [cutoff, storyCutoff, shapes, knowledge, targets] = await Promise.all([
    loadHiddenForReader(tx, projectId, PUBLIC_READER, { uncached: true }),
    loadStoryCutoff(tx, projectId),
    // A shape at an event changes with the event, which is listed itself.
    tx.mapRegionShape.findMany({
      where: { projectId, startEventId: null, fromTimelineStart: false },
      select: {
        id: true,
        startDate: true,
        startDateValue: true,
        startDateWritten: true,
        region: { select: { layer: { select: { secret: true } } } },
      },
    }),
    loadWorldKnowledge(tx, projectId),
    tx.knowledgeGrant.findMany({
      where: { projectId },
      select: Object.fromEntries(
        GRANT_KINDS.map(([column]) => [column, true]),
      ) as Record<(typeof GRANT_KINDS)[number][0], true>,
    }),
  ]);
  const kinds = new Map<string, Kind>();
  for (const row of targets) {
    for (const [column, kind] of GRANT_KINDS) {
      const id = row[column];
      if (id !== null) kinds.set(id, kind);
    }
  }
  const cutoffReaders = visibility === "PRIVATE" ? "players" : "public";
  const hidden = recordsIn(cutoff, HIDDEN_KINDS).filter(
    (key) =>
      cutoffReaders === "public" ||
      !PUBLIC_KINDS.has(key.split(" ")[0] as Kind),
  );
  const known = new Set(
    knowledge.grants
      .filter((grant) => isActive(grant.from, knowledge.playersNow))
      .map(({ targetId }) => `${kinds.get(targetId)} ${targetId}`),
  );
  const hiddenShapes = shapes
    .filter(
      (shape) =>
        shape.region.layer?.secret ||
        cutoff.hidesDate({
          date: shape.startDate,
          dateValue: shape.startDateValue,
          dateWritten: shape.startDateWritten,
        }),
    )
    .map(({ id }) => `region ${id}`);
  return {
    cutoffReaders,
    hidden: new Set([...hidden, ...hiddenShapes]),
    open: new Set(recordsIn(cutoff, OPEN_KINDS)),
    known,
    knownHidden: new Set(
      storyCutoff
        ? recordsIn(storyCutoff, HIDDEN_KINDS).filter((key) => known.has(key))
        : [],
    ),
    grants: new Map(
      knowledge.grants.map((grant) => [
        [
          grant.targetId,
          grant.audience,
          grant.characterId,
          grant.memberId,
        ].join(" "),
        {
          record: { kind: kinds.get(grant.targetId)!, id: grant.targetId },
          active: isActive(grant.from, knowledge.playersNow),
        },
      ]),
    ),
  };
}

/** What readers start and stop seeing between two views, each record once. */
export function readerChanges(
  before: ReaderView,
  after: ReaderView,
): ReaderChange[] {
  const changes = new Map<string, ReaderChange>();
  const add = (change: ReaderChange) =>
    changes.set(JSON.stringify(change), change);
  const addDifference = (
    [was, is]: [ReadonlySet<string>, ReadonlySet<string>],
    { part, audience }: Pick<ReaderChange, "part" | "audience">,
    isSeen: (key: string) => boolean = () => true,
  ) => {
    const addMissing = (
      from: ReadonlySet<string>,
      to: ReadonlySet<string>,
      change: ReaderChange["change"],
    ) => {
      const missing = [...from].filter((key) => !to.has(key) && isSeen(key));
      for (const key of missing.sort()) {
        const [kind, id] = key.split(" ") as [Kind, string];
        add({ kind, id, part, audience, change });
      }
    };
    addMissing(was, is, "shown");
    addMissing(is, was, "hidden");
  };
  const audience = after.cutoffReaders;
  const open: [ReadonlySet<string>, ReadonlySet<string>] = [
    before.open,
    after.open,
  ];
  addDifference([before.hidden, after.hidden], { part: "record", audience });
  // A record that starts or stops showing takes its end with it.
  addDifference(
    open,
    { part: "end", audience },
    (key) => !before.hidden.has(key) && !after.hidden.has(key),
  );
  const isKnownSecret = (key: string) =>
    before.hidden.has(key) &&
    after.hidden.has(key) &&
    before.known.has(key) &&
    after.known.has(key);
  addDifference(
    [before.knownHidden, after.knownHidden],
    { part: "record", audience: "players" },
    isKnownSecret,
  );
  addDifference(
    open,
    { part: "end", audience: "players" },
    (key) =>
      isKnownSecret(key) &&
      !before.knownHidden.has(key) &&
      !after.knownHidden.has(key),
  );
  for (const [key, { record, active }] of after.grants) {
    if (before.grants.get(key)?.active === active) continue;
    add({
      ...record,
      part: "record",
      audience: "players",
      change: active ? "shown" : "hidden",
    });
  }
  return [...changes.values()];
}

/** The kind of record whose date a table's row holds. */
const ROW_KINDS: Partial<Record<Table, Kind>> = {
  era: "era",
  timelineEvent: "event",
  entityName: "name",
  relationship: "relationship",
  entityStatus: "status",
  mapRegionShape: "region",
  knowledgeGrant: "grant",
};

function recordOfDate({
  table,
  id,
  column,
}: Pick<DateRewrite, "table" | "id" | "column">): RecordRef {
  if (table !== "project") return { kind: ROW_KINDS[table]!, id };
  return {
    kind: column === "publicUntilWritten" ? "cutoff" : "playersNow",
    id,
  };
}

export async function calendarReview(
  tx: Tx,
  projectId: string,
  to: StatusCalendar,
  found: {
    rewritten: readonly DateRewrite[];
    broken: BrokenPeriods;
    readers: readonly ReaderChange[];
    countsPlainNumbers: boolean;
  },
): Promise<CalendarReview> {
  const { rewritten, readers } = found;
  const recordOf = ({ table, id }: PeriodRef) =>
    recordOfDate({ table, id, column: "" });
  const periods = found.broken.endsBeforeStart.map(recordOf);
  const overlaps = found.broken.overlaps.map((pair) => pair.map(recordOf));
  const plain = found.countsPlainNumbers
    ? await plainDates(tx, projectId)
    : { total: 0, items: [] };
  const labels = await recordLabels(tx, [
    ...firstItems(rewritten).map(recordOfDate),
    ...firstItems(periods),
    ...firstItems(overlaps).flat(),
    ...firstItems(readers),
  ]);
  const named = ({ kind, id }: RecordRef): CalendarReviewRecord => ({
    kind,
    id,
    label: labels.get(`${kind} ${id}`) ?? "",
  });
  const needsAccepting = rewritten.length > 0 || readers.length > 0;
  return {
    digest: needsAccepting
      ? createHash("sha256")
          .update(JSON.stringify([to.mode, to.months, rewritten, readers]))
          .digest("hex")
      : null,
    dates: listOf(rewritten, (date) => ({
      record: named(recordOfDate(date)),
      before: date.before,
      after: date.after,
    })),
    endsBeforeStart: listOf(periods, (record) => ({ record: named(record) })),
    overlaps: listOf(overlaps, ([one, other]) => ({
      record: named(one!),
      other: named(other!),
    })),
    readers: listOf(readers, ({ part, audience, change, ...record }) => ({
      record: named(record),
      part,
      audience,
      change,
    })),
    plainDates: plain,
  };
}

const firstItems = <T>(items: readonly T[]) => items.slice(0, REVIEW_ITEMS);

const listOf = <T, R>(
  items: readonly T[],
  view: (item: T) => R,
): CalendarReviewList<R> => ({
  total: items.length,
  items: firstItems(items).map(view),
});

/** Events at plain numbers, which count as years once the world has months. */
async function plainDates(
  tx: Tx,
  projectId: string,
): Promise<CalendarReview["plainDates"]> {
  const where = { projectId, dateValue: { not: null }, dateWritten: null };
  const [total, events] = await Promise.all([
    tx.timelineEvent.count({ where }),
    tx.timelineEvent.findMany({
      where,
      select: { id: true, name: true, date: true },
      orderBy: [{ dateValue: "asc" }, { id: "asc" }],
      take: REVIEW_ITEMS,
    }),
  ]);
  return {
    total,
    items: events.map(({ id, name, date }) => ({
      record: { kind: "event", id, label: name },
      date,
    })),
  };
}

/** The records in words, by "kind id". */
async function recordLabels(
  tx: Tx,
  refs: readonly RecordRef[],
): Promise<Map<string, string>> {
  const labels = new Map<string, string>();
  const idsOf = (kind: Kind) => [
    ...new Set(refs.filter((ref) => ref.kind === kind).map(({ id }) => id)),
  ];
  async function name<T extends { id: string }>(
    kind: Kind,
    read: (where: { id: { in: string[] } }) => Promise<T[]>,
    label: (row: T) => string,
  ) {
    const ids = idsOf(kind);
    if (!ids.length) return;
    for (const row of await read({ id: { in: ids } })) {
      labels.set(`${kind} ${row.id}`, label(row));
    }
  }
  const nameOnly = { id: true, name: true } as const;
  const titleOnly = { id: true, title: true } as const;
  const ofEntity = { select: { name: true } } as const;

  for (const { kind, id } of refs) {
    if (kind === "cutoff") labels.set(`cutoff ${id}`, "Story cutoff");
    if (kind === "playersNow") {
      labels.set(`playersNow ${id}`, "Players' present");
    }
  }
  await name(
    "event",
    (where) => tx.timelineEvent.findMany({ where, select: nameOnly }),
    (row) => row.name,
  );
  await name(
    "era",
    (where) => tx.era.findMany({ where, select: nameOnly }),
    (row) => row.name,
  );
  await name(
    "entity",
    (where) => tx.entity.findMany({ where, select: nameOnly }),
    (row) => row.name,
  );
  await name(
    "quest",
    (where) => tx.quest.findMany({ where, select: nameOnly }),
    (row) => row.name,
  );
  await name(
    "lore",
    (where) => tx.loreArticle.findMany({ where, select: titleOnly }),
    (row) => row.title,
  );
  await name(
    "scene",
    (where) => tx.scene.findMany({ where, select: titleOnly }),
    (row) => row.title ?? "",
  );
  await name(
    "plotPoint",
    (where) => tx.plotPoint.findMany({ where, select: titleOnly }),
    (row) => row.title ?? "",
  );
  await name(
    "name",
    (where) =>
      tx.entityName.findMany({
        where,
        select: { ...nameOnly, entity: ofEntity },
      }),
    (row) => `${row.entity.name}, called ${row.name}`,
  );
  await name(
    "status",
    (where) =>
      tx.entityStatus.findMany({
        where,
        select: { id: true, status: true, entity: ofEntity },
      }),
    (row) => `${row.entity.name}, ${row.status}`,
  );
  await name(
    "relationship",
    (where) =>
      tx.relationship.findMany({
        where,
        select: {
          id: true,
          label: true,
          sourceEntity: ofEntity,
          targetEntity: ofEntity,
        },
      }),
    (row) => `${row.sourceEntity.name}, ${row.label}, ${row.targetEntity.name}`,
  );
  await name(
    "region",
    (where) =>
      tx.mapRegionShape.findMany({
        where,
        select: { id: true, region: { select: { name: true } } },
      }),
    (row) => row.region.name,
  );
  const record = {
    entity: ofEntity,
    loreArticle: { select: { title: true } },
    timelineEvent: ofEntity,
  } as const;
  type SectionRecord = {
    entity: { name: string } | null;
    loreArticle: { title: string } | null;
    timelineEvent: { name: string } | null;
  };
  const recordName = (row: SectionRecord) =>
    row.entity?.name ?? row.loreArticle?.title ?? row.timelineEvent?.name ?? "";
  await name(
    "section",
    (where) =>
      tx.textSection.findMany({ where, select: { id: true, ...record } }),
    (row) => `${recordName(row)}, a secret section`,
  );
  await name(
    "grant",
    (where) =>
      tx.knowledgeGrant.findMany({
        where,
        select: {
          id: true,
          ...record,
          era: ofEntity,
          quest: ofEntity,
          relationship: {
            select: {
              label: true,
              sourceEntity: ofEntity,
              targetEntity: ofEntity,
            },
          },
          entityName: ofEntity,
          entityStatus: { select: { status: true } },
          section: { select: record },
        },
      }),
    (row) => {
      const { relationship } = row;
      const subject =
        recordName(row) ||
        row.era?.name ||
        row.quest?.name ||
        row.entityName?.name ||
        row.entityStatus?.status ||
        (relationship &&
          `${relationship.sourceEntity.name}, ${relationship.label}, ${relationship.targetEntity.name}`) ||
        (row.section && recordName(row.section));
      return `Who knows ${subject}`;
    },
  );
  return labels;
}
