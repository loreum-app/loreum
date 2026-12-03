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
};

export interface SourceText {
  field: string;
  text: string;
  /** Not a field the public wiki serves (see PUBLIC_REFERENCE_FIELDS). */
  isPrivate: boolean;
}

/** The text fields of a source record that can hold references, as stored now. */
export async function readSourceTexts(
  db: Db,
  model: SourceModel,
  id: string,
): Promise<SourceText[] | null> {
  const fields = (
    row: Record<string, string | null | undefined> | null,
    names: string[],
  ): SourceText[] | null =>
    row
      ? names.map((field) => ({
          field,
          text: row[field] ?? "",
          isPrivate: !isPublicReferenceField(model, field),
        }))
      : null;

  switch (model) {
    case "Entity": {
      const row = await db.entity.findUnique({
        where: { id },
        select: {
          summary: true,
          description: true,
          backstory: true,
          notes: true,
          secrets: true,
          character: { select: { voiceNotes: true } },
        },
      });
      if (!row) return null;
      const { character, ...own } = row;
      return fields({ ...own, voiceNotes: character?.voiceNotes ?? null }, [
        "summary",
        "description",
        "backstory",
        "notes",
        "secrets",
        "voiceNotes",
      ]);
    }
    case "LoreArticle": {
      const row = await db.loreArticle.findUnique({
        where: { id },
        select: { content: true, infobox: true },
      });
      if (!row) return null;
      // Each infobox value is its own field, "infobox.<index>".
      const values = Object.fromEntries(
        infoboxOf(row.infobox).map((fact, index) => [
          `infobox.${index}`,
          fact.value,
        ]),
      );
      return fields({ content: row.content, ...values }, [
        "content",
        ...Object.keys(values),
      ]);
    }
    case "TimelineEvent":
      return fields(
        await db.timelineEvent.findUnique({
          where: { id },
          select: { description: true },
        }),
        ["description"],
      );
    case "Plotline":
      return fields(
        await db.plotline.findUnique({
          where: { id },
          select: { description: true, thematicStatement: true },
        }),
        ["description", "thematicStatement"],
      );
    case "PlotPoint":
      return fields(
        await db.plotPoint.findUnique({
          where: { id },
          select: { description: true },
        }),
        ["description"],
      );
    case "Work":
      return fields(
        await db.work.findUnique({ where: { id }, select: { synopsis: true } }),
        ["synopsis"],
      );
    case "Chapter":
      return fields(
        await db.chapter.findUnique({ where: { id }, select: { notes: true } }),
        ["notes"],
      );
    case "Scene":
      return fields(
        await db.scene.findUnique({
          where: { id },
          select: { description: true, content: true, styleNotes: true },
        }),
        ["description", "content", "styleNotes"],
      );
  }
}

/** Writes new values for some of a source record's text fields. */
export async function writeSourceTexts(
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
  await db.contentReference.deleteMany({
    where: { sourceModel: model, sourceId: id },
  });
  const texts = await readSourceTexts(db, model, id);
  if (!texts) return;

  const data: Prisma.ContentReferenceCreateManyInput[] = [];
  for (const { field, text, isPrivate } of texts) {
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
      });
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

/** Who is resolving: the world's owner sees secret names, the public does not. */
export interface NameVisibility {
  includeSecretNames: boolean;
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
 * Every target in the project with a name that has one of the given keys.
 * Entities match by their main name or any of their other names (only
 * non-secret ones unless includeSecretNames), listed once per key however
 * many of their names match it.
 */
export async function targetsByKeys(
  db: Db,
  projectId: string,
  keys: string[],
  { includeSecretNames }: NameVisibility,
): Promise<Map<string, TargetInfo[]>> {
  const byKey = new Map<string, TargetInfo[]>();
  if (!keys.length) return byKey;
  const unique = [...new Set(keys)];
  const norm = referenceKeySql;

  const [entities, lore, events] = await Promise.all([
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
          ${includeSecretNames ? Prisma.empty : Prisma.sql`AND NOT n."secret"`}
      ) m ON m."entityId" = e."id"
      LEFT JOIN "items" i ON i."entityId" = e."id"
      LEFT JOIN "item_types" t ON t."id" = i."itemTypeId"
      WHERE e."projectId" = ${projectId}
        AND ${norm(Prisma.sql`m."name"`)} = ANY(${unique})
    `,
    db.$queryRaw<{ id: string; title: string; slug: string }[]>`
      SELECT "id", "title", "slug" FROM "lore_articles"
      WHERE "projectId" = ${projectId}
        AND ${norm(Prisma.sql`"title"`)} = ANY(${unique})
    `,
    db.$queryRaw<{ id: string; name: string; description: string | null }[]>`
      SELECT "id", "name", "description" FROM "timeline_events"
      WHERE "projectId" = ${projectId}
        AND ${norm(Prisma.sql`"name"`)} = ANY(${unique})
    `,
  ]);

  const add = (matchedName: string, info: TargetInfo) => {
    const key = referenceKey(matchedName);
    if (!unique.includes(key)) return;
    const list = byKey.get(key) ?? [];
    if (list.some((t) => t.model === info.model && t.id === info.id)) return;
    list.push(info);
    byKey.set(key, list);
  };
  for (const e of entities) {
    add(e.matchedName, {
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
    });
  }
  for (const a of lore) {
    add(a.title, {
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
    });
  }
  for (const ev of events) {
    add(ev.name, {
      model: "TimelineEvent",
      id: ev.id,
      name: ev.name,
      slug: null,
      kind: "EVENT",
      itemTypeId: null,
      itemTypeSlug: null,
      itemTypeName: null,
      summary: ev.description,
      imageUrl: null,
      imageCrop: null,
    });
  }
  return byKey;
}

/**
 * Resolves written targets against the project as it is now. A target that
 * names more than one record, by main name or other name, is ambiguous.
 */
export async function resolveTargets(
  db: Db,
  projectId: string,
  targets: string[],
  visibility: NameVisibility,
): Promise<Map<string, Resolution>> {
  const prefixes = await loadPrefixes(db, projectId);
  const readings = new Map(targets.map((t) => [t, interpret(t, prefixes)]));
  const byKey = await targetsByKeys(
    db,
    projectId,
    [...readings.values()].map((r) => r.key),
    visibility,
  );

  const out = new Map<string, Resolution>();
  for (const [target, reading] of readings) {
    const matches = (byKey.get(reading.key) ?? []).filter((t) =>
      accepts(reading.matcher, t),
    );
    if (matches.length === 1) {
      out.set(target, { status: "resolved", target: matches[0]! });
    } else if (matches.length > 1) {
      const candidates = [...matches].sort(
        (a, b) =>
          a.model.localeCompare(b.model) ||
          a.kind.localeCompare(b.kind) ||
          a.name.localeCompare(b.name) ||
          a.id.localeCompare(b.id),
      );
      out.set(target, { status: "ambiguous", candidates });
    } else {
      out.set(target, { status: "unresolved" });
    }
  }
  return out;
}

export type { ParsedReference };
