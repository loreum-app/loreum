import { Prisma } from "../../generated/prisma/client";
import type {
  ReferenceResolution,
  ReferenceTarget,
  ReferenceTargetKind,
  ReferenceTargetModel,
} from "@loreum/types";
import {
  parseReferences,
  referenceKey,
  splitTarget,
  type ParsedReference,
} from "@loreum/references";
import { isPublicReferenceField } from "./public-fields";
import { infoboxOf } from "../lore/infobox";
import { andShownNames, type SecretsShown } from "../entities/shown-secrets";
import { SECTION_SOURCE } from "../sections/section-reads";
import { isSectionModel, withoutMarkers } from "../sections/section-text";

type Db = Prisma.TransactionClient;

/** Records whose body text can hold [[...]] references. */
export const SOURCE_MODELS = [
  "Entity",
  "LoreArticle",
  "TimelineEvent",
  "Plotline",
  "PlotPoint",
  "Work",
  "Chapter",
  "Scene",
  "Quest",
  "Conversation",
] as const;
export type SourceModel = (typeof SOURCE_MODELS)[number];

/** Records a reference can point at, by name. */
export type TargetModel = ReferenceTargetModel;

/** Records whose name, when changed, rewrites references to them. */
export const RENAMEABLE_MODELS = [
  "Entity",
  "LoreArticle",
  "TimelineEvent",
  "ItemType",
  "Quest",
] as const;
export type RenameableModel = (typeof RENAMEABLE_MODELS)[number];

export function isSourceModel(model: string): model is SourceModel {
  return (SOURCE_MODELS as readonly string[]).includes(model);
}

export function isRenameableModel(model: string): model is RenameableModel {
  return (RENAMEABLE_MODELS as readonly string[]).includes(model);
}

const SOURCE_FK: Record<SourceModel, string> = {
  Entity: "entityId",
  LoreArticle: "loreArticleId",
  TimelineEvent: "timelineEventId",
  Plotline: "plotlineId",
  PlotPoint: "plotPointId",
  Work: "workId",
  Chapter: "chapterId",
  Scene: "sceneId",
  Quest: "questId",
  Conversation: "conversationId",
};

export interface SourceText {
  field: string;
  text: string;
  /** Only authors read it: neither the public wiki nor a player sees it. */
  isPrivate: boolean;
  /** The secret section whose words these are. */
  sectionId?: string;
}

/**
 * The texts of a source record that can hold references, as stored now. The
 * words of each secret section are a text of their own, as the field
 * "section.<field>.<id>".
 */
export async function readSourceTexts(
  db: Db,
  model: SourceModel,
  id: string,
): Promise<SourceText[] | null> {
  return (await readTextsOfSources(db, model, [id])).get(id) ?? null;
}

/** The texts of each of the source records that exists (see readSourceTexts). */
export async function readTextsOfSources(
  db: Db,
  model: SourceModel,
  ids: string[],
): Promise<Map<string, SourceText[]>> {
  const texts = await readFieldTexts(db, model, ids);
  if (!isSectionModel(model)) return texts;
  const column = SECTION_SOURCE[model];
  const sections = await db.textSection.findMany({
    where: { [column]: { in: ids } },
    select: {
      id: true,
      field: true,
      body: true,
      entityId: true,
      loreArticleId: true,
      timelineEventId: true,
    },
    orderBy: { id: "asc" },
  });
  for (const section of sections) {
    texts.get(section[column]!)?.push({
      field: `${SECTION_FIELD}${section.field}.${section.id}`,
      text: section.body,
      // Who reads it is decided per section; see ReferencesService.backlinks.
      isPrivate: true,
      sectionId: section.id,
    });
  }
  return texts;
}

const SECTION_FIELD = "section.";

/** The record's field a reference was written in, as people know it. */
export function shownReferenceField(field: string): string {
  return field.startsWith(SECTION_FIELD) ? field.split(".")[1]! : field;
}

/** The text fields of source records, without their secret sections. */
async function readFieldTexts(
  db: Db,
  model: SourceModel,
  ids: string[],
): Promise<Map<string, SourceText[]>> {
  const where = { id: { in: ids } };
  const fields = <Field extends string>(
    rows: ({ id: string } & Record<Field, string | null>)[],
    names: readonly Field[],
  ) =>
    new Map(
      rows.map((row) => [row.id, names.map((n) => textOf(model, n, row[n]))]),
    );

  switch (model) {
    case "Entity": {
      const rows = await db.entity.findMany({
        where,
        select: {
          id: true,
          summary: true,
          description: true,
          backstory: true,
          notes: true,
          secrets: true,
          character: { select: { voiceNotes: true } },
        },
      });
      return fields(
        rows.map(({ character, ...own }) => ({
          ...own,
          voiceNotes: character?.voiceNotes ?? null,
        })),
        [
          "summary",
          "description",
          "backstory",
          "notes",
          "secrets",
          "voiceNotes",
        ],
      );
    }
    case "LoreArticle": {
      const rows = await db.loreArticle.findMany({
        where,
        select: { id: true, content: true, infobox: true },
      });
      return new Map(
        rows.map((row) => [
          row.id,
          [
            textOf(model, "content", row.content),
            // Each infobox value is its own field, "infobox.<index>".
            ...infoboxOf(row.infobox).map((fact, index) =>
              textOf(model, `infobox.${index}`, fact.value),
            ),
          ],
        ]),
      );
    }
    case "TimelineEvent":
      return fields(
        await db.timelineEvent.findMany({
          where,
          select: { id: true, description: true },
        }),
        ["description"],
      );
    case "Plotline":
      return fields(
        await db.plotline.findMany({
          where,
          select: { id: true, description: true, thematicStatement: true },
        }),
        ["description", "thematicStatement"],
      );
    case "PlotPoint":
      return fields(
        await db.plotPoint.findMany({
          where,
          select: { id: true, description: true },
        }),
        ["description"],
      );
    case "Work":
      return fields(
        await db.work.findMany({
          where,
          select: { id: true, synopsis: true },
        }),
        ["synopsis"],
      );
    case "Chapter":
      return fields(
        await db.chapter.findMany({ where, select: { id: true, notes: true } }),
        ["notes"],
      );
    case "Scene":
      return fields(
        await db.scene.findMany({
          where,
          select: {
            id: true,
            description: true,
            content: true,
            styleNotes: true,
          },
        }),
        ["description", "content", "styleNotes"],
      );
    case "Quest": {
      const rows = await db.quest.findMany({
        where,
        select: {
          id: true,
          summary: true,
          notes: true,
          shownToPlayers: true,
          nodes: {
            select: { id: true, description: true },
            orderBy: { id: "asc" },
          },
        },
      });
      return new Map(
        rows.map((row) => [
          row.id,
          [
            {
              field: "summary",
              text: row.summary ?? "",
              isPrivate: !row.shownToPlayers,
            },
            { field: "notes", text: row.notes ?? "", isPrivate: true },
            // Each card's description is its own field, "card.<id>".
            ...row.nodes.map((node) => ({
              field: `${CARD_FIELD}${node.id}`,
              text: node.description ?? "",
              isPrivate: true,
            })),
          ],
        ]),
      );
    }
    case "Conversation": {
      const rows = await db.conversation.findMany({
        where,
        select: {
          id: true,
          notes: true,
          lines: { select: { id: true, text: true }, orderBy: { id: "asc" } },
        },
      });
      return new Map(
        rows.map((row) => [
          row.id,
          [
            { field: "notes", text: row.notes ?? "", isPrivate: true },
            ...row.lines.map((line) => ({
              field: `${LINE_FIELD}${line.id}`,
              text: line.text,
              isPrivate: true,
            })),
          ],
        ]),
      );
    }
  }
}

function textOf(
  model: SourceModel,
  field: string,
  text: string | null,
): SourceText {
  return {
    field,
    text: text ?? "",
    isPrivate: !isPublicReferenceField(model, field),
  };
}

const CARD_FIELD = "card.";
const LINE_FIELD = "line.";

/** Writes new values for some of a source record's texts (see readSourceTexts). */
export async function writeSourceTexts(
  db: Db,
  model: SourceModel,
  id: string,
  values: Record<string, string>,
): Promise<void> {
  const own: Record<string, string> = {};
  let sectionsWritten = false;
  for (const [field, text] of Object.entries(values)) {
    if (!field.startsWith(SECTION_FIELD)) {
      own[field] = text;
      continue;
    }
    await db.textSection.update({
      where: { id: field.split(".")[2]! },
      data: { body: text },
    });
    sectionsWritten = true;
  }
  if (Object.keys(own).length) await writeFieldTexts(db, model, id, own);
  if (sectionsWritten) await touchRecord(db, model, id);
}

/**
 * Marks a record as changed, when only a secret section of it was written.
 * Timeline events don't store when they changed.
 */
async function touchRecord(
  db: Db,
  model: SourceModel,
  id: string,
): Promise<void> {
  const change = { where: { id }, data: { updatedAt: new Date() } };
  if (model === "Entity") await db.entity.update(change);
  if (model === "LoreArticle") await db.loreArticle.update(change);
}

async function writeFieldTexts(
  db: Db,
  model: SourceModel,
  id: string,
  values: Record<string, string>,
): Promise<void> {
  if (model === "Entity") {
    const { voiceNotes, ...entityFields } = values;
    if (Object.keys(entityFields).length) {
      await db.entity.update({ where: { id }, data: entityFields });
    }
    if (voiceNotes !== undefined) {
      await db.character.update({
        where: { entityId: id },
        data: { voiceNotes },
      });
    }
    return;
  }
  if (model === "LoreArticle") {
    await writeLoreArticleTexts(db, id, values);
    return;
  }
  if (model === "Quest" || model === "Conversation") {
    await writeOwnAndPartTexts(db, model, id, values);
    return;
  }
  const delegate = {
    LoreArticle: db.loreArticle,
    TimelineEvent: db.timelineEvent,
    Plotline: db.plotline,
    PlotPoint: db.plotPoint,
    Work: db.work,
    Chapter: db.chapter,
    Scene: db.scene,
  }[model] as unknown as {
    update(args: {
      where: { id: string };
      data: Record<string, string>;
    }): Promise<unknown>;
  };
  await delegate.update({ where: { id }, data: values });
}

/** Writes article content and infobox values ("infobox.<index>"). */
async function writeLoreArticleTexts(
  db: Db,
  id: string,
  values: Record<string, string>,
): Promise<void> {
  const data: Prisma.LoreArticleUpdateInput = {};
  if (values.content !== undefined) data.content = values.content;
  const infoboxValues = Object.entries(values).filter(([field]) =>
    field.startsWith("infobox."),
  );
  if (infoboxValues.length) {
    const row = await db.loreArticle.findUniqueOrThrow({
      where: { id },
      select: { infobox: true },
    });
    const infobox = infoboxOf(row.infobox);
    for (const [field, value] of infoboxValues) {
      const fact = infobox[Number(field.slice("infobox.".length))];
      if (fact) fact.value = value;
    }
    data.infobox = infobox.map((fact) => ({ ...fact }));
  }
  await db.loreArticle.update({ where: { id }, data });
}

/** Writes a quest's or conversation's own texts and those of its parts. */
async function writeOwnAndPartTexts(
  db: Db,
  model: "Quest" | "Conversation",
  id: string,
  values: Record<string, string>,
): Promise<void> {
  // Set by hand: a change to only a card or a line also changes the record.
  const own: Record<string, string | Date> = { updatedAt: new Date() };
  for (const [field, value] of Object.entries(values)) {
    if (field.startsWith(CARD_FIELD)) {
      await db.questNode.update({
        where: { id: field.slice(CARD_FIELD.length) },
        data: { description: value },
      });
    } else if (field.startsWith(LINE_FIELD)) {
      await db.conversationLine.update({
        where: { id: field.slice(LINE_FIELD.length) },
        data: { text: value },
      });
    } else {
      own[field] = value;
    }
  }
  if (model === "Quest") await db.quest.update({ where: { id }, data: own });
  else await db.conversation.update({ where: { id }, data: own });
}

function keysOf(target: string): { targetKey: string; nameKey: string | null } {
  const { prefix, name } = splitTarget(target);
  return {
    targetKey: referenceKey(target),
    nameKey: prefix ? referenceKey(name) : null,
  };
}

/**
 * Replaces the index rows for one source record with what its text holds now.
 * Call it inside the transaction that wrote the record. A record that no
 * longer exists simply ends up with no rows.
 */
export async function reindexSource(
  db: Db,
  projectId: string,
  model: SourceModel,
  id: string,
): Promise<void> {
  await reindexSources(db, projectId, model, [id]);
}

/** Does the same for several records of one kind (see reindexSource). */
export async function reindexSources(
  db: Db,
  projectId: string,
  model: SourceModel,
  ids: string[],
): Promise<void> {
  await db.contentReference.deleteMany({
    where: { sourceModel: model, sourceId: { in: ids } },
  });
  const data: Prisma.ContentReferenceCreateManyInput[] = [];
  for (const [id, texts] of await readTextsOfSources(db, model, ids)) {
    for (const { field, text, isPrivate, sectionId } of texts) {
      for (const ref of parseReferences(text)) {
        data.push({
          projectId,
          sourceModel: model,
          sourceId: id,
          [SOURCE_FK[model]]: id,
          field,
          position: ref.start,
          target: ref.target,
          label: ref.label,
          ...keysOf(ref.target),
          isPrivate,
          sectionId,
        });
      }
    }
  }
  if (data.length) await db.contentReference.createMany({ data });
}

// ── Resolution ───────────────────────────────────────────────────────────

export type TargetKind = ReferenceTargetKind;
export type TargetInfo = ReferenceTarget;
export type Resolution = ReferenceResolution;

interface PrefixMatcher {
  kind: TargetKind;
  itemTypeId?: string;
}

const BUILT_IN_PREFIXES: Record<string, PrefixMatcher> = {
  character: { kind: "CHARACTER" },
  location: { kind: "LOCATION" },
  organization: { kind: "ORGANIZATION" },
  item: { kind: "ITEM" },
  lore: { kind: "LORE" },
  event: { kind: "EVENT" },
  quest: { kind: "QUEST" },
};

export interface ProjectPrefixes {
  match(prefix: string): PrefixMatcher | null;
}

export async function loadPrefixes(
  db: Db,
  projectId: string,
): Promise<ProjectPrefixes> {
  const types = await db.itemType.findMany({
    where: { projectId },
    select: { id: true, name: true },
  });
  const custom = new Map(types.map((t) => [referenceKey(t.name), t.id]));
  return {
    match(prefix) {
      const key = referenceKey(prefix);
      const itemTypeId = custom.get(key);
      if (itemTypeId) return { kind: "ITEM", itemTypeId };
      return BUILT_IN_PREFIXES[key] ?? null;
    },
  };
}

interface Interpretation {
  key: string;
  matcher: PrefixMatcher | null;
}

/** How a written target reads in this project: a prefixed name, or a plain one. */
export function interpret(
  target: string,
  prefixes: ProjectPrefixes,
): Interpretation {
  const { prefix, name } = splitTarget(target);
  if (prefix) {
    const matcher = prefixes.match(prefix);
    if (matcher) return { key: referenceKey(name), matcher };
  }
  return { key: referenceKey(target), matcher: null };
}

export function accepts(
  matcher: PrefixMatcher | null,
  target: TargetInfo,
): boolean {
  if (!matcher) return true;
  if (matcher.kind !== target.kind) return false;
  return !matcher.itemTypeId || matcher.itemTypeId === target.itemTypeId;
}

/**
 * referenceKey() in SQL, step for step: ASCII whitespace trimmed and collapsed
 * to single spaces, lower-cased, then Unicode NFC (Postgres 13+). E-strings
 * have no \v escape, so vertical tab is written \x0B.
 */
export function referenceKeySql(column: Prisma.Sql): Prisma.Sql {
  return Prisma.sql`normalize(lower(regexp_replace(btrim(${column}, E' \\t\\n\\r\\f\\x0B'), E'[ \\t\\n\\r\\f\\x0B]+', ' ', 'g')), NFC)`;
}

/** Who is resolving: authors see every name, and others the ones shown to them. */
export interface NameVisibility {
  includeSecretNames: SecretsShown;
  /**
   * False where the answer is shown to someone while QUESTS_ENABLED is off:
   * a link to a quest would lead to a page that answers 404.
   */
  includeQuests: boolean;
}

interface EntityTargetRow {
  id: string;
  name: string;
  slug: string;
  type: string;
  summary: string | null;
  imageUrl: string | null;
  itemTypeId: string | null;
  itemTypeSlug: string | null;
  itemTypeName: string | null;
  /** The name that matched: the main name, or one of the entity's other names. */
  matchedName: string;
}

/**
 * The name in a trailing parenthesis, which a reference can use alone:
 * "The Jedi Purge (Order 66)" can be written [[Order 66]]. Null when the
 * name has none.
 */
export function parentheticalAlias(name: string): string | null {
  const match = /\(([^()]+)\)\s*$/.exec(name);
  const alias = match?.[1]?.trim();
  return alias ? alias : null;
}

/** parentheticalAlias() in SQL; null when the name has none. */
function parentheticalAliasSql(column: Prisma.Sql): Prisma.Sql {
  return Prisma.sql`btrim(substring(${column} from '\\(([^()]+)\\)\\s*$'))`;
}

/**
 * How a lookup compares a record's names with written keys: `sql` matches
 * one name column against the keys array `keys`, and `keysOf` gives the keys
 * a name answers to, which sort the matches.
 */
interface NameMatch {
  sql: (column: Prisma.Sql, keys: string[]) => Prisma.Sql;
  keysOf: (name: string) => string[];
}

const EXACT_NAME: NameMatch = {
  sql: (column, keys) => Prisma.sql`${referenceKeySql(column)} = ANY(${keys})`,
  keysOf: (name) => [referenceKey(name)],
};

const ALIAS_NAME: NameMatch = {
  sql: (column, keys) =>
    Prisma.sql`${referenceKeySql(parentheticalAliasSql(column))} = ANY(${keys})`,
  keysOf: (name) => {
    const alias = parentheticalAlias(name);
    return alias ? [referenceKey(alias)] : [];
  },
};

/**
 * Every target in the project with a name that has one of the given keys.
 * Entities match by their main name or any of their other names (only
 * those includeSecretNames counts, for secret ones), listed once per key however
 * many of their names match it.
 */
export async function targetsByKeys(
  db: Db,
  projectId: string,
  keys: string[],
  visibility: NameVisibility,
): Promise<Map<string, TargetInfo[]>> {
  return targetsMatching(db, projectId, keys, visibility, EXACT_NAME);
}

async function targetsMatching(
  db: Db,
  projectId: string,
  keys: string[],
  { includeSecretNames, includeQuests }: NameVisibility,
  match: NameMatch,
): Promise<Map<string, TargetInfo[]>> {
  const byKey = new Map<string, TargetInfo[]>();
  if (!keys.length) return byKey;
  const unique = [...new Set(keys)];

  const [entities, lore, events, quests] = await Promise.all([
    db.$queryRaw<EntityTargetRow[]>`
      SELECT e."id", e."name", e."slug", e."type"::text AS "type", e."summary", e."imageUrl",
             i."itemTypeId", t."slug" AS "itemTypeSlug", t."name" AS "itemTypeName",
             m."name" AS "matchedName"
      FROM "entities" e
      JOIN (
        SELECT "id" AS "entityId", "name" FROM "entities"
        WHERE "projectId" = ${projectId}
        UNION ALL
        SELECT n."entityId", n."name" FROM "entity_names" n
        JOIN "entities" o ON o."id" = n."entityId"
        WHERE o."projectId" = ${projectId}
          ${andShownNames(includeSecretNames)}
      ) m ON m."entityId" = e."id"
      LEFT JOIN "items" i ON i."entityId" = e."id"
      LEFT JOIN "item_types" t ON t."id" = i."itemTypeId"
      WHERE e."projectId" = ${projectId}
        AND ${match.sql(Prisma.sql`m."name"`, unique)}
    `,
    db.$queryRaw<{ id: string; title: string; slug: string }[]>`
      SELECT "id", "title", "slug" FROM "lore_articles"
      WHERE "projectId" = ${projectId}
        AND ${match.sql(Prisma.sql`"title"`, unique)}
    `,
    db.$queryRaw<{ id: string; name: string; description: string | null }[]>`
      SELECT "id", "name", "description" FROM "timeline_events"
      WHERE "projectId" = ${projectId}
        AND ${match.sql(Prisma.sql`"name"`, unique)}
    `,
    includeQuests
      ? db.$queryRaw<QuestTargetRow[]>`
      SELECT "id", "name", "slug", "summary" FROM "quests"
      WHERE "projectId" = ${projectId}
        AND ${match.sql(Prisma.sql`"name"`, unique)}
    `
      : [],
  ]);

  const add = (matchedName: string, info: TargetInfo) => {
    for (const key of match.keysOf(matchedName)) {
      if (!unique.includes(key)) continue;
      const list = byKey.get(key) ?? [];
      if (list.some((t) => t.model === info.model && t.id === info.id)) {
        continue;
      }
      list.push(info);
      byKey.set(key, list);
    }
  };
  for (const e of entities) add(e.matchedName, entityTarget(e));
  for (const a of lore) add(a.title, loreTarget(a));
  for (const ev of events) add(ev.name, eventTarget(ev));
  for (const quest of quests) add(quest.name, questTarget(quest));
  return byKey;
}

export function entityTarget(e: EntityTargetRow): TargetInfo {
  return {
    model: "Entity",
    id: e.id,
    name: e.name,
    slug: e.slug,
    kind: e.type as TargetKind,
    itemTypeId: e.itemTypeId,
    itemTypeSlug: e.itemTypeSlug,
    itemTypeName: e.itemTypeName,
    summary: e.summary,
    // The stored URL; callers replace both with the profile image's via
    // EntityImageUrls.resolve.
    imageUrl: e.imageUrl,
    imageCrop: null,
  };
}

export function loreTarget(a: {
  id: string;
  title: string;
  slug: string;
}): TargetInfo {
  return {
    model: "LoreArticle",
    id: a.id,
    name: a.title,
    slug: a.slug,
    kind: "LORE",
    itemTypeId: null,
    itemTypeSlug: null,
    itemTypeName: null,
    summary: null,
    imageUrl: null,
    imageCrop: null,
  };
}

export function eventTarget(ev: {
  id: string;
  name: string;
  description: string | null;
}): TargetInfo {
  return {
    model: "TimelineEvent",
    id: ev.id,
    name: ev.name,
    slug: null,
    kind: "EVENT",
    itemTypeId: null,
    itemTypeSlug: null,
    itemTypeName: null,
    summary: withoutMarkers(ev.description),
    imageUrl: null,
    imageCrop: null,
  };
}

interface QuestTargetRow {
  id: string;
  name: string;
  slug: string;
  summary: string | null;
}

export function questTarget(quest: QuestTargetRow): TargetInfo {
  return {
    model: "Quest",
    id: quest.id,
    name: quest.name,
    slug: quest.slug,
    kind: "QUEST",
    itemTypeId: null,
    itemTypeSlug: null,
    itemTypeName: null,
    summary: quest.summary,
    imageUrl: null,
    imageCrop: null,
  };
}

/** Most suggestions a reference that names nothing gets. */
const MAX_SUGGESTIONS = 5;
/**
 * Most distinct unresolved names one request gets suggestions for, in the
 * order written. Each one compares against every name in the world, so the
 * cap bounds the cost of a text full of broken references.
 */
export const MAX_SUGGESTED_KEYS = 20;
/** Shortest unresolved name that gets suggestions; shorter ones match too much. */
export const MIN_SUGGESTED_KEY_LENGTH = 3;
/**
 * Longest unresolved name that gets suggestions: the longest a record's name
 * can be (a lore title, 200 characters). A longer written name can't be a
 * near miss of any name, and comparing it costs the most.
 */
export const MAX_SUGGESTED_KEY_LENGTH = 200;

interface SuggestionRow {
  readingId: string;
  distance: number;
}

/** Readings with the same key and type filter get the same suggestions. */
function suggestionId(reading: Interpretation): string {
  return [
    reading.key,
    reading.matcher?.kind ?? "",
    reading.matcher?.itemTypeId ?? "",
  ].join("\n");
}

/**
 * Records with a name similar to each unresolved reading, at most
 * MAX_SUGGESTIONS per reading, closest in length first. A name is similar
 * when it contains the reading ("Order 66" finds "Execute Order 66") or the
 * reading contains it as whole words ("Battle of Yavin IV" finds "Battle of
 * Yavin"). A reading's type prefix limits its suggestions to that type.
 * Only the first MAX_SUGGESTED_KEYS distinct readings of
 * MIN_SUGGESTED_KEY_LENGTH to MAX_SUGGESTED_KEY_LENGTH characters get
 * suggestions, and the per-reading
 * limit is applied in SQL, so the cost is bounded whatever the text holds.
 */
async function suggestTargets(
  db: Db,
  projectId: string,
  readings: Interpretation[],
  { includeSecretNames, includeQuests }: NameVisibility,
): Promise<Map<string, TargetInfo[]>> {
  const chosen = new Map<string, Interpretation>();
  for (const reading of readings) {
    if (chosen.size >= MAX_SUGGESTED_KEYS) break;
    const length = [...reading.key].length;
    if (length < MIN_SUGGESTED_KEY_LENGTH) continue;
    if (length > MAX_SUGGESTED_KEY_LENGTH) continue;
    const id = suggestionId(reading);
    if (!chosen.has(id)) chosen.set(id, reading);
  }
  const out = new Map<string, TargetInfo[]>();
  if (chosen.size === 0) return out;
  const list = [...chosen.values()];
  const ids = [...chosen.keys()];
  const keys = list.map((r) => r.key);
  const kinds = list.map((r) => r.matcher?.kind ?? null);
  const itemTypes = list.map((r) => r.matcher?.itemTypeId ?? null);
  const input = Prisma.sql`unnest(${ids}::text[], ${keys}::text[], ${kinds}::text[], ${itemTypes}::text[]) AS k("id", "key", "kind", "itemTypeId")`;
  const similar = (name: Prisma.Sql) => {
    const norm = referenceKeySql(name);
    return Prisma.sql`(strpos(${norm}, k."key") > 0
      OR (char_length(${norm}) >= ${MIN_SUGGESTED_KEY_LENGTH}
          AND strpos(' ' || k."key" || ' ', ' ' || ${norm} || ' ') > 0))`;
  };
  const distance = (name: Prisma.Sql) =>
    Prisma.sql`abs(char_length(${name}) - char_length(k."key"))`;

  const [entities, lore, events, quests] = await Promise.all([
    db.$queryRaw<(EntityTargetRow & SuggestionRow)[]>`
      SELECT k."id" AS "readingId", s.* FROM ${input}
      CROSS JOIN LATERAL (
        SELECT e."id", e."name", e."slug", e."type"::text AS "type", e."summary", e."imageUrl",
               i."itemTypeId", t."slug" AS "itemTypeSlug", t."name" AS "itemTypeName",
               e."name" AS "matchedName",
               min(${distance(Prisma.sql`m."name"`)})::int AS "distance"
        FROM "entities" e
        JOIN (
          SELECT "id" AS "entityId", "name" FROM "entities"
          WHERE "projectId" = ${projectId}
          UNION ALL
          SELECT n."entityId", n."name" FROM "entity_names" n
          JOIN "entities" o ON o."id" = n."entityId"
          WHERE o."projectId" = ${projectId}
            ${andShownNames(includeSecretNames)}
        ) m ON m."entityId" = e."id"
        LEFT JOIN "items" i ON i."entityId" = e."id"
        LEFT JOIN "item_types" t ON t."id" = i."itemTypeId"
        WHERE e."projectId" = ${projectId}
          AND (k."kind" IS NULL OR e."type"::text = k."kind")
          AND (k."itemTypeId" IS NULL OR i."itemTypeId" = k."itemTypeId")
          AND ${similar(Prisma.sql`m."name"`)}
        GROUP BY e."id", i."itemTypeId", t."slug", t."name"
        ORDER BY "distance", e."name", e."id"
        LIMIT ${MAX_SUGGESTIONS}
      ) s
    `,
    db.$queryRaw<
      ({ id: string; title: string; slug: string } & SuggestionRow)[]
    >`
      SELECT k."id" AS "readingId", s.* FROM ${input}
      CROSS JOIN LATERAL (
        SELECT "id", "title", "slug", ${distance(Prisma.sql`"title"`)} AS "distance"
        FROM "lore_articles"
        WHERE "projectId" = ${projectId}
          AND (k."kind" IS NULL OR k."kind" = 'LORE')
          AND ${similar(Prisma.sql`"title"`)}
        ORDER BY "distance", "title", "id"
        LIMIT ${MAX_SUGGESTIONS}
      ) s
    `,
    db.$queryRaw<
      ({
        id: string;
        name: string;
        description: string | null;
      } & SuggestionRow)[]
    >`
      SELECT k."id" AS "readingId", s.* FROM ${input}
      CROSS JOIN LATERAL (
        SELECT "id", "name", "description", ${distance(Prisma.sql`"name"`)} AS "distance"
        FROM "timeline_events"
        WHERE "projectId" = ${projectId}
          AND (k."kind" IS NULL OR k."kind" = 'EVENT')
          AND ${similar(Prisma.sql`"name"`)}
        ORDER BY "distance", "name", "id"
        LIMIT ${MAX_SUGGESTIONS}
      ) s
    `,
    includeQuests
      ? db.$queryRaw<(QuestTargetRow & SuggestionRow)[]>`
      SELECT k."id" AS "readingId", s.* FROM ${input}
      CROSS JOIN LATERAL (
        SELECT "id", "name", "slug", "summary", ${distance(Prisma.sql`"name"`)} AS "distance"
        FROM "quests"
        WHERE "projectId" = ${projectId}
          AND (k."kind" IS NULL OR k."kind" = 'QUEST')
          AND ${similar(Prisma.sql`"name"`)}
        ORDER BY "distance", "name", "id"
        LIMIT ${MAX_SUGGESTIONS}
      ) s
    `
      : [],
  ]);

  const found = new Map<string, { info: TargetInfo; distance: number }[]>();
  const add = (key: string, distance: number, info: TargetInfo) => {
    const list = found.get(key) ?? [];
    list.push({ info, distance: Number(distance) });
    found.set(key, list);
  };
  for (const e of entities) add(e.readingId, e.distance, entityTarget(e));
  for (const a of lore) add(a.readingId, a.distance, loreTarget(a));
  for (const ev of events) add(ev.readingId, ev.distance, eventTarget(ev));
  for (const quest of quests) {
    add(quest.readingId, quest.distance, questTarget(quest));
  }
  for (const [key, list] of found) {
    out.set(
      key,
      list
        .sort(
          (a, b) => a.distance - b.distance || byModelKindName(a.info, b.info),
        )
        .slice(0, MAX_SUGGESTIONS)
        .map((s) => s.info),
    );
  }
  return out;
}

/**
 * Resolves written targets against the project as it is now. A target that
 * names more than one record, by main name or other name, is ambiguous. A
 * target that names nothing by a whole name resolves by a parenthetical
 * alias instead (see parentheticalAlias), so an exact name always wins.
 *
 * With `suggest`, a target that still names nothing lists records with a
 * similar name as `suggestions` (see suggestTargets), closest in length first.
 */
export async function resolveTargets(
  db: Db,
  projectId: string,
  targets: string[],
  visibility: NameVisibility,
  { suggest = false }: { suggest?: boolean } = {},
): Promise<Map<string, Resolution>> {
  const prefixes = await loadPrefixes(db, projectId);
  const readings = new Map(targets.map((t) => [t, interpret(t, prefixes)]));
  const matchesIn = (
    byKey: Map<string, TargetInfo[]>,
    reading: Interpretation,
  ) =>
    (byKey.get(reading.key) ?? []).filter((t) => accepts(reading.matcher, t));

  const byName = await targetsByKeys(
    db,
    projectId,
    [...readings.values()].map((r) => r.key),
    visibility,
  );
  const unnamed = [...readings.values()].filter(
    (r) => matchesIn(byName, r).length === 0,
  );
  const byAlias = await targetsMatching(
    db,
    projectId,
    unnamed.map((r) => r.key),
    visibility,
    ALIAS_NAME,
  );
  const unmatched = unnamed.filter((r) => matchesIn(byAlias, r).length === 0);
  const similar = suggest
    ? await suggestTargets(db, projectId, unmatched, visibility)
    : new Map<string, TargetInfo[]>();

  const out = new Map<string, Resolution>();
  for (const [target, reading] of readings) {
    const named = matchesIn(byName, reading);
    const matches = named.length ? named : matchesIn(byAlias, reading);
    if (matches.length === 1) {
      out.set(target, { status: "resolved", target: matches[0]! });
    } else if (matches.length > 1) {
      out.set(target, {
        status: "ambiguous",
        candidates: [...matches].sort(byModelKindName),
      });
    } else if (suggest) {
      out.set(target, {
        status: "unresolved",
        suggestions: similar.get(suggestionId(reading)) ?? [],
      });
    } else {
      out.set(target, { status: "unresolved" });
    }
  }
  return out;
}

function byModelKindName(a: TargetInfo, b: TargetInfo): number {
  return (
    a.model.localeCompare(b.model) ||
    a.kind.localeCompare(b.kind) ||
    a.name.localeCompare(b.name) ||
    a.id.localeCompare(b.id)
  );
}

export type { ParsedReference };
