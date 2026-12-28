import type { ProjectPrefixes } from "../references/reference-index";
import { interpret, loadPrefixes } from "../references/reference-index";
import { referenceKey, splitTarget } from "@loreum/references";
import {
  isAuthorsOnlyText,
  isSectionModel,
  markerIds,
  sectionFieldsOf,
  withoutMarkers,
} from "../sections/section-text";
import {
  broughtBackSince,
  captureRecords,
  grantKey,
  grantsAbout,
  type LedgerModel,
  mergeRows,
  recordNoun,
  type RecordSnapshot,
  restorableGrants,
  type TableRows,
  type Tx,
} from "./record-snapshot";
import { inBatches } from "../prisma/batches";
import type { EntriesToUndo, EntryToUndo, RenameEntry } from "./undo-entries";
import { LINK } from "./view-text";

/*
 * What an undo stops sharing. Who a grant reaches changes over time (a player
 * joins, or is given a character), so it doesn't say who could read the words
 * an undo brings back. Every secret thing a grant can be about (a record, one
 * of its other names, status changes, or secret sections) is therefore left
 * shared with nobody when it gets earlier words back or comes back after it
 * was deleted. So is a section that comes out of a text that only authors read
 * (see isAuthorsOnlyText).
 */

type Row = Record<string, unknown>;

export interface UnsharingPlan {
  /** The things the undo leaves shared with nobody, as grantKey names them. */
  unshared: ReadonlySet<string>;
  /** The same by the record, "Model:id", that each thing is or is a part of. */
  ofRecord: ReadonlyMap<string, readonly string[]>;
  /** Tells the person what stops being shared, one sentence each. */
  notices: (tense: "will" | "did") => string[];
}

/** For a player's undo, which leaves all sharing as it is. */
export const NOTHING_UNSHARED: UnsharingPlan = {
  unshared: new Set(),
  ofRecord: new Map(),
  notices: () => [],
};

type PartKind = "record" | "name" | "status" | "section";

/** Something a grant can be about, in the state an undo gives it. */
interface Thing {
  key: string;
  kind: PartKind;
  /** The other name or status itself. */
  label: string;
  record: { model: LedgerModel; id: string; name: string };
  secret: boolean;
}

/** A thing with its words, which only the comparison of one record needs. */
interface WordedThing extends Thing {
  /** What a reader it is shared with reads, by where it is. */
  words: ReadonlyMap<string, unknown>;
}

const withoutWords = ({
  key,
  kind,
  label,
  record,
  secret,
}: WordedThing): Thing => ({ key, kind, label, record, secret });

/** What an undo leaves of a record that grants can be about. */
interface RecordAfterUndo {
  projectId: string;
  model: LedgerModel;
  targetId: string;
  rows: TableRows;
  /** The oldest undone entry that changed who knows the record. */
  grants?: { rows: Row[]; entry: EntryToUndo };
}

/**
 * What an undo of these entries, newest first, leaves shared with nobody.
 * Compares the world now with the world after the whole undo, so of a batch
 * that changed a text twice only the words it ends with count. A thing that an
 * earlier undo left shared with nobody also stays that way when this undo
 * would write back who knew it before.
 */
export async function planUnsharing(
  tx: Tx,
  entries: EntriesToUndo,
  renames: readonly RenameEntry[],
): Promise<UnsharingPlan> {
  const { opener } = entries;
  const sameWords = await wordComparison(tx, opener.projectId, renames);
  const reworded = new Map<string, Thing>();
  const returned = new Map<string, Thing>();
  const again = new Map<string, Thing>();
  const sharedKeys = new Set<string>();
  const addGrants = (grants: Row[]) => {
    for (const grant of grants) sharedKeys.add(grantKey(grant));
  };

  const revealed: Row[] = [];
  const entities = new Map<string, Thing>();
  for await (const part of entries.partsByRecord()) {
    for (const { restore, createdAt } of part) {
      if (!restore) continue;
      revealed.push(...(restore.cascade.relationship ?? []));
      // The rows of other records that a delete took with it, such as an
      // entity's relationships, or a type's entities.
      for (const thing of deletedAlong(restore)) {
        if (thing.secret) returned.set(thing.key, withoutWords(thing));
      }
      const { knowledgeGrant } = restore.cascade;
      if (knowledgeGrant) {
        const rows = mergeRows(restore.rows, restore.cascade);
        addGrants(
          await restorableGrants(
            tx,
            { ...rows, knowledgeGrant },
            { projectId: opener.projectId, createdAt },
          ),
        );
      }
    }

    const records = recordsAfter(part);
    const snapshots = await captureRecords(tx, records);
    for (const [index, record] of records.entries()) {
      const current = snapshots[index];
      const now = current?.rows ?? {};
      const rows = withRowsKept(now, record.rows);
      const shown = shownAgain(
        { model: record.model, id: record.targetId },
        now,
        rows,
        sameWords,
      );
      if (record.model === "Entity") {
        revealed.push(
          ...(await membershipsBroughtBack(
            tx,
            record.rows.relationship ?? [],
            sameWords,
          )),
        );
      }
      const { things } = shown;
      for (const thing of things) {
        if (thing.kind === "record" && record.model === "Entity") {
          entities.set(thing.key, withoutWords(thing));
        }
      }
      revealed.push(...shown.relationships);
      for (const thing of shown.returned) returned.set(thing.key, thing);
      for (const thing of shown.reworded) reworded.set(thing.key, thing);

      const held = now.knowledgeGrant ?? [];
      addGrants(held);
      if (!record.grants) continue;
      const { entry } = record.grants;
      const returning = await restorableGrants(
        tx,
        { ...rows, knowledgeGrant: record.grants.rows },
        { projectId: opener.projectId, createdAt: entry.createdAt },
      );
      const heldIds = new Set(held.map((grant) => grant.id));
      const added = new Set(
        returning.filter((grant) => !heldIds.has(grant.id)).map(grantKey),
      );
      const since = await broughtBackSince(
        tx,
        entry,
        [record.targetId],
        [...added],
      );
      for (const thing of things) {
        if (since.has(thing.key)) again.set(thing.key, withoutWords(thing));
      }
      addGrants(returning);
    }
  }

  // Only those who know a secret record read its open relationships, so one
  // that the undo brings back counts as words of the record. Making the entity
  // at its other end open again also shows them the relationship, as it would
  // when an author does it by hand, and leaves the sharing as it is.
  const ends = revealed.filter((row) => !isSecret(row)).flatMap(endsOf);
  for (const thing of await entitiesAfter(tx, ends, entities)) {
    if (!thing.secret || returned.has(thing.key)) continue;
    reworded.set(thing.key, thing);
    addGrants(
      await tx.knowledgeGrant.findMany({
        where: { entityId: thing.record.id },
      }),
    );
  }

  const lost = (things: Map<string, Thing>) =>
    [...things.values()].filter(({ key }) => sharedKeys.has(key));
  const onlyRecord =
    entries.all.length === 1
      ? { model: opener.targetModel, id: opener.targetId }
      : null;
  const unshared = [reworded, returned, again].flatMap((things) => [
    ...things.values(),
  ]);
  const ofRecord = new Map<string, string[]>();
  for (const { key, record } of unshared) {
    const at = `${record.model}:${record.id}`;
    const keys = ofRecord.get(at);
    if (keys) keys.push(key);
    else ofRecord.set(at, [key]);
  }
  return {
    unshared: new Set(unshared.map(({ key }) => key)),
    ofRecord,
    notices: (tense) => [
      ...wordsNotice(lost(reworded), tense, onlyRecord),
      ...returnNotice(lost(returned), tense, onlyRecord),
      ...againNotice(
        [...again.values()].filter(
          ({ key }) => !reworded.has(key) && !returned.has(key),
        ),
      ),
    ],
  };
}

interface ShownAgain {
  /** The record and its parts afterwards. */
  things: WordedThing[];
  /** Secret things that weren't there, or that nobody could read. */
  returned: Thing[];
  /** Secret things that get other words than they have. */
  reworded: Thing[];
  /** The record itself, when it is a relationship with other words. */
  relationships: Row[];
}

/** What a record shows that it doesn't show now, when it goes back to `then`. */
function shownAgain(
  { model, id }: { model: LedgerModel; id: string },
  now: TableRows,
  then: TableRows,
  sameWords: SameWords,
): ShownAgain {
  const things = thingsOf(model, id, then);
  const before = new Map(
    thingsOf(model, id, now).map((thing) => [thing.key, thing]),
  );
  const markers = returningMarkers(model, now, then);
  const leaving = leavingAuthorsText(model, now, then);
  const shown: ShownAgain = {
    things,
    returned: [],
    reworded: [],
    relationships: [],
  };
  for (const thing of things) {
    const stored = before.get(thing.key);
    if (
      model === "Relationship" &&
      (!stored ||
        stored.secret ||
        bringsWordsBack(stored.words, thing.words, sameWords))
    ) {
      shown.relationships.push(...(then.relationship ?? []));
    }
    if (!thing.secret) continue;
    if (!stored || markers.has(thing.key) || leaving.has(thing.key)) {
      shown.returned.push(withoutWords(thing));
    } else if (bringsWordsBack(stored.words, thing.words, sameWords)) {
      shown.reworded.push(withoutWords(thing));
    }
  }
  return shown;
}

/** A record that a restore of the world changes, now and afterwards. */
export interface ChangedRecord {
  model: LedgerModel;
  targetId: string;
  now: TableRows;
  then: TableRows;
}

/** A secret that a restore of the world leaves shared with nobody. */
export interface UnsharedThing {
  /** As grantKey names it. */
  key: string;
  kind: PartKind;
  label: string;
  record: { model: LedgerModel; id: string };
}

/**
 * What a restore of the world leaves shared with nobody, by the rules that
 * planUnsharing applies to an undo. No grants come back with a restore, so
 * what earlier undos stopped sharing needs no look.
 */
export class WorldUnsharing {
  private readonly things = new Map<string, Thing>();
  private readonly entities = new Map<string, Thing>();
  private readonly revealed: Row[] = [];

  private constructor(private readonly sameWords: SameWords) {}

  static async start(
    tx: Tx,
    projectId: string,
    renames: readonly RenameEntry[],
  ): Promise<WorldUnsharing> {
    return new WorldUnsharing(await wordComparison(tx, projectId, renames));
  }

  add({ model, targetId, now, then }: ChangedRecord): void {
    const shown = shownAgain(
      { model, id: targetId },
      now,
      then,
      this.sameWords,
    );
    for (const thing of shown.things) {
      if (thing.kind === "record" && model === "Entity") {
        this.entities.set(thing.key, withoutWords(thing));
      }
    }
    this.revealed.push(...shown.relationships);
    for (const thing of [...shown.returned, ...shown.reworded]) {
      this.things.set(thing.key, thing);
    }
  }

  /** Once every changed record was added. */
  async result(tx: Tx): Promise<UnsharedThing[]> {
    // See planUnsharing.
    const ends = this.revealed.filter((row) => !isSecret(row)).flatMap(endsOf);
    for (const thing of await entitiesAfter(tx, ends, this.entities)) {
      if (thing.secret) this.things.set(thing.key, thing);
    }
    return [...this.things.values()].map(({ key, kind, label, record }) => ({
      key,
      kind,
      label,
      record: { model: record.model, id: record.id },
    }));
  }
}

/** The records grants can be about, as the oldest entry of each leaves them. */
function recordsAfter(entries: EntryToUndo[]): RecordAfterUndo[] {
  const records = new Map<string, RecordAfterUndo>();
  for (const entry of entries) {
    const { projectId, targetId, restore } = entry;
    const key = `${entry.targetModel}:${targetId}`;
    if (!restore) {
      // The undo of a creation deletes the record.
      records.delete(key);
      continue;
    }
    if (!grantsAbout(restore.model, targetId)) continue;
    const { knowledgeGrant: grants, ...rows } = restore.rows;
    const newer = records.get(key);
    records.set(key, {
      ...newer,
      projectId,
      model: restore.model,
      targetId,
      rows: { ...newer?.rows, ...rows },
      ...(grants && { grants: { rows: grants, entry } }),
    });
  }
  return [...records.values()];
}

/**
 * Of the memberships that an organization's entry from an older release writes
 * back (see legacyMembershipSet), those that were removed or changed since.
 */
async function membershipsBroughtBack(
  tx: Tx,
  written: Row[],
  sameWords: SameWords,
): Promise<Row[]> {
  if (!written.length) return [];
  const stored = await tx.relationship.findMany({
    where: { id: { in: written.map(({ id }) => String(id)) } },
  });
  const wordsOf = (row: Row) =>
    recordWords("relationship", row, { relationship: [row] }, []);
  return written.filter((row) => {
    const now = stored.find(({ id }) => id === row.id);
    return (
      !now ||
      now.secret ||
      bringsWordsBack(wordsOf(now), wordsOf({ ...now, ...row }), sameWords)
    );
  });
}

/** The entities at the two ends of a relationship. */
function endsOf({ sourceEntityId, targetEntityId }: Row): string[] {
  return [String(sourceEntityId), String(targetEntityId)];
}

/** These entities as the undo leaves them: its own changes, or as stored. */
async function entitiesAfter(
  tx: Tx,
  ids: string[],
  changed: ReadonlyMap<string, Thing>,
): Promise<Thing[]> {
  const keyOf = (id: string) => `${GRANT_COLUMN.entity}:${id}`;
  const wanted = [...new Set(ids)];
  const things = wanted.flatMap((id) => changed.get(keyOf(id)) ?? []);
  for (const ids of inBatches(wanted.filter((id) => !changed.has(keyOf(id))))) {
    const stored = await tx.entity.findMany({ where: { id: { in: ids } } });
    for (const row of stored) {
      const [entity] = thingsOf("Entity", row.id, { entity: [{ ...row }] });
      if (entity) things.push(withoutWords(entity));
    }
  }
  return things;
}

/**
 * The entities whose sharing an undo of this entry may end because of a
 * relationship it brings back.
 */
export function relationshipEnds(restore: RecordSnapshot | null): string[] {
  return [
    ...(restore?.rows.relationship ?? []),
    ...(restore?.cascade.relationship ?? []),
  ].flatMap(endsOf);
}

/** The rows after the undo: an entry leaves out the sets it didn't change. */
function withRowsKept(now: TableRows, then: TableRows): TableRows {
  const rows: TableRows = { ...now, ...then };
  // An entry from an older release lacks the columns added since, which its
  // undo leaves as they are.
  for (const table of [...RECORD_TABLES, ...EXTENSION_TABLES]) {
    const [kept, written] = [now[table]?.[0], then[table]?.[0]];
    if (kept && written) rows[table] = [{ ...kept, ...written }];
  }
  return rows;
}

// ── What a record holds that can be shared ────────────────────────────────

const RECORD_TABLES = [
  "entity",
  "loreArticle",
  "timelineEvent",
  "era",
  "relationship",
  "quest",
] as const;
const EXTENSION_TABLES = [
  "character",
  "location",
  "organization",
  "item",
] as const;

/** The lists of a record that a reader sees with it, by what each row links. */
const LINK_KEYS = {
  entityTag: "tagId",
  entityImage: "imageId",
  loreArticleTag: "tagId",
  loreArticleEntity: "entityId",
  timelineEventEntity: "entityId",
} as const;

/** Whom a row belongs to, and columns that say nothing of the story. */
const NOT_WORDS = new Set([
  "id",
  "projectId",
  "entityId",
  // Follows the name.
  "slug",
  "createdAt",
  "updatedAt",
  "secret",
  "shownToPlayers",
  // Where something is placed, and how it looks.
  "position",
  "sortOrder",
  "x",
  "y",
  "mapId",
  "waypoint",
  "color",
  "cropX",
  "cropY",
  // Sharing a record never shows these (see Visibility.redact).
  "secrets",
  "voiceNotes",
]);

/** All that a player reads of a quest (see playerQuestSelect). */
const QUEST_WORDS = new Set(["name", "summary", "status", "reward", "giverId"]);

/** The columns of a link to an event, or of the date one left behind. */
const EVENT_BOUND = {
  start: [
    "startEventId",
    "startDetachedEventId",
    "startDateWritten",
    "startDate",
    "startDateValue",
  ],
  end: [
    "endEventId",
    "endDetachedEventId",
    "endDateWritten",
    "endDate",
    "endDateValue",
  ],
  at: ["eventId", "detachedEventId", "dateWritten", "date", "dateValue"],
} as const;
type Bound = keyof typeof EVENT_BOUND;

/** What identifies the moment: an event keeps its id after it was deleted. */
function boundOf(row: Row, bound: Bound): unknown {
  const column = EVENT_BOUND[bound].find((name) => row[name] != null);
  return column === undefined ? null : row[column];
}

function rowWords(
  words: Map<string, unknown>,
  at: string,
  row: Row,
  bounds: readonly Bound[] = [],
): void {
  const skipped = new Set<string>(
    bounds.flatMap((bound) => EVENT_BOUND[bound]),
  );
  for (const [column, value] of Object.entries(row)) {
    if (NOT_WORDS.has(column) || skipped.has(column)) continue;
    if (value !== null && typeof value === "object" && !Array.isArray(value)) {
      // Custom fields, each compared on its own.
      for (const [field, entry] of Object.entries(value)) {
        words.set(`${at}.${column}.${field}`, entry);
      }
      continue;
    }
    words.set(
      `${at}.${column}`,
      typeof value === "string" ? withoutMarkers(value) : value,
    );
  }
  for (const bound of bounds) {
    words.set(`${at}.${bound}`, boundOf(row, bound));
  }
}

const isSecret = (row: Row) => row.secret === true;

/** A record and its parts, as grants can name them. */
function thingsOf(
  model: LedgerModel,
  id: string,
  rows: TableRows,
): WordedThing[] {
  const table = RECORD_TABLES.find((name) => rows[name]?.length);
  const main = table && rows[table]?.[0];
  if (!main) return [];
  const record = { model, id, name: nameOf(main) };
  const names = (rows.entityName ?? []).map((row) => namedPart(record, row));
  const statuses = (rows.entityStatus ?? []).map((row) =>
    statusPart(record, row),
  );
  return [
    {
      key: `${GRANT_COLUMN[table]}:${id}`,
      kind: "record",
      label: record.name,
      record,
      secret: table === "quest" ? main.shownToPlayers !== true : isSecret(main),
      words: recordWords(table, main, rows, [...names, ...statuses]),
    },
    ...names,
    ...statuses,
    ...(rows.textSection ?? []).map((row) => sectionPart(record, row)),
  ];
}

const GRANT_COLUMN = {
  entity: "entityId",
  loreArticle: "loreArticleId",
  timelineEvent: "timelineEventId",
  era: "eraId",
  relationship: "relationshipId",
  quest: "questId",
} as const;

function nameOf(row: Row): string {
  return String(row.name ?? row.title ?? row.label ?? "");
}

function recordWords(
  table: (typeof RECORD_TABLES)[number],
  main: Row,
  rows: TableRows,
  parts: WordedThing[],
): Map<string, unknown> {
  const words = new Map<string, unknown>();
  if (table === "quest") {
    for (const column of QUEST_WORDS) words.set(column, main[column]);
    return words;
  }
  rowWords(
    words,
    table,
    main,
    table === "relationship" ? ["start", "end"] : [],
  );
  for (const extension of EXTENSION_TABLES) {
    for (const row of rows[extension] ?? []) rowWords(words, extension, row);
  }
  for (const [list, key] of Object.entries(LINK_KEYS)) {
    for (const row of rows[list as keyof typeof LINK_KEYS] ?? []) {
      const at = `${list}:${String(row[key])}`;
      words.set(at, true);
      rowWords(words, at, row);
    }
  }
  // Whoever knows the record reads its open names and status changes. The
  // secret ones are shared on their own.
  for (const part of parts) {
    for (const [at, value] of part.words) {
      words.set(
        `${part.key}.${at}`,
        part.secret && !isEmpty(value) ? SECRET_PART : value,
      );
    }
  }
  return words;
}

/** Stands for a word of a secret part, which the record's grants don't show. */
const SECRET_PART = Symbol("secret part");

function namedPart(record: Thing["record"], row: Row): WordedThing {
  return {
    key: `entityNameId:${String(row.id)}`,
    kind: "name",
    label: String(row.name),
    record,
    secret: isSecret(row),
    words: new Map([
      ["name", row.name],
      ["start", boundOf(row, "start")],
      ["end", boundOf(row, "end")],
    ]),
  };
}

function statusPart(record: Thing["record"], row: Row): WordedThing {
  return {
    key: `entityStatusId:${String(row.id)}`,
    kind: "status",
    label: String(row.status),
    record,
    secret: isSecret(row),
    words: new Map([
      ["status", row.status],
      ["at", boundOf(row, "at")],
    ]),
  };
}

function sectionPart(record: Thing["record"], row: Row): WordedThing {
  return {
    key: `sectionId:${String(row.id)}`,
    kind: "section",
    label: "",
    record,
    secret: true,
    words: new Map([["body", row.body]]),
  };
}

/** What comes back with a deleted record, besides the record's own rows. */
function deletedAlong({ rows, cascade }: RecordSnapshot): WordedThing[] {
  const entities = new Map(
    [...(rows.entity ?? []), ...(cascade.entity ?? [])].map((row) => [
      String(row.id),
      { model: "Entity" as const, id: String(row.id), name: nameOf(row) },
    ]),
  );
  const partsOf = (
    list: Row[] | undefined,
    part: (record: Thing["record"], row: Row) => WordedThing,
  ) =>
    (list ?? []).flatMap((row) => {
      const entity = entities.get(String(row.entityId));
      return entity ? [part(entity, row)] : [];
    });
  return [
    ...(cascade.entity ?? []).flatMap((entity) =>
      thingsOf("Entity", String(entity.id), { entity: [entity] }),
    ),
    ...(cascade.relationship ?? []).flatMap((relationship) =>
      thingsOf("Relationship", String(relationship.id), {
        relationship: [relationship],
      }),
    ),
    ...partsOf(cascade.entityName, namedPart),
    ...partsOf(cascade.entityStatus, statusPart),
    ...partsOf(cascade.textSection, sectionPart),
  ];
}

/**
 * The sections whose marker comes back to a text. A release older than 0.15.0
 * could remove a marker and leave its section, whose words nobody reads until
 * the marker is back.
 */
function returningMarkers(
  model: LedgerModel,
  now: TableRows,
  then: TableRows,
): Set<string> {
  if (!isSectionModel(model)) return new Set();
  const marked = (rows: TableRows) => {
    const main = RECORD_TABLES.map((table) => rows[table]?.[0]).find(Boolean);
    return sectionFieldsOf(model).flatMap((field) =>
      markerIds(main?.[field] as string | null | undefined),
    );
  };
  const markedNow = new Set(marked(now));
  return new Set(
    marked(then)
      .filter((id) => !markedNow.has(id))
      .map((id) => `sectionId:${id}`),
  );
}

/** The sections that go from a text that only authors read to another one. */
function leavingAuthorsText(
  model: LedgerModel,
  now: TableRows,
  then: TableRows,
): Set<string> {
  const inside = new Set(
    (now.textSection ?? [])
      .filter((row) => isAuthorsOnlyText(model, row.field))
      .map((row) => row.id),
  );
  return new Set(
    (then.textSection ?? [])
      .filter(
        (row) => inside.has(row.id) && !isAuthorsOnlyText(model, row.field),
      )
      .map((row) => `sectionId:${String(row.id)}`),
  );
}

// ── Comparing words ───────────────────────────────────────────────────────

type SameWords = (a: string, b: string) => boolean;

/** Whether nothing is there to read: the words going away tells nobody more. */
function isEmpty(value: unknown): boolean {
  return (
    value === null ||
    value === undefined ||
    value === "" ||
    value === false ||
    (Array.isArray(value) && value.length === 0)
  );
}

function bringsWordsBack(
  now: ReadonlyMap<string, unknown>,
  then: ReadonlyMap<string, unknown>,
  sameWords: SameWords,
): boolean {
  return [...then].some(([at, value]) => {
    if (value === SECRET_PART || isEmpty(value)) return false;
    const known = now.get(at);
    // Whoever knows a record hasn't read its secret parts, so one that is no
    // longer secret tells them something.
    if (known === SECRET_PART) return true;
    return typeof value === "string" && typeof known === "string"
      ? !sameWords(known, value)
      : canonical(known) !== canonical(value);
  });
}

/** JSON that is equal for equal values, whatever the order of their keys. */
function canonical(value: unknown): string {
  return JSON.stringify(value ?? null, (_key, entry: unknown) =>
    entry !== null && typeof entry === "object" && !Array.isArray(entry)
      ? Object.fromEntries(
          Object.entries(entry).sort(([a], [b]) => (a < b ? -1 : 1)),
        )
      : entry,
  );
}

/**
 * Tells whether two texts say the same, apart from links to records that these
 * entries renamed: the undo of a rename puts the old name back in every link
 * to the record, which tells a reader nothing new.
 */
async function wordComparison(
  tx: Tx,
  projectId: string,
  entries: readonly RenameEntry[],
): Promise<SameWords> {
  const renames = { type: [] as Set<string>[], record: [] as Set<string>[] };
  for (const { model, from, to } of entries) {
    if (from === null || to === null) continue;
    renames[model === "ItemType" ? "type" : "record"].push(new Set([from, to]));
  }
  if (!renames.type.length && !renames.record.length) return (a, b) => a === b;
  const prefixes = await loadPrefixes(tx, projectId);
  const known: ProjectPrefixes = {
    match: (prefix) =>
      prefixes.match(prefix) ??
      (renames.type.some((keys) => keys.has(referenceKey(prefix)))
        ? { kind: "ITEM" }
        : null),
  };
  const withoutNames = (text: string) =>
    text.replace(LINK, (link: string, target: string, shown = "") => {
      const { key, matcher } = interpret(target, known);
      const record = renames.record.findIndex((keys) => keys.has(key));
      // The rewrite can add the kind of record before a name.
      if (record >= 0) return `[[@name ${record}${shown}]]`;
      if (!matcher) return link;
      const { prefix, name } = splitTarget(target);
      const type = renames.type.findIndex((keys) =>
        keys.has(referenceKey(prefix ?? "")),
      );
      return type < 0 ? link : `[[@type ${type}:${name}${shown}]]`;
    });
  return (a, b) => a === b || withoutNames(a) === withoutNames(b);
}

// ── Telling the person ────────────────────────────────────────────────────

/** The most records a notice names. */
const NAMED = 5;

const PART_NOUN: Record<Exclude<PartKind, "record">, [string, string]> = {
  section: ["secret section", "secret sections"],
  name: ["secret name", "secret names"],
  status: ["secret status change", "secret status changes"],
};

/** What a notice calls some things, those of one record and kind together. */
interface Named {
  count: number;
  phrase: string;
}

function named(things: Thing[]): Named[] {
  const groups = new Map<string, Thing[]>();
  for (const thing of things) {
    const { model, id } = thing.record;
    const key = `${model}:${id}:${thing.kind}`;
    groups.set(key, [...(groups.get(key) ?? []), thing]);
  }
  return [...groups.values()].map((group) => {
    const [{ kind, label, record }] = group as [Thing, ...Thing[]];
    const noun = recordNoun(record.model);
    const owner = record.name ? `the ${noun} "${record.name}"` : `the ${noun}`;
    const count = group.length;
    if (kind === "record") return { count, phrase: owner };
    const [one, many] = PART_NOUN[kind];
    if (count > 1) return { count, phrase: `${count} ${many} of ${owner}` };
    return {
      count,
      phrase: label
        ? `the ${one} "${label}" of ${owner}`
        : `a ${one} of ${owner}`,
    };
  });
}

/**
 * What an author is told of the secret sections of one record that the restore
 * of an older version leaves shared with nobody, in the words of an undo.
 */
export function restoredSectionNotices(
  ref: { model: LedgerModel; targetId: string },
  recordRow: Row,
  sections: { reworded: string[]; returning: string[] },
  tense: "will" | "did",
): string[] {
  const id = ref.targetId;
  const record = { model: ref.model, id, name: nameOf(recordRow) };
  const parts = (ids: string[]) =>
    ids.map((sectionId) => sectionPart(record, { id: sectionId }));
  return [
    ...wordsNotice(parts(sections.reworded), tense, record),
    ...returnNotice(parts(sections.returning), tense, record),
  ];
}

/** The first of a list by name, and how many things more there are. */
function listed(groups: Named[]): string {
  const phrases = groups.slice(0, NAMED).map(({ phrase }) => phrase);
  const more = groups.slice(NAMED).reduce((sum, { count }) => sum + count, 0);
  if (more) phrases.push(`${more} more`);
  if (phrases.length === 1) return phrases[0]!;
  return `${phrases.slice(0, -1).join(", ")}, and ${phrases.at(-1)}`;
}

const capitalized = (phrase: string) =>
  phrase.charAt(0).toUpperCase() + phrase.slice(1);

interface Verbs {
  one: string;
  many: string;
}

/**
 * One sentence about things the undo stops sharing. A dialog that is about one
 * record says "this section" of its only one; every other notice names the
 * records.
 */
function sharingSentence(
  things: Thing[],
  tense: "will" | "did",
  verbs: Verbs,
  onlyRecord: { model: string; id: string } | null,
): string[] {
  const [first] = things;
  if (!first) return [];
  const [singly, together] =
    tense === "will"
      ? ["will be shared with nobody", "will be shared with nobody"]
      : ["is shared with nobody", "are shared with nobody"];
  if (things.length > 1) {
    const groups = named(things);
    const rest = `${verbs.many} and ${together} until you share them again`;
    return [
      groups.length === 1
        ? `${capitalized(groups[0]!.phrase)} ${rest}.`
        : `These ${rest}: ${listed(groups)}.`,
    ];
  }
  const { kind, record } = first;
  const isOnly =
    tense === "will" &&
    record.model === onlyRecord?.model &&
    record.id === onlyRecord.id;
  const noun = PART_NOUN_ALONE[kind];
  const subject = isOnly
    ? `This ${noun ?? recordNoun(record.model)}`
    : capitalized(named(things)[0]!.phrase);
  return [`${subject} ${verbs.one} and ${singly} until you share it again.`];
}

const PART_NOUN_ALONE: Record<PartKind, string | null> = {
  record: null,
  section: "section",
  name: "secret name",
  status: "secret status change",
};

function wordsNotice(
  things: Thing[],
  tense: "will" | "did",
  onlyRecord: { model: string; id: string } | null,
): string[] {
  const verbs =
    tense === "will"
      ? {
          one: "gets its earlier words back",
          many: "get their earlier words back",
        }
      : {
          one: "got its earlier words back",
          many: "got their earlier words back",
        };
  return sharingSentence(things, tense, verbs, onlyRecord);
}

function returnNotice(
  things: Thing[],
  tense: "will" | "did",
  onlyRecord: { model: string; id: string } | null,
): string[] {
  const verbs =
    tense === "will"
      ? { one: "comes back", many: "come back" }
      : { one: "came back", many: "came back" };
  return sharingSentence(things, tense, verbs, onlyRecord);
}

function againNotice(things: Thing[]): string[] {
  if (!things.length) return [];
  return [
    `Not shared again: ${listed(named(things))}, because an undo brought back earlier words since that change.`,
  ];
}
