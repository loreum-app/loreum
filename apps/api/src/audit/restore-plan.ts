import { randomUUID } from "node:crypto";
import { referenceKey, splitTarget } from "@loreum/references";
import type { RestoreHeading } from "@loreum/types";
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
  sectionFieldsOf,
} from "../sections/section-text";
import { formerNames } from "../story-facts/fact-writes";
import { exposedPassages } from "./exposed-passages";
import {
  captureRecords,
  collectLabelsOfEach,
  columnsOf,
  copiedDates,
  EVENT_LINKS,
  FOREIGN_KEYS,
  INSERT_ORDER,
  type LedgerModel,
  MAIN_TABLE,
  NAME_SOURCE,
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
} from "./world-moments";
import {
  changedColumns,
  grouped,
  type OwnerRef,
  ownerKey,
  ownerOf,
  partsNamedBy,
  type Row,
  type RowChange,
  type RowsByKey,
  rowKey,
  sameRow,
  storedRows,
  type WorldChanges,
} from "./world-rows";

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
}

export interface RestorePlan {
  changes: WorldChanges;
  /** Secrets shared with nobody afterwards. */
  unshared: UnsharedThing[];
  exposures: Exposure[];
  /** How many pictures of a record have no file any more. */
  lostPictures: ReadonlyMap<string, number>;
  /** The world becomes private, because its story cutoff has no meaning. */
  becomesPrivate: boolean;
  /**
   * Records that the history doesn't explain. The world can't be restored to
   * this moment while there are any.
   */
  unexplained: OwnerRef[];
}

/** The settings of a world that a restore puts back. */
const PROJECT_COLUMNS = [
  "name",
  "description",
  "timelineMode",
  "timelineStart",
  "timelineEnd",
  "timelineLabelPrefix",
  "timelineLabelSuffix",
  "timelineBeforeZeroPrefix",
  "timelineBeforeZeroSuffix",
  "timelineZeroSide",
  "mapRangeStart",
  "mapRangeEnd",
];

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
  const earlier = await rowsAt(tx, entries);
  const planner = new Planner(tx, projectId, earlier.rows);
  await planner.start();
  await planner.keepLayersSecret();
  await planner.leaveLostPictures();
  const { exposures, unshared } = await planner.compareRecords(keepTexts);
  await planner.restoreAddresses();
  await planner.planGrants(unshared);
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
    unexplained: [
      ...new Map(unexplained.map((ref) => [ownerKey(ref), ref])).values(),
    ],
  };
}

/** They aren't recorded, and no snapshot of a world holds them. */
function withoutPlainSettings(project: Row): void {
  for (const setting of PLAIN_PROJECT_SETTINGS) delete project[setting];
}

class Planner {
  readonly changes: WorldChanges = new Map();
  readonly lostPictures = new Map<string, number>();
  becomesPrivate = false;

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
        table,
        [...places.values()].map(({ key }) => key),
      );
      if (table === "project") stored.forEach(withoutPlainSettings);
      for (const [key, place] of places) {
        const before = stored.get(key) ?? null;
        const after = place.then && { ...before, ...place.then };
        if (!before && !after) continue;
        this.set(table, key, {
          before,
          after: after && this.withRules(table, before, after, place),
        });
      }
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

    const gone = new Set(
      entities.flatMap(({ before, after }) => (after ? [] : [before!.id])),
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
        await rowsWhere(this.tx, "entityFormerSlug", { entityId: { in: ids } }),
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
      const lost = this.lostPictures.get(ownerKey(ref)) ?? 0;
      this.lostPictures.set(ownerKey(ref), lost + 1);
      change.after =
        table === "map"
          ? { ...after, imageId: change.before?.imageId ?? null }
          : null;
    }
  }

  /**
   * Compares each record with what it was: which of its secrets nobody may
   * know afterwards, and which words of today's secrets it would show.
   */
  async compareRecords(
    keepTexts: ReadonlySet<string>,
  ): Promise<{ exposures: Exposure[]; unshared: UnsharedThing[] }> {
    const renames = this.renames();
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
    for await (const records of owned.now()) {
      for (const { ref, rows: now } of records) {
        let then = owned.overlay(ref, now, "after");
        const passages = this.exposed(ref, now, then);
        if (passages.length) {
          exposures.push({ record: ref, passages });
          if (keepTexts.has(ownerKey(ref))) {
            this.keepTexts(ref, owned, now, relink);
            then = owned.overlay(ref, now, "after");
          }
        }
        if (!then[MAIN_TABLE[ref.model]]?.length) continue;
        unsharing.add({ ...ref, now, then } satisfies ChangedRecord);
      }
    }
    return { exposures, unshared: await unsharing.result(this.tx) };
  }

  /** The changed names by which links find records. */
  private renames(): (RenameEntry & { name: string })[] {
    return (Object.entries(MAIN_TABLE) as [LedgerModel, Table][]).flatMap(
      ([model, table]) => {
        if (!isRenameableModel(model)) return [];
        const column = NAME_SOURCE[table]![1];
        return this.rowsOf(table).flatMap(({ before, after }) => {
          if (!before?.[column] || !after?.[column]) return [];
          const from = referenceKey(String(before[column]));
          const to = referenceKey(String(after[column]));
          return from === to
            ? []
            : [{ id: "", model, from, to, name: String(after[column]) }];
        });
      },
    );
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

  /** The words of the record's secrets that it would show to its readers. */
  private exposed(
    { model, targetId }: OwnerRef,
    now: TableRows,
    then: TableRows,
  ): string[] {
    const main = MAIN_TABLE[model];
    const after = then[main]?.[0];
    if (!after) return [];
    const passages: string[] = [];
    const before = now[main]?.[0] ?? this.latest(main, targetId, null) ?? {};
    if (isSectionModel(model)) {
      const removed = this.removedSections(targetId);
      const sections = [...(now.textSection ?? []), ...removed].map((row) =>
        String(row.body),
      );
      for (const field of sections.length ? sectionFieldsOf(model) : []) {
        const restored = String(after[field] ?? "");
        const current = String(before[field] ?? "");
        if (!restored || restored === current) continue;
        passages.push(...exposedPassages({ restored, current, sections }));
      }
    }
    if (model === "Entity" && after.name !== before.name) {
      const secret = (now.entityName ?? []).filter(
        (row) => row.secret === true,
      );
      const key = referenceKey(String(after.name));
      if (secret.some((row) => referenceKey(String(row.name)) === key)) {
        passages.push(String(after.name));
      }
    }
    return [...new Set(passages)];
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
   * Leaves the name and the texts of a record, with their sections, as they
   * are, or as they were when the record was deleted.
   */
  private keepTexts(
    { model, targetId }: OwnerRef,
    owned: RecordRows,
    now: TableRows,
    relink: (text: string) => string,
  ): void {
    const ref = { model, targetId };
    const table = MAIN_TABLE[model];
    const main = owned.changesOf(ref).find((each) => each.table === table);
    if (!main) return;
    const latest = this.latest(table, targetId, main.change.before)!;
    const fields = isSectionModel(model) ? sectionFieldsOf(model) : [];
    main.change.after = {
      ...main.change.after,
      ...Object.fromEntries(
        fields.map((field) => {
          const text = latest[field] as string | null;
          return [field, text && relink(text)];
        }),
      ),
      ...(model === "Entity" && { name: latest.name, slug: latest.slug }),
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
    return (await storedRows(this.tx, table, [{ id }])).has(key);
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
    const parts = await PartLookup.of(this.tx, this.changes, rows);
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
      stored.set(part, await storedRows(tx, part, ids));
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

/** The changed rows of a restore by the record they are part of. */
export class RecordRows {
  private constructor(
    private readonly tx: Tx,
    private readonly projectId: string,
    private readonly owned: ReadonlyMap<
      string,
      { ref: OwnerRef; changes: OwnedChange[] }
    >,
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
    const parts = await PartLookup.of(tx, changes, rows());
    const owned = new Map<string, { ref: OwnerRef; changes: OwnedChange[] }>();
    for (const [table, of] of changes) {
      for (const [key, change] of of) {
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
    return new RecordRows(tx, projectId, owned);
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
  records: readonly { ref: OwnerRef; rows: TableRows }[],
  changes: WorldChanges,
  side: "before" | "after",
): Promise<RecordSnapshot[]> {
  const labels = await collectLabelsOfEach(
    tx,
    records.map(({ rows }) => ({ rows, cascade: {} })),
  );
  return records.map(({ ref, rows }, index) => {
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
    };
  });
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
