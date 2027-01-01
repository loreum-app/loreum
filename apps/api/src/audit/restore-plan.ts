import { randomUUID } from "node:crypto";
import {
  readIso,
  referenceKey,
  splitTarget,
  writtenText,
} from "@loreum/references";
import type { RestoreHeading } from "@loreum/types";
import { loadStatusCalendar } from "../entities/entity-statuses";
import { slugify } from "../common/utils/slug";
import { inBatches, inRewriteBatches } from "../prisma/batches";
import { PLAIN_PROJECT_SETTINGS } from "../projects/plain-settings";
import {
  interpret,
  isRenameableModel,
  loadPrefixes,
} from "../references/reference-index";
import {
  isSectionModel,
  markerIds,
  type SectionModel,
  sectionFieldsOf,
} from "../sections/section-text";
import { formerNames } from "../story-facts/fact-writes";
import { hasPlainNumbers, placesDatesAgain } from "../timeline/calendar-change";
import {
  customDateLabel,
  type StatusCalendar,
  statusCalendarOf,
} from "../timeline/era-calendar";
import { sentencesOf } from "./exposed-passages";
import {
  captureRecords,
  CLIENT_ID_TABLES,
  collectLabelsOfEach,
  columnById,
  columnsOf,
  copiedDates,
  EVENT_LINKS,
  FOREIGN_KEYS,
  INSERT_ORDER,
  type LedgerModel,
  MAIN_TABLE,
  NAME_SOURCE,
  ofWorld,
  plainName,
  readWrittenDates,
  type RecordSnapshot,
  rowsWhere,
  type Table,
  type TableRows,
  type Tx,
} from "./record-snapshot";
import type { RenameEntry } from "./undo-entries";
import {
  type ChangedRecord,
  type UnsharedThing,
  WorldUnsharing,
} from "./undo-unsharing";
import { LINK } from "./view-text";
import {
  type EarlierRow,
  type EarlierRows,
  entriesAfter,
  type Moment,
  MomentTooFar,
  RESTORE_LIMITS,
  type RestoreLimits,
  rowsAt,
  UNDO_LIMITS,
} from "./world-moments";
import {
  AUTHORS_TEXTS,
  CALENDAR_WORDS,
  OPEN_LABELS,
  OPEN_NAMES,
  OPEN_TEXTS,
  type OpenWords,
  type RecordWords,
  type SecretText,
  stringsOf,
  wordsNowSecret,
} from "./words-now-secret";
import {
  changedColumns,
  grouped,
  type OwnerRef,
  ownerKey,
  ownerOf,
  partKey,
  partsNamedBy,
  type Row,
  type RowChange,
  type RowsByKey,
  rowKey,
  sameRow,
  storedRows,
  type WorldChanges,
} from "./world-rows";
import { fitDates, withCountingDates, WRITTEN_DATES } from "./written-dates";

/*
 * What restoring a world to an earlier moment changes. The rows come from the
 * history (world-moments.ts); this decides what of them is written, so that a
 * restore shows nobody a secret. The rules are those of section 5 of
 * docs/superpowers/specs/2026-12-24-world-restore.md. The same history and
 * choices give the same plan, so a confirmed restore works it out again.
 */

/** What the author decided about a restore. */
export interface RestoreDecisions {
  /**
   * The sittings that were going on at the moment, by entry id, whose text
   * goes back to before them.
   */
  beforeSittings: readonly string[];
  /** The records, by ownerKey, whose present name and texts stay. */
  keepTexts: ReadonlySet<string>;
}

/** Words that are secret now and that a restore would show. */
export interface Exposure {
  record: OwnerRef;
  /** Sentences, and names. */
  passages: string[];
  /** The record was deleted since and comes back. */
  comesBack: boolean;
}

export interface RestorePlan {
  changes: WorldChanges;
  /** Secrets shared with nobody afterwards. */
  unshared: UnsharedThing[];
  exposures: Exposure[];
  /** The records, by ownerKey, with pictures that have no file any more. */
  lostPictures: ReadonlyMap<string, OwnerRef>;
  /** The world becomes private, because its story cutoff can mean another day. */
  becomesPrivate: boolean;
  /**
   * Records that the history doesn't explain. The world can't be restored to
   * this moment while there are any.
   */
  unexplained: OwnerRef[];
  /**
   * Records with a part whose id is in use outside the world by now, so it
   * can't come back. The world can't be restored to this moment then either.
   */
  taken: OwnerRef[];
}

/** The calendar of a world, and the settings that hold numbers of it. */
const CALENDAR_COLUMNS = [
  "timelineMode",
  "timelineStart",
  "timelineEnd",
  "timelineLabelPrefix",
  "timelineLabelSuffix",
  "timelineBeforeZeroPrefix",
  "timelineBeforeZeroSuffix",
  "timelineZeroSide",
  "timelineCalendar",
  "mapRangeStart",
  "mapRangeEnd",
];

/** The settings of a world that a restore puts back. */
const PROJECT_COLUMNS = ["name", "description", ...CALENDAR_COLUMNS];

/** Columns that hide a row while they have this value. */
const HIDES: Partial<Record<Table, [column: string, value: boolean]>> = {
  entity: ["secret", true],
  entityName: ["secret", true],
  entityStatus: ["secret", true],
  relationship: ["secret", true],
  era: ["secret", true],
  timelineEvent: ["secret", true],
  loreArticle: ["secret", true],
  mapLayer: ["secret", true],
  quest: ["shownToPlayers", false],
  itemType: ["showSheetOnWiki", false],
  entityFieldSchema: ["showSheetOnWiki", false],
  work: ["publishManuscript", false],
};

/** The tables whose rows readers can't open while HIDES hides them. */
const SECRET_TABLES: ReadonlySet<Table> = new Set<Table>([
  "entity",
  "entityName",
  "entityStatus",
  "relationship",
  "era",
  "timelineEvent",
  "loreArticle",
  "mapLayer",
  "quest",
]);

/** The places and layers of which each must be open for readers to see a row. */
const GATES: Partial<Record<Table, readonly string[]>> = {
  map: ["locationId"],
  mapRegion: ["layerId", "entityId"],
  mapRoute: ["layerId", "fromEntityId", "toEntityId"],
};

/** `secretIds` holds the secret entities and layers, for the GATES. */
function isHidden(
  table: Table,
  row: Row,
  secretIds: ReadonlySet<unknown> = new Set(),
): boolean {
  if (GATES[table]?.some((column) => secretIds.has(row[column]))) return true;
  if (!SECRET_TABLES.has(table)) return false;
  const [column, value] = HIDES[table]!;
  return row[column] === value;
}

/** Names that can be left out. The others get a plain name in their place. */
const OPTIONAL_NAMES: ReadonlySet<Table> = new Set<Table>([
  "scene",
  "mapRoute",
]);
/**
 * Names that no two records, or layers of a map, can have at once. Two types
 * can, but nobody could tell them apart.
 */
const UNIQUE_NAMES: ReadonlySet<Table> = new Set<Table>([
  "tag",
  "loreCategory",
  "mapLayer",
  "itemType",
]);
/** Lists of fields and of kinds, from which single ones can be left out. */
const LISTS: ReadonlySet<string> = new Set(["fieldSchema", "kinds"]);

/** What readers see of a world's dates: names of months, and labels of years. */
const calendarWords = (project: Row) => stringsOf(project, CALENDAR_WORDS);

function openWords(
  rows: readonly { table: Table; row: Row }[],
  secretIds: ReadonlySet<unknown>,
): OpenWords {
  const open = rows.filter(
    ({ table, row }) => !isHidden(table, row, secretIds),
  );
  const ofCalendar = open.flatMap(({ table, row }) =>
    table === "project" ? calendarWords(row) : [],
  );
  return {
    texts: [
      ...ofCalendar,
      ...open.flatMap(({ table, row }) =>
        stringsOf(row, OPEN_TEXTS[table] ?? []),
      ),
    ],
    names: [
      ...ofCalendar,
      ...open.flatMap(({ table, row }) =>
        stringsOf(row, [
          ...(OPEN_NAMES[table] ? [OPEN_NAMES[table]] : []),
          ...(OPEN_LABELS[table] ?? []),
        ]),
      ),
    ],
  };
}

/** Whether a value has one of these passages in it. */
function hasAny(value: unknown, passages: readonly string[]): boolean {
  return stringsOf({ value }, ["value"])
    .flatMap((text) => [text, ...sentencesOf(text)])
    .some((each) => passages.includes(each));
}

/** Changes every string in a value, those inside stored JSON included. */
function mapStrings(value: unknown, map: (text: string) => string): unknown {
  if (typeof value === "string") return map(value);
  if (Array.isArray(value)) return value.map((each) => mapStrings(each, map));
  if (value && typeof value === "object" && !(value instanceof Date)) {
    return Object.fromEntries(
      Object.entries(value).map(([key, each]) => [key, mapStrings(each, map)]),
    );
  }
  return value;
}

/** What is on a layer of a map, and hidden with it. */
const ON_LAYERS = ["mapPlacement", "mapRegion", "mapRoute"] as const;

/** The words of conditions and outcomes, which follow their story facts. */
const WORDS_OF_FACTS: Partial<Record<Table, readonly string[]>> = {
  questNode: ["onlyIf", "makesTrue"],
  questPath: ["onlyIf", "makesTrue"],
  conversationLine: ["onlyIf", "makesTrue"],
};

/** A thing or person that a grant names, by the column with its id. */
const GRANT_COLUMNS: [string, Table][] = [
  ["entityId", "entity"],
  ["loreArticleId", "loreArticle"],
  ["timelineEventId", "timelineEvent"],
  ["eraId", "era"],
  ["relationshipId", "relationship"],
  ["entityNameId", "entityName"],
  ["entityStatusId", "entityStatus"],
  ["questId", "quest"],
  ["sectionId", "textSection"],
  ["characterId", "entity"],
];

export async function planRestore(
  tx: Tx,
  projectId: string,
  moment: Pick<Moment, "after">,
  { beforeSittings, keepTexts }: RestoreDecisions,
  limits: RestoreLimits = RESTORE_LIMITS,
): Promise<RestorePlan> {
  const entries = await entriesAfter(
    tx,
    projectId,
    moment.after,
    beforeSittings,
    limits,
  );
  const earlier = await rowsAt(tx, projectId, entries);
  const planner = new Planner(tx, projectId, earlier.rows);
  await planner.start();
  await planner.keepLayersSecret();
  await planner.leaveLostPictures();
  const { exposures, unshared } = await planner.compareRecords(keepTexts);
  await planner.placeRestoredDates();
  await planner.restoreAddresses();
  await planner.planGrants(unshared);
  await planner.placeKeptDates();
  planner.dropUnchanged();
  const unexplained = [
    ...earlier.mismatches,
    ...(await planner.withoutWhatTheyNeed()),
  ];
  // One change in the history can have deleted many records.
  const { refs } = await RecordRows.of(tx, projectId, planner.changes);
  if (refs.length > limits.records) throw new MomentTooFar();
  return {
    changes: planner.changes,
    unshared,
    exposures,
    lostPictures: planner.lostPictures,
    becomesPrivate: planner.becomesPrivate,
    unexplained: eachOnce(unexplained),
    taken: eachOnce(await planner.withTakenIds()),
  };
}

function eachOnce(refs: readonly OwnerRef[]): OwnerRef[] {
  return [...new Map(refs.map((ref) => [ownerKey(ref), ref])).values()];
}

/** They aren't recorded, and no snapshot of a world holds them. */
function withoutPlainSettings(project: Row): void {
  for (const setting of PLAIN_PROJECT_SETTINGS) delete project[setting];
}

class Planner {
  readonly changes: WorldChanges = new Map();
  readonly lostPictures = new Map<string, OwnerRef>();
  becomesPrivate = false;
  /** Whether the author keeps today's calendar, for secret words in the earlier one. */
  private keepsCalendar = false;

  constructor(
    private readonly tx: Tx,
    private readonly projectId: string,
    private readonly earlier: EarlierRows,
  ) {}

  /** The rows as they were, less what isn't put back. */
  async start(): Promise<void> {
    for (const table of INSERT_ORDER) {
      const places = this.earlier.get(table);
      // Sharing isn't rolled back; see planGrants.
      if (!places || table === "knowledgeGrant") continue;
      const stored = await storedRows(
        this.tx,
        this.projectId,
        table,
        [...places.values()].map(({ key }) => key),
      );
      if (table === "project") stored.forEach(withoutPlainSettings);
      for (const [key, place] of places) {
        const before = stored.get(key) ?? null;
        const after = place.then && {
          ...(before ?? place.unknown),
          ...place.then,
        };
        if (!before && !after) continue;
        this.set(table, key, {
          before,
          after: after && this.withRules(table, before, after, place),
        });
      }
    }
  }

  /** The calendar before or after the restore. */
  private async calendar(side: "before" | "after"): Promise<StatusCalendar> {
    return calendarOf(this.tx, this.projectId, this.changes, side);
  }

  /**
   * Leaves out written dates that don't count beside their number. One can stay
   * from today where an older release recorded only the number. When the author
   * keeps today's calendar, it places all the dates that come back.
   */
  async placeRestoredDates(): Promise<void> {
    const calendar = await this.calendar("after");
    // Without months, no written date counts until there are months again.
    if (hasPlainNumbers(calendar)) return;
    for (const [table, rows] of this.changes) {
      if (!WRITTEN_DATES[table] || table === "project") continue;
      for (const change of rows.values()) {
        if (!change.after) continue;
        const was = { [table]: [change.after] };
        const placed = this.keepsCalendar ? fitDates(was, calendar) : was;
        change.after = withCountingDates(placed, calendar)[table]![0]!;
      }
    }
  }

  /**
   * Who knows what and the settings for readers stay as they are now. The
   * calendar that comes back places their dates, like those of everything else.
   */
  async placeKeptDates(): Promise<void> {
    const table = "knowledgeGrant";
    const calendar = await this.calendar("after");
    const isReplaced = placesDatesAgain(
      await this.calendar("before"),
      calendar,
    );
    const place = (of: Table, row: Row): Row =>
      hasPlainNumbers(calendar)
        ? withPlainLabels(of, row, calendar)
        : withCountingDates(fitDates({ [of]: [row] }, calendar), calendar)[
            of
          ]![0]!;
    for (const change of this.changes.get(table)?.values() ?? []) {
      // One that returns can be from the time of yet another calendar.
      if (change.after && (isReplaced || !change.before)) {
        change.after = place(table, change.after);
      }
    }
    if (!isReplaced) return;
    const dated = await rowsWhere(this.tx, table, {
      projectId: this.projectId,
      OR: [{ fromDate: { not: null } }, { fromDateWritten: { not: null } }],
    });
    for (const row of dated) {
      const key = rowKey(table, row);
      if (this.changes.get(table)?.has(key)) continue;
      this.set(table, key, { before: row, after: place(table, row) });
    }
    for (const change of this.changes.get("project")?.values() ?? []) {
      change.after = place("project", change.after!);
    }
  }

  private set(table: Table, key: string, change: RowChange): void {
    const rows: RowsByKey<RowChange> = this.changes.get(table) ?? new Map();
    rows.set(key, change);
    this.changes.set(table, rows);
  }

  private rowsOf(table: Table): RowChange[] {
    return [...(this.changes.get(table)?.values() ?? [])];
  }

  /** The row now, or for a row that is gone, as it was removed. */
  private latest(table: Table, id: string, now: Row | null): Row | null {
    return (
      now ?? this.earlier.get(table)?.get(rowKey(table, { id }))?.last ?? null
    );
  }

  private withRules(
    table: Table,
    before: Row | null,
    after: Row,
    { last }: EarlierRow,
  ): Row {
    const latest = before ?? last;
    if (table === "project") return this.projectAfter(before!, after);
    const hides = HIDES[table];
    if (hides && latest?.[hides[0]] === hides[1]) {
      after = { ...after, [hides[0]]: hides[1] };
    }
    if (table === "storyFact" && latest) {
      after = {
        ...after,
        saidNo: latest.saidNo === true || after.saidNo === true,
        formerNameKeys: formerNames(
          {
            nameKey: String(latest.nameKey),
            formerNameKeys: [
              ...(after.formerNameKeys as string[]),
              ...(latest.formerNameKeys as string[]),
            ],
          },
          String(after.nameKey),
        ),
      };
    }
    if (before) {
      for (const column of WORDS_OF_FACTS[table] ?? []) {
        if (column in before) after = { ...after, [column]: before[column] };
      }
    }
    return after;
  }

  private projectAfter(before: Row, then: Row): Row {
    const after = {
      ...before,
      ...Object.fromEntries(
        PROJECT_COLUMNS.map((column) => [column, then[column]]),
      ),
    };
    const hasCutoff =
      before.publicUntilDate !== null || before.publicUntilValue !== null;
    if (
      hasCutoff &&
      before.visibility !== "PRIVATE" &&
      after.timelineMode !== before.timelineMode
    ) {
      this.becomesPrivate = true;
      return { ...after, visibility: "PRIVATE" };
    }
    return after;
  }

  /**
   * What is on a secret layer of a map stays on it. A layer that was made
   * since, or deleted since, is kept for that.
   */
  async keepLayersSecret(): Promise<void> {
    const placed = ON_LAYERS.flatMap((table) =>
      [...(this.changes.get(table) ?? [])].flatMap(([key, change]) => {
        const latest = change.before ?? this.earlier.get(table)?.get(key)?.last;
        return change.after && latest?.layerId
          ? [{ change, layerId: String(latest.layerId) }]
          : [];
      }),
    );
    if (!placed.length) return;
    const stored = await storedRows(
      this.tx,
      this.projectId,
      "mapLayer",
      placed.map(({ layerId }) => ({ id: layerId })),
    );
    for (const { change, layerId } of placed) {
      const key = rowKey("mapLayer", { id: layerId });
      const now = stored.get(key) ?? null;
      const layer = this.latest("mapLayer", layerId, now);
      if (layer?.secret !== true) continue;
      change.after = { ...change.after, layerId };
      const planned = this.changes.get("mapLayer")?.get(key);
      const stays = planned ? planned.after !== null : now !== null;
      if (!stays) this.set("mapLayer", key, { before: now, after: layer });
    }
  }

  /**
   * An entity that gets an earlier address back is still found by the one it
   * has now, and by those it had. A current address wins over a former one.
   */
  async restoreAddresses(): Promise<void> {
    const entities = this.rowsOf("entity");
    const formers = this.changes.get("entityFormerSlug") ?? new Map();
    this.changes.delete("entityFormerSlug");
    const slugsBack = entities.flatMap(({ before, after }) =>
      after && after.slug !== before?.slug ? [String(after.slug)] : [],
    );
    if (!slugsBack.length && !formers.size && !entities.length) return;

    // Also those that were made and deleted since, which don't change.
    const gone = new Set(
      [...(this.earlier.get("entity")?.values() ?? [])].flatMap(
        ({ key, then }) => (then ? [] : [key.id]),
      ),
    );
    const current = new Set(slugsBack);
    // By slug: the row to have, in the order of who may take it.
    const wanted = new Map<string, Row>();
    const want = (row: Row) => {
      const slug = String(row.slug);
      if (current.has(slug) || wanted.has(slug) || gone.has(row.entityId))
        return;
      wanted.set(slug, row);
    };
    const now = new Map<unknown, Row>();
    const notice = (rows: Row[]) => rows.forEach((row) => now.set(row.id, row));
    const changedIds = entities.flatMap(({ before }) =>
      before ? [String(before.id)] : [],
    );
    for (const ids of inBatches(changedIds)) {
      notice(
        await rowsWhere(this.tx, "entityFormerSlug", {
          projectId: this.projectId,
          entityId: { in: ids },
        }),
      );
    }
    const renamed = entities.flatMap(({ before, after }) =>
      before && after && before.slug !== after.slug ? [before] : [],
    );
    const slugs = [
      ...slugsBack,
      ...renamed.map(({ slug }) => String(slug)),
      ...[...formers.values()].flatMap(({ after }: RowChange) =>
        after ? [String(after.slug)] : [],
      ),
    ];
    for (const batch of inBatches([...new Set(slugs)])) {
      notice(
        await rowsWhere(this.tx, "entityFormerSlug", {
          projectId: this.projectId,
          slug: { in: batch },
        }),
      );
    }
    for (const row of renamed) {
      want({
        id: randomUUID(),
        projectId: this.projectId,
        slug: row.slug,
        entityId: row.id,
        name: row.name,
        createdAt: new Date().toISOString(),
      });
    }
    for (const row of now.values()) want(row);
    for (const { after } of formers.values()) if (after) want(after);

    const ids = new Set([...wanted.values()].map(({ id }) => id));
    for (const row of now.values()) {
      if (!ids.has(row.id)) this.setFormer({ before: row, after: null });
    }
    for (const row of wanted.values()) {
      const before = now.get(row.id) ?? null;
      if (before !== row) this.setFormer({ before, after: row });
    }
  }

  private setFormer(change: RowChange): void {
    const row = (change.before ?? change.after)!;
    this.set("entityFormerSlug", rowKey("entityFormerSlug", row), change);
  }

  /** Leaves out pictures whose file was removed for good. */
  async leaveLostPictures(): Promise<void> {
    const users = (["entityImage", "map"] as const).flatMap((table) =>
      this.rowsOf(table).flatMap((change) =>
        change.after?.imageId && change.after.imageId !== change.before?.imageId
          ? [{ table, change }]
          : [],
      ),
    );
    const kept = new Set<string>();
    const wanted = users.map(({ change }) => String(change.after!.imageId));
    for (const ids of inBatches([...new Set(wanted)])) {
      const found = await this.tx.image.findMany({
        where: { projectId: this.projectId, id: { in: ids } },
        select: { id: true },
      });
      for (const { id } of found) kept.add(id);
    }
    for (const { table, change } of users) {
      const after = change.after!;
      if (kept.has(String(after.imageId))) continue;
      const ref: OwnerRef =
        table === "map"
          ? { model: "Map", targetId: String(after.id) }
          : { model: "Entity", targetId: String(after.entityId) };
      this.lostPictures.set(ownerKey(ref), ref);
      if (table === "map") {
        change.after = { ...after, imageId: change.before?.imageId ?? null };
      } else {
        // Its key holds the picture, so the gallery has no such row now.
        this.changes.get(table)!.delete(rowKey(table, after));
      }
    }
  }

  /**
   * Compares each record with what it was: which of its secrets nobody may
   * know afterwards, and which words of today's secrets it would show.
   */
  async compareRecords(
    keepTexts: ReadonlySet<string>,
  ): Promise<{ exposures: Exposure[]; unshared: UnsharedThing[] }> {
    const { back: renames, kept } = this.renames(keepTexts);
    const unsharing = await WorldUnsharing.start(
      this.tx,
      this.projectId,
      renames.map(({ model, from, to }) => ({ id: "", model, from, to })),
    );
    const exposures: Exposure[] = [];
    const relink = keepTexts.size
      ? await this.linksTo(renames)
      : (text: string) => text;
    const owned = await RecordRows.of(this.tx, this.projectId, this.changes);
    await this.findSecretIds();
    const shown = await this.wordsShown(owned);
    if (kept.length) this.relinkRestored(await this.linksTo(kept));
    let historyBytes = 0;
    for (const { change } of owned.placedAgain) {
      historyBytes += Buffer.byteLength(JSON.stringify(change.before));
    }
    for await (const records of owned.now()) {
      for (const { ref, rows: now } of records) {
        historyBytes += this.historyBytesOf(ref, owned, now);
        if (historyBytes > UNDO_LIMITS.bytes) throw new MomentTooFar();
        const passages = shown.get(ownerKey(ref));
        if (passages) {
          const comesBack = owned.headingOf(ref) === "back";
          exposures.push({ record: ref, passages, comesBack });
          if (keepTexts.has(ownerKey(ref))) {
            if (comesBack) await this.bringBackHidden(ref, owned, passages);
            else await this.keepTexts(ref, owned, now, passages, relink);
          }
        }
        const then = owned.overlay(ref, now, "after");
        if (!then[MAIN_TABLE[ref.model]]?.length) continue;
        unsharing.add({ ...ref, now, then } satisfies ChangedRecord);
      }
    }
    if (keepTexts.size) this.fitKinds();
    return { exposures, unshared: await unsharing.result(this.tx) };
  }

  /**
   * What is secret after the restore, when maps changed since the moment: see
   * GATES. A map that was made and deleted since is only among the earlier rows.
   */
  private async findSecretIds(): Promise<void> {
    const changed = new Set([...this.changes.keys(), ...this.earlier.keys()]);
    if (!Object.keys(GATES).some((table) => changed.has(table as Table))) {
      return;
    }
    const where = { projectId: this.projectId, secret: true };
    const select = { id: true };
    const stored = [
      ...(await this.tx.entity.findMany({ where, select })),
      ...(await this.tx.mapLayer.findMany({ where, select })),
    ];
    const planned = (["entity", "mapLayer"] as const).flatMap((table) =>
      this.rowsOf(table).flatMap(({ after }) =>
        after && isHidden(table, after) ? [after] : [],
      ),
    );
    this.secretIds = new Set([...stored, ...planned].map(({ id }) => id));
    const gone = (["entity", "mapLayer"] as const).flatMap((table) =>
      [...(this.earlier.get(table)?.values() ?? [])].flatMap(({ last }) =>
        last && isHidden(table, last) ? [last.id] : [],
      ),
    );
    this.onceSecretIds = new Set([...this.secretIds, ...gone]);
  }
  private secretIds: ReadonlySet<unknown> = new Set();
  /** With those that were secret when they were deleted. */
  private onceSecretIds: ReadonlySet<unknown> = new Set();

  /** Whether readers would find one of these passages in a row. */
  private showsAny(
    table: Table,
    row: Row | null,
    passages: readonly string[],
  ): boolean {
    if (!row) return false;
    const { names, texts } = openWords([{ table, row }], this.secretIds);
    return hasAny([...names, ...texts], passages);
  }

  /**
   * Takes a kind that its type doesn't have afterwards off an entity: the
   * author can choose today's kinds for one of them and the earlier for another.
   */
  private fitKinds(): void {
    for (const { after: schema } of this.rowsOf("entityFieldSchema")) {
      const kinds = (schema?.kinds ?? []) as unknown[];
      for (const change of schema ? this.rowsOf("entity") : []) {
        const { after } = change;
        if (after?.type !== schema!.entityType || after?.kind == null) continue;
        if (!kinds.includes(after.kind)) {
          change.after = { ...after, kind: null };
        }
      }
    }
  }

  /**
   * About how much history the restore writes for a record, and rather too
   * little: its own row before and after, and each other row that changes.
   * Undoing the restore has to read it all. What is too much is refused with
   * the preview; assertUndoFits measures it exactly once it is written.
   */
  private historyBytesOf(
    ref: OwnerRef,
    owned: RecordRows,
    now: TableRows,
  ): number {
    const changes = owned
      .changesOf(ref)
      .filter(({ change }) => !sameRow(change.before, change.after));
    if (!changes.length) return 0;
    const main = MAIN_TABLE[ref.model];
    const changed = changes.find(({ table }) => table === main)?.change;
    const row = now[main]?.[0] ?? null;
    const sizeOf = (each: Row | null) =>
      each ? Buffer.byteLength(JSON.stringify(each)) : 0;
    return changes.reduce(
      (sum, { table, change }) =>
        table === main
          ? sum
          : sum + sizeOf(change.before) + sizeOf(change.after),
      sizeOf(row) + sizeOf(changed ? changed.after : row),
    );
  }

  /**
   * The changed names by which links find records: those that come back, and
   * those that stay as they are now because the author chose so, each as the
   * change that a text needs to follow it.
   */
  private renames(
    keepTexts: ReadonlySet<string>,
  ): Record<"back" | "kept", (RenameEntry & { name: string })[]> {
    const back: (RenameEntry & { name: string })[] = [];
    const kept: (RenameEntry & { name: string })[] = [];
    for (const [model, table] of Object.entries(MAIN_TABLE) as [
      LedgerModel,
      Table,
    ][]) {
      if (!isRenameableModel(model)) continue;
      const column = NAME_SOURCE[table]![1];
      for (const { before, after } of this.rowsOf(table)) {
        if (!before?.[column] || !after?.[column]) continue;
        const now = String(before[column]);
        const then = String(after[column]);
        const [from, to] = [referenceKey(now), referenceKey(then)];
        if (from === to) continue;
        if (keepTexts.has(ownerKey({ model, targetId: String(before.id) }))) {
          kept.push({ id: "", model, from: to, to: from, name: now });
        } else {
          back.push({ id: "", model, from, to, name: then });
        }
      }
    }
    return { back, kept };
  }

  /** Makes restored links point at the names that stay. */
  private relinkRestored(relink: (text: string) => string): void {
    for (const rows of this.changes.values()) {
      for (const change of rows.values()) {
        if (change.after && change.after !== change.before) {
          change.after = mapStrings(change.after, relink) as Row;
        }
      }
    }
  }

  /** Makes the links of a text that stays point at the names that come back. */
  private async linksTo(
    renames: readonly (RenameEntry & { name: string })[],
  ): Promise<(text: string) => string> {
    if (!renames.length) return (text) => text;
    const prefixes = await loadPrefixes(this.tx, this.projectId);
    const names = new Map(
      renames.map(({ model, from, name }) => [
        `${model === "ItemType" ? "type" : "record"}:${from}`,
        name,
      ]),
    );
    return (text) =>
      text.replace(LINK, (link: string, target: string, shown = "") => {
        const { key } = interpret(target, prefixes);
        const { prefix, name } = splitTarget(target);
        const type =
          prefix && (names.get(`type:${referenceKey(prefix)}`) ?? prefix);
        const record = names.get(`record:${key}`) ?? name;
        return type === prefix && record === name
          ? link
          : `[[${type ? `${type}:` : ""}${record}${shown}]]`;
      });
  }

  /** The words, by ownerKey, that a record would show and that are secret now. */
  private async wordsShown(owned: RecordRows): Promise<Map<string, string[]>> {
    const words = function* (this: Planner): Generator<RecordWords> {
      for (const ref of owned.refs) {
        const table = MAIN_TABLE[ref.model];
        const changes = owned.changesOf(ref);
        const main = changes.find((each) => each.table === table)?.change;
        if (
          main &&
          (!main.after || isHidden(table, main.after, this.secretIds))
        ) {
          continue;
        }
        const rowsOf = (side: "before" | "after") =>
          changes.flatMap(({ table: of, change }) =>
            change[side] ? [{ table: of, row: change[side] }] : [],
          );
        yield {
          key: ownerKey(ref),
          recordId: ref.targetId,
          now: openWords(rowsOf("before"), this.secretIds),
          then: openWords(rowsOf("after"), this.secretIds),
        };
      }
    }.bind(this);
    const found = await wordsNowSecret(this.tx, this.projectId, words, () =>
      this.removedSecrets(),
    );
    // A record that is secret and has only parts that change.
    const unsure = grouped(
      owned.refs.filter(
        (ref) =>
          found.has(ownerKey(ref)) &&
          (SECRET_TABLES.has(MAIN_TABLE[ref.model]) ||
            GATES[MAIN_TABLE[ref.model]]) &&
          !owned
            .changesOf(ref)
            .some(({ table }) => table === MAIN_TABLE[ref.model]),
      ),
      ({ model }) => model,
    );
    for (const [model, refs] of unsure) {
      const table = MAIN_TABLE[model];
      const stored = await storedRows(
        this.tx,
        this.projectId,
        table,
        refs.map(({ targetId }) => ({ id: targetId })),
      );
      for (const row of stored.values()) {
        if (!isHidden(table, row, this.secretIds)) continue;
        found.delete(ownerKey({ model, targetId: String(row.id) }));
      }
    }
    return found;
  }

  /** The secret texts that the world had since the moment and hasn't now. */
  private *removedSecrets(): Generator<SecretText> {
    for (const [table, places] of this.earlier) {
      const inOwn = AUTHORS_TEXTS[table] ?? [];
      const isSection = table === "textSection";
      const canHide = SECRET_TABLES.has(table) || GATES[table];
      if (!isSection && !inOwn.length && !canHide) continue;
      for (const [key, { last }] of places) {
        if (!last || this.changes.get(table)?.get(key)?.before) continue;
        const hidden = isHidden(table, last, this.onceSecretIds);
        const recordId = String(
          isSection
            ? (last.entityId ?? last.loreArticleId ?? last.timelineEventId)
            : (last.entityId ?? last.mapId ?? last.id),
        );
        const texts = [
          ...inOwn,
          ...(isSection ? ["body"] : []),
          ...(hidden ? (OPEN_TEXTS[table] ?? []) : []),
        ];
        for (const text of stringsOf(last, texts)) {
          yield { recordId, isName: false, text };
        }
        const name = hidden ? OPEN_NAMES[table] : undefined;
        for (const text of name ? stringsOf(last, [name]) : []) {
          yield { recordId, isName: true, text };
        }
      }
    }
  }

  /** Secret sections that the record had since the moment and hasn't now. */
  private removedSections(targetId: string): Row[] {
    this.sectionsGone ??= grouped(
      [...(this.earlier.get("textSection") ?? [])].flatMap(([key, { last }]) =>
        last && !this.changes.get("textSection")?.get(key)?.before
          ? [last]
          : [],
      ),
      (row) => String(row.entityId ?? row.loreArticleId ?? row.timelineEventId),
    );
    return this.sectionsGone.get(targetId) ?? [];
  }
  private sectionsGone: Map<string, Row[]> | undefined;

  /**
   * Leaves a record that returns secret, or without its open texts and the
   * parts that have these words, or a tree without the level lines that do.
   */
  private async bringBackHidden(
    ref: OwnerRef,
    owned: RecordRows,
    passages: readonly string[],
  ): Promise<void> {
    if (ref.model === "TreeLayout") {
      for (const { table, change } of owned.changesOf(ref)) {
        if (
          table === "treeLevel" &&
          this.showsAny(table, change.after, passages)
        ) {
          // dropUnchanged takes it out of the plan.
          change.after = null;
        }
      }
      return;
    }
    const main = MAIN_TABLE[ref.model];
    for (const { table, change } of owned.changesOf(ref)) {
      if (table === main) {
        change.after = await this.withoutWords(table, change.after!, passages);
      } else if (
        // All of a secret record is hidden with it.
        !SECRET_TABLES.has(main) &&
        this.showsAny(table, change.after, passages)
      ) {
        change.after = await this.withoutWords(table, change.after!, passages);
      }
    }
  }

  /**
   * A row that returns so that readers don't find these passages in it: secret
   * where it can be, and otherwise without its open texts. A name that has to
   * be there becomes a plain one, such as "Chapter", with an address to match.
   */
  private async withoutWords(
    table: Table,
    after: Row,
    passages: readonly string[],
  ): Promise<Row> {
    if (SECRET_TABLES.has(table)) {
      const [column, value] = HIDES[table]!;
      return { ...after, [column]: value };
    }
    const name = OPEN_NAMES[table];
    const out = { ...after };
    for (const column of OPEN_TEXTS[table] ?? []) {
      if (column === name) continue;
      out[column] = LISTS.has(column)
        ? (after[column] as unknown[]).filter((each) => !hasAny(each, passages))
        : null;
    }
    if (!name || !hasAny(after[name], passages)) return out;
    if (OPTIONAL_NAMES.has(table)) return { ...out, [name]: null };
    const plain = plainName(table);
    out[name] = UNIQUE_NAMES.has(table)
      ? await this.freeValue(table, name, plain, after)
      : plain;
    if ("slug" in after) {
      out.slug = await this.freeValue(table, "slug", slugify(plain), after);
    }
    return out;
  }

  /**
   * Leaves the name and the texts of a record, with their sections, as they
   * are now. A part that returns with secret words, or that readers can't see
   * now, returns without them (see withoutWords). So does a status, which would
   * say something else than the restored dates if it stayed. A tree stays as it
   * is, because its level lines have to rise together.
   */
  private async keepTexts(
    { model, targetId }: OwnerRef,
    owned: RecordRows,
    now: TableRows,
    passages: readonly string[],
    relink: (text: string) => string,
  ): Promise<void> {
    if (model === "TreeLayout") {
      this.keepTree(targetId, owned);
      return;
    }
    for (const { table, change } of owned.changesOf({ model, targetId })) {
      const name = OPEN_NAMES[table];
      const texts = OPEN_TEXTS[table] ?? [];
      const columns = [...texts, ...(name ? [name] : [])].filter(
        (column) => column !== "status",
      );
      const { before, after } = change;
      if (!after || !(texts.length || name)) continue;
      const stays =
        before &&
        table !== "entityStatus" &&
        !(GATES[table] && isHidden(table, before, this.secretIds));
      if (stays) {
        const keepsCalendar =
          table === "project" &&
          calendarWords(after).some((words) => passages.includes(words));
        if (keepsCalendar) {
          this.keepsCalendar = true;
          // The story cutoff keeps its day with it.
          this.becomesPrivate = false;
          columns.push(...CALENDAR_COLUMNS, "visibility");
        }
        const keeps = Object.fromEntries(
          columns.map((column) => [
            column,
            column === name || CALENDAR_COLUMNS.includes(column)
              ? before[column]
              : mapStrings(before[column], relink),
          ]),
        );
        if (name && UNIQUE_NAMES.has(table)) {
          const kept = String(before[name]);
          keeps[name] = await this.freeValue(table, name, kept, before);
        }
        if (name && "slug" in before) {
          const kept = String(before.slug);
          keeps.slug = await this.freeValue(table, "slug", kept, before);
        }
        if (texts.includes("status") && hasAny(after.status, passages)) {
          keeps.status = null;
        }
        change.after = { ...after, ...keeps };
        continue;
      }
      if (!this.showsAny(table, after, passages)) continue;
      change.after = await this.withoutWords(table, after, passages);
    }
    if (isSectionModel(model)) {
      this.keepSections({ model, targetId }, owned, now, relink);
    }
  }

  /** Leaves a tree as it is now, but without the cards of records that go away. */
  private keepTree(targetId: string, owned: RecordRows): void {
    const entities = new Set(this.goneIds("entity"));
    for (const { table, change } of owned.changesOf({
      model: "TreeLayout",
      targetId,
    })) {
      const goesAway =
        table === "treePlace" && entities.has(String(change.before?.entityId));
      // dropUnchanged takes it out of the plan.
      if (!goesAway) change.after = change.before;
    }
  }

  /**
   * The name or slug for a row, with a number behind it when another row has
   * the same one after the restore.
   */
  private async freeValue(
    table: Table,
    column: string,
    wanted: string,
    row: Row,
  ): Promise<string> {
    // Two tags can differ in their capitals alone.
    const fold = (value: unknown) =>
      table === "tag" ? String(value) : String(value).toLowerCase();
    const others = this.rowsOf(table).flatMap(({ after }) =>
      after && after.id !== row.id && after.mapId === row.mapId
        ? [after[column]]
        : [],
    );
    const isPlanned = (value: string) =>
      others.some((other) => fold(other) === fold(value));
    // It is the row's own now, so no row that stays as it is has it.
    if (row[column] === wanted && !isPlanned(wanted)) return wanted;
    const stored = await columnById(
      this.tx,
      table,
      column,
      row.mapId ? { mapId: row.mapId } : { projectId: this.projectId },
    );
    for (const { before } of this.rowsOf(table)) {
      if (before) stored.delete(String(before.id));
    }
    others.push(...stored.values());
    const separator = column === "slug" ? "-" : " ";
    for (let number = 1; ; number += 1) {
      const value = number === 1 ? wanted : `${wanted}${separator}${number}`;
      if (!isPlanned(value)) return value;
    }
  }

  /** Leaves the texts that can hold sections, and the sections, as they are. */
  private keepSections(
    { model, targetId }: { model: SectionModel; targetId: string },
    owned: RecordRows,
    now: TableRows,
    relink: (text: string) => string,
  ): void {
    const ref = { model, targetId };
    const table = MAIN_TABLE[model];
    const main = owned.changesOf(ref).find((each) => each.table === table);
    if (!main) return;
    const latest = this.latest(table, targetId, main.change.before)!;
    const fields = sectionFieldsOf(model);
    main.change.after = {
      ...main.change.after,
      ...Object.fromEntries(
        fields.map((field) => {
          const text = latest[field] as string | null;
          return [field, text && relink(text)];
        }),
      ),
    };
    const marked = new Set(
      fields.flatMap((field) => markerIds(latest[field] as string | null)),
    );
    const stored = grouped(now.textSection ?? [], ({ id }) => id);
    const known = new Map<string, Row | null>([
      ...this.removedSections(targetId).map(
        (row) =>
          [String(row.id), marked.has(String(row.id)) ? row : null] as const,
      ),
      ...(now.textSection ?? []).map((row) => [String(row.id), row] as const),
    ]);
    const planned = owned
      .changesOf(ref)
      .flatMap((each) => (each.table === "textSection" ? [each.change] : []))
      .map(({ before, after }) => String((before ?? after)!.id));
    for (const id of new Set([...known.keys(), ...planned])) {
      const section = known.get(id) ?? null;
      const change = {
        before: stored.get(id)?.[0] ?? null,
        after: section && { ...section, body: relink(String(section.body)) },
      };
      const key = rowKey("textSection", { id });
      this.set("textSection", key, change);
      owned.replace(ref, { table: "textSection", key, change });
    }
  }

  private goneIds(table: Table): string[] {
    return this.rowsOf(table).flatMap(({ before, after }) =>
      before && !after ? [String(before.id)] : [],
    );
  }

  /**
   * Who knows what stays as it is now, except for grants about or for what
   * goes away, those of `unshared`, and what a character knew who comes back.
   */
  async planGrants(unshared: readonly UnsharedThing[]): Promise<void> {
    const table = "knowledgeGrant";
    const remove = async (column: string, all: readonly string[]) => {
      for (const ids of inBatches(all)) {
        const grants = await rowsWhere(this.tx, table, {
          projectId: this.projectId,
          [column]: { in: ids },
        });
        for (const row of grants) {
          this.set(table, rowKey(table, row), { before: row, after: null });
        }
      }
    };
    for (const [column, target] of GRANT_COLUMNS) {
      await remove(column, this.goneIds(target));
    }
    const keys = grouped(unshared, ({ key }) => key.split(":")[0]!);
    for (const [column, things] of keys) {
      await remove(
        column,
        things.map(({ key }) => key.slice(column.length + 1)),
      );
    }

    await this.copyDatesOfEvents();
    await this.returnWhatCharactersKnew(
      new Set(unshared.map(({ key }) => key)),
    );
  }

  /** What holds from an event that goes away holds from its date instead. */
  private async copyDatesOfEvents(): Promise<void> {
    const events = new Map(
      this.rowsOf("timelineEvent").flatMap(({ before, after }) =>
        before && !after ? [[String(before.id), before]] : [],
      ),
    );
    if (!events.size) return;
    for (const table of ["knowledgeGrant", "project"] as const) {
      const [link] = EVENT_LINKS[table]!;
      const { field, detached } = link!;
      for (const ids of inBatches([...events.keys()])) {
        const rows = await rowsWhere(this.tx, table, {
          [field]: { in: ids },
          ...(table === "project"
            ? { id: this.projectId }
            : { projectId: this.projectId }),
        });
        for (const row of rows) {
          if (table === "project") withoutPlainSettings(row);
          const key = rowKey(table, row);
          const planned = this.changes.get(table)?.get(key);
          if (planned && !planned.after) continue;
          const event = events.get(String(row[field]))!;
          this.set(table, key, {
            before: planned?.before ?? row,
            after: {
              ...(planned?.after ?? row),
              ...copiedDates(event, link!),
              [field]: null,
              ...(detached && { [detached]: event.id }),
            },
          });
        }
      }
    }
  }

  private async returnWhatCharactersKnew(
    unshared: ReadonlySet<string>,
  ): Promise<void> {
    const removals = new Map(
      [...(this.earlier.get("entity") ?? [])].flatMap(
        ([key, { lastOperation }]) => {
          const change = this.changes.get("entity")?.get(key);
          return change && !change.before && change.after
            ? [[change.after.id, lastOperation] as const]
            : [];
        },
      ),
    );
    if (!removals.size) return;
    const candidates = [...(this.earlier.get("knowledgeGrant") ?? [])].filter(
      ([, { then, last, lastOperation }]) =>
        then &&
        last?.characterId &&
        removals.get(last.characterId) === lastOperation,
    );
    const present = await storedRows(
      this.tx,
      this.projectId,
      "knowledgeGrant",
      candidates.map(([, { key }]) => key),
    );
    for (const [key, { last }] of candidates) {
      const grant = last!;
      if (present.has(key)) continue;
      const subject = GRANT_COLUMNS.find(
        ([column]) => column !== "characterId" && grant[column] != null,
      )!;
      const [column, table] = subject;
      if (unshared.has(`${column}:${String(grant[column])}`)) continue;
      const needs: [Table, unknown][] = [
        [table, grant[column]],
        ["timelineEvent", grant.fromEventId],
      ];
      let allExist = true;
      for (const [of, id] of needs) {
        allExist &&= id == null || (await this.exists(of, String(id)));
      }
      if (allExist) {
        this.set("knowledgeGrant", key, { before: null, after: grant });
      }
    }
  }

  private async exists(table: Table, id: string): Promise<boolean> {
    const key = rowKey(table, { id });
    const planned = this.changes.get(table)?.get(key);
    if (planned) return planned.after !== null;
    return (await storedRows(this.tx, this.projectId, table, [{ id }])).has(
      key,
    );
  }

  dropUnchanged(): void {
    for (const [table, rows] of this.changes) {
      for (const [key, { before, after }] of rows) {
        if (sameRow(before, after)) rows.delete(key);
      }
      if (!rows.size) this.changes.delete(table);
    }
  }

  /**
   * The records that couldn't be written, or that something would be lost of:
   * a row without all its columns, one that refers to a row that won't exist,
   * and one that isn't in the plan and refers to a row that goes away.
   */
  async withoutWhatTheyNeed(): Promise<OwnerRef[]> {
    const rows: { table: Table; row: Row }[] = [];
    for (const [table, changes] of this.changes) {
      const needed = [...columnsOf(table)].filter(
        (column) => !["projectId", "createdAt", "updatedAt"].includes(column),
      );
      for (const { before, after } of changes.values()) {
        if (!before && needed.some((column) => after![column] === undefined)) {
          rows.push({ table, row: after! });
        }
      }
    }
    for (const table of INSERT_ORDER) {
      for (const [column, target, targetKey] of FOREIGN_KEYS[table] ?? []) {
        if (target === "image") continue;
        const named = this.rowsOf(table).flatMap(({ before, after }) =>
          after?.[column] != null && after[column] !== before?.[column]
            ? [after]
            : [],
        );
        const missing = await this.missing(
          target,
          targetKey,
          named.map((row) => String(row[column])),
        );
        for (const row of named) {
          if (missing.has(String(row[column]))) rows.push({ table, row });
        }
        const gone = this.rowsOf(target).flatMap(({ before, after }) =>
          before && !after ? [String(before[targetKey])] : [],
        );
        for (const ids of inBatches(gone)) {
          const left = await rowsWhere(this.tx, table, {
            ...ofWorld(table, this.projectId),
            [column]: { in: ids },
          });
          for (const row of left) {
            const planned = this.changes.get(table)?.get(rowKey(table, row));
            const after = planned ? planned.after : row;
            if (after?.[column] === row[column]) rows.push({ table, row });
          }
        }
      }
    }
    const parts = await PartLookup.of(
      this.tx,
      this.projectId,
      this.changes,
      rows,
    );
    return rows.map(({ table, row }) => ownerOf(table, row, parts.find));
  }

  /** The records with a row to insert whose id a row of another world has. */
  async withTakenIds(): Promise<OwnerRef[]> {
    const rows: { table: Table; row: Row }[] = [];
    for (const table of CLIENT_ID_TABLES) {
      const added = new Map(
        this.rowsOf(table).flatMap(({ before, after }) =>
          !before && after ? [[String(after.id), after] as const] : [],
        ),
      );
      for (const ids of inBatches([...added.keys()])) {
        const taken = await rowsWhere(this.tx, table, {
          id: { in: ids },
          projectId: { not: this.projectId },
        });
        for (const { id } of taken) {
          rows.push({ table, row: added.get(String(id))! });
        }
      }
    }
    const parts = await PartLookup.of(
      this.tx,
      this.projectId,
      this.changes,
      rows,
    );
    return rows.map(({ table, row }) => ownerOf(table, row, parts.find));
  }

  private async missing(
    table: Table,
    key: string,
    ids: readonly string[],
  ): Promise<Set<string>> {
    const planned = new Map(
      this.rowsOf(table).map(({ before, after }) => [
        String((after ?? before)![key]),
        after !== null,
      ]),
    );
    const missing = new Set(ids.filter((id) => planned.get(id) !== true));
    const unknown = [...missing].filter((id) => !planned.has(id));
    for (const batch of inBatches(unknown)) {
      for (const row of await rowsWhere(this.tx, table, {
        ...ofWorld(table, this.projectId),
        [key]: { in: batch },
      })) {
        missing.delete(String(row[key]));
      }
    }
    return missing;
  }
}

/** Finds the card, path, line, section, name, or status that a row is part of. */
class PartLookup {
  private constructor(
    private readonly changes: WorldChanges,
    private readonly stored: ReadonlyMap<Table, RowsByKey<Row>>,
  ) {}

  static async of(
    tx: Tx,
    projectId: string,
    changes: WorldChanges,
    rows: Iterable<{ table: Table; row: Row }>,
  ): Promise<PartLookup> {
    const wanted = new Map<Table, Row[]>();
    for (const { table, row } of rows) {
      for (const [part, id] of partsNamedBy(table, row)) {
        if (changes.get(part)?.has(rowKey(part, { id }))) continue;
        const ids = wanted.get(part);
        if (ids) ids.push({ id });
        else wanted.set(part, [{ id }]);
      }
    }
    const stored = new Map<Table, RowsByKey<Row>>();
    for (const [part, ids] of wanted) {
      stored.set(part, await storedRows(tx, projectId, part, ids));
    }
    return new PartLookup(changes, stored);
  }

  find = (table: Table, id: string): Row | undefined => {
    const key = rowKey(table, { id });
    const change = this.changes.get(table)?.get(key);
    return change?.before ?? change?.after ?? this.stored.get(table)?.get(key);
  };
}

interface OwnedChange {
  table: Table;
  key: string;
  change: RowChange;
}

/**
 * Whether only the calendar that comes back changes a row: its dates read the
 * same, and are at another place or have another label. That is part of the
 * change of the calendar, and none of the record.
 */
function isPlacedAgain(table: Table, { before, after }: RowChange): boolean {
  const dates = WRITTEN_DATES[table];
  if (!dates || table === "project" || !before || !after) return false;
  const changed = new Set(changedColumns(before, after));
  if (!changed.size) return false;
  for (const { date, value, written } of dates) {
    const columns = [date, value, written].filter((column) => column !== null);
    if (!columns.some((column) => changed.has(column))) continue;
    const [was, is] = [before, after].map((row) =>
      dayWritten(row[written] ?? (date && row[date])),
    );
    if (was === null || was !== is) return false;
    columns.forEach((column) => changed.delete(column));
  }
  return !changed.size;
}

/** A row whose dates are labeled by their numbers alone. */
function withPlainLabels(
  table: Table,
  row: Row,
  { labels }: StatusCalendar,
): Row {
  const out = { ...row };
  for (const { date, value } of WRITTEN_DATES[table] ?? []) {
    if (date && row[date] !== null && typeof row[value] === "number") {
      out[date] = customDateLabel(row[value], labels);
    }
  }
  return out;
}

/** A date as months write it, whichever calendar wrote it; null for a number. */
function dayWritten(text: unknown): string | null {
  if (typeof text !== "string") return null;
  const day = readIso(text);
  if (day) return writtenText(day);
  return /^-?\d+(\/|$)/.test(text) ? text : null;
}

/** The changed rows of a restore by the record they are part of. */
export class RecordRows {
  private constructor(
    private readonly tx: Tx,
    private readonly projectId: string,
    private readonly owned: ReadonlyMap<
      string,
      { ref: OwnerRef; changes: OwnedChange[] }
    >,
    /** Rows that change with the calendar alone; see isPlacedAgain. */
    readonly placedAgain: readonly OwnedChange[],
  ) {}

  static async of(
    tx: Tx,
    projectId: string,
    changes: WorldChanges,
  ): Promise<RecordRows> {
    function* rows(): Generator<{ table: Table; row: Row }> {
      for (const [table, of] of changes) {
        for (const { before, after } of of.values()) {
          yield { table, row: (before ?? after)! };
        }
      }
    }
    const parts = await PartLookup.of(tx, projectId, changes, rows());
    const owned = new Map<string, { ref: OwnerRef; changes: OwnedChange[] }>();
    const placedAgain: OwnedChange[] = [];
    for (const [table, of] of changes) {
      for (const [key, change] of of) {
        if (isPlacedAgain(table, change)) {
          placedAgain.push({ table, key, change });
          continue;
        }
        const ref = ownerOf(
          table,
          (change.before ?? change.after)!,
          parts.find,
        );
        const at = ownerKey(ref);
        const record = owned.get(at) ?? { ref, changes: [] };
        record.changes.push({ table, key, change });
        owned.set(at, record);
      }
    }
    return new RecordRows(tx, projectId, owned, placedAgain);
  }

  get refs(): OwnerRef[] {
    return [...this.owned.values()].map(({ ref }) => ref);
  }

  changesOf(ref: OwnerRef): readonly OwnedChange[] {
    return this.owned.get(ownerKey(ref))?.changes ?? [];
  }

  /** Plans another change of a row of the record. */
  replace(ref: OwnerRef, planned: OwnedChange): void {
    const { changes } = this.owned.get(ownerKey(ref))!;
    const at = changes.findIndex(
      ({ table, key }) => table === planned.table && key === planned.key,
    );
    if (at < 0) changes.push(planned);
    else changes[at] = planned;
  }

  /** The records as they are stored, some at a time. */
  async *now(): AsyncGenerator<
    { ref: OwnerRef; rows: TableRows; snapshot: RecordSnapshot | null }[]
  > {
    for (const refs of inRewriteBatches(this.refs)) {
      const snapshots = await captureRecords(
        this.tx,
        refs.map((ref) => ({ ...ref, projectId: this.projectId })),
      );
      yield refs.map((ref, index) => {
        const snapshot = snapshots[index] ?? null;
        return { ref, rows: snapshot?.rows ?? {}, snapshot };
      });
    }
  }

  /**
   * The rows of the record's snapshot with its changes made ("after") or taken
   * back. No snapshot holds former addresses; see addressesOf.
   */
  overlay(ref: OwnerRef, rows: TableRows, side: "before" | "after"): TableRows {
    const changed = grouped(this.changesOf(ref), ({ table }) => table);
    const out: TableRows = { ...rows };
    for (const [table, changes] of changed) {
      if (table === "entityFormerSlug") continue;
      const byKey = new Map(
        (rows[table] ?? []).map((row) => [rowKey(table, row), row]),
      );
      for (const { key, change } of changes) {
        const row = change[side];
        if (row) byKey.set(key, row);
        else byKey.delete(key);
      }
      out[table] = [...byKey.values()];
    }
    return out;
  }

  /**
   * overlay for a snapshot, which reads dates by the calendar of its side: rows
   * that only the calendar changes are as that calendar places them.
   */
  snapshotRows(
    ref: OwnerRef,
    rows: TableRows,
    side: "before" | "after",
  ): TableRows {
    this.placedByKey ??= new Map(
      this.placedAgain.map(({ table, key, change }) => [
        partKey(table, key),
        change,
      ]),
    );
    const placed = this.placedByKey;
    const out = this.overlay(ref, rows, side);
    if (!placed.size) return out;
    return Object.fromEntries(
      (Object.entries(out) as [Table, Row[]][]).map(([table, list]) => [
        table,
        list.map(
          (row) =>
            placed.get(partKey(table, rowKey(table, row)))?.[side] ?? row,
        ),
      ]),
    );
  }
  private placedByKey: ReadonlyMap<string, RowChange> | undefined;

  headingOf(ref: OwnerRef): RestoreHeading {
    const table = MAIN_TABLE[ref.model];
    const changes = this.changesOf(ref);
    const main = changes.find((each) => each.table === table)?.change;
    if (main && !main.before) return "back";
    if (main && !main.after) return "away";
    return isOnlyMoved(changes) ? "moved" : "changed";
  }

  /** Whether the record exists on that side of the restore. */
  isThere(ref: OwnerRef, rows: TableRows): boolean {
    return Boolean(rows[MAIN_TABLE[ref.model]]?.length);
  }

  /** The former addresses of an entity that change; no snapshot holds them. */
  addressesOf(ref: OwnerRef): RowChange[] {
    return this.changesOf(ref).flatMap(({ table, change }) =>
      table === "entityFormerSlug" ? [change] : [],
    );
  }
}

/**
 * Snapshots of records from their rows on one side of a restore, with the
 * names that they showed then.
 */
export async function snapshotsOf(
  tx: Tx,
  projectId: string,
  records: readonly { ref: OwnerRef; rows: TableRows }[],
  changes: WorldChanges,
  side: "before" | "after",
): Promise<RecordSnapshot[]> {
  const labels = await collectLabelsOfEach(
    tx,
    projectId,
    records.map(({ rows }) => ({ rows, cascade: {} })),
  );
  const snapshots = records.map(({ ref, rows }, index) => {
    const named = labels[index]!;
    for (const [table, list] of Object.entries(rows)) {
      for (const [column, target] of FOREIGN_KEYS[table as Table] ?? []) {
        const source = NAME_SOURCE[target];
        if (!source) continue;
        for (const row of list ?? []) {
          const id = row[column];
          if (id == null) continue;
          const other = changes
            .get(source[0])
            ?.get(rowKey(source[0], { id }))?.[side];
          if (other?.[source[1]]) {
            named[String(id)] = String(other[source[1]]);
          }
        }
      }
    }
    return {
      model: ref.model,
      targetId: ref.targetId,
      rows,
      cascade: {},
      pointers: [],
      labels: named,
    } satisfies RecordSnapshot;
  });
  const calendar = await calendarOf(tx, projectId, changes, side);
  await readWrittenDates(tx, projectId, snapshots, calendar);
  return snapshots;
}

/** The world's calendar on one side of a restore. */
async function calendarOf(
  tx: Tx,
  projectId: string,
  changes: WorldChanges,
  side: "before" | "after",
): Promise<StatusCalendar> {
  const [change] = changes.get("project")?.values() ?? [];
  const project = change?.[side];
  return project
    ? statusCalendarOf(project as Parameters<typeof statusCalendarOf>[0])
    : loadStatusCalendar(tx, projectId);
}

/** Columns that only say in which order things are, or in which chapter. */
const ORDER_COLUMNS: Partial<Record<Table, readonly string[]>> = {
  chapter: ["sequenceNumber"],
  scene: ["sequenceNumber", "chapterId"],
  plotPoint: ["sequenceNumber"],
  loreCategory: ["sortOrder"],
};

/** Whether a record changes only its place among others. */
function isOnlyMoved(changes: readonly OwnedChange[]): boolean {
  return changes.every(({ table, change: { before, after } }) => {
    const columns = ORDER_COLUMNS[table];
    return (
      columns !== undefined &&
      before !== null &&
      after !== null &&
      changedColumns(before, after).every((column) => columns.includes(column))
    );
  });
}

/**
 * Tells one state of a world's history from another: what a preview has seen
 * is still all there is while this stays the same.
 */
export async function historyMark(tx: Tx, projectId: string): Promise<string> {
  const [mark] = await tx.$queryRaw<{ mark: string }[]>`
    SELECT concat_ws('.', count(l."id"), max(l."sequence"),
      coalesce(sum(l."xactId"), 0), p."historyCompleteFrom") AS "mark"
    FROM "projects" p LEFT JOIN "ledger_entries" l ON l."projectId" = p."id"
    WHERE p."id" = ${projectId} GROUP BY p."id"`;
  return mark!.mark;
}
