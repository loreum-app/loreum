import { Prisma } from "../../generated/prisma/client";
import { referenceKey, rewriteTargets, splitTarget } from "@loreum/references";
import {
  accepts,
  interpret,
  loadPrefixes,
  readTextsOfSources,
  RenameableModel,
  SourceModel,
  TargetInfo,
  targetsByKeys,
  writeTextsOfSources,
} from "./reference-index";

type Db = Prisma.TransactionClient;

/** The current display name of a record that references can point at. */
export async function nameOf(
  db: Db,
  model: RenameableModel,
  id: string,
): Promise<string | null> {
  switch (model) {
    case "Entity":
      return (
        (await db.entity.findUnique({ where: { id }, select: { name: true } }))
          ?.name ?? null
      );
    case "LoreArticle":
      return (
        (
          await db.loreArticle.findUnique({
            where: { id },
            select: { title: true },
          })
        )?.title ?? null
      );
    case "TimelineEvent":
      return (
        (
          await db.timelineEvent.findUnique({
            where: { id },
            select: { name: true },
          })
        )?.name ?? null
      );
    case "ItemType":
      return (
        (
          await db.itemType.findUnique({
            where: { id },
            select: { name: true },
          })
        )?.name ?? null
      );
    case "Quest":
      return (
        (await db.quest.findUnique({ where: { id }, select: { name: true } }))
          ?.name ?? null
      );
  }
}

export interface Rename {
  projectId: string;
  model: RenameableModel;
  targetId: string;
  from: string;
  to: string;
}

/** One reference a rename changes: what it says now and what it will say. */
export interface PlannedChange {
  from: string;
  to: string;
}

/** A source record and the references in it that a rename changes. */
export interface PlannedRewrite extends SourceRecord {
  /** Per field, reference positions mapped to their planned change. */
  changes: Map<string, Map<number, PlannedChange>>;
}

/** The prefix that names a target's own type, for writing it unambiguously. */
export function ownPrefix(target: TargetInfo): string {
  switch (target.kind) {
    case "CHARACTER":
      return "Character";
    case "LOCATION":
      return "Location";
    case "ORGANIZATION":
      return "Organization";
    case "ITEM":
      return target.itemTypeName ?? "Item";
    case "LORE":
      return "Lore";
    case "EVENT":
      return "Event";
    case "QUEST":
      return "Quest";
  }
}

/**
 * Works out which references pointed at the renamed record under its old name
 * and what they should now say. A reference only counts if, before the rename,
 * it resolved to this record alone: one that was ambiguous, or that named a
 * different record of the same name, is left as written. Callers must hold
 * the locks of every source they apply a plan to and plan again under them.
 */
export async function planRenameRewrites(
  db: Db,
  rename: Rename,
): Promise<PlannedRewrite[]> {
  const oldKey = referenceKey(rename.from);
  const prefixes = await loadPrefixes(db, rename.projectId);
  const plans = new Map<string, PlannedRewrite>();
  const plan = (
    ref: {
      sourceModel: string;
      sourceId: string;
      field: string;
      position: number;
      target: string;
    },
    to: string,
  ) => {
    const key = `${ref.sourceModel}:${ref.sourceId}`;
    const entry = plans.get(key) ?? {
      model: ref.sourceModel as SourceModel,
      id: ref.sourceId,
      changes: new Map(),
    };
    const fieldChanges =
      entry.changes.get(ref.field) ?? new Map<number, PlannedChange>();
    fieldChanges.set(ref.position, { from: ref.target, to });
    entry.changes.set(ref.field, fieldChanges);
    plans.set(key, entry);
  };

  if (rename.model === "ItemType") {
    // "[[Spell:Fireball]]" -> "[[Charm:Fireball]]" when the type Spell is renamed.
    const refs = await db.contentReference.findMany({
      where: { projectId: rename.projectId, targetKey: { startsWith: oldKey } },
    });
    for (const ref of refs) {
      const { prefix, name } = splitTarget(ref.target);
      if (!prefix || referenceKey(prefix) !== oldKey) continue;
      plan(ref, `${rename.to}:${name}`);
    }
  } else {
    // Secret names count: the rewrite keeps the owner's references right.
    // So do quests, even while they are off, so that links read the same
    // once they are on again.
    const targets = await targetsByKeys(
      db,
      rename.projectId,
      [referenceKey(rename.to), oldKey],
      { includeSecretNames: true, includeQuests: true },
    );
    const renamed = (targets.get(referenceKey(rename.to)) ?? []).find(
      (t) => t.id === rename.targetId,
    );
    if (!renamed) return [];
    const others = (targets.get(oldKey) ?? []).filter(
      (t) => t.id !== rename.targetId,
    );
    // "Location: Deep" written bare would read as a Location named "Deep".
    const newNameReadsPrefixed =
      interpret(rename.to, prefixes).matcher !== null;

    const refs = await db.contentReference.findMany({
      where: {
        projectId: rename.projectId,
        OR: [{ targetKey: oldKey }, { nameKey: oldKey }],
      },
    });
    for (const ref of refs) {
      const reading = interpret(ref.target, prefixes);
      if (reading.key !== oldKey) continue;
      if (!accepts(reading.matcher, renamed)) continue;
      if (others.some((other) => accepts(reading.matcher, other))) continue;
      const prefix = reading.matcher
        ? splitTarget(ref.target).prefix
        : newNameReadsPrefixed
          ? ownPrefix(renamed)
          : null;
      plan(ref, prefix ? `${prefix}:${rename.to}` : rename.to);
    }
  }

  return [...plans.values()].sort((a, b) => sourceOrder(a, b));
}

/** Lock order for source records: by model, then id. */
export function sourceOrder(
  a: { model: string; id: string },
  b: { model: string; id: string },
): number {
  const x = `${a.model}:${a.id}`;
  const y = `${b.model}:${b.id}`;
  return x < y ? -1 : x > y ? 1 : 0;
}

/** A record whose text can hold references. */
export interface SourceRecord {
  model: SourceModel;
  id: string;
}

/**
 * Rewrites the texts of many records with a few queries for each kind of
 * record. `rewrite` returns a text's new value, or the same text to keep it.
 * Resolves to the records that changed, in the order they were given.
 */
export async function rewriteSources<Source extends SourceRecord>(
  db: Db,
  sources: readonly Source[],
  rewrite: (source: Source, field: string, text: string) => string,
): Promise<Source[]> {
  const byModel = new Map<SourceModel, Source[]>();
  for (const source of sources) {
    const alike = byModel.get(source.model);
    if (alike) alike.push(source);
    else byModel.set(source.model, [source]);
  }
  const changed = new Set<Source>();
  for (const [model, alike] of byModel) {
    const texts = await readTextsOfSources(
      db,
      model,
      alike.map(({ id }) => id),
    );
    const values = new Map<string, Record<string, string>>();
    for (const source of alike) {
      for (const { field, text } of texts.get(source.id) ?? []) {
        const next = rewrite(source, field, text);
        if (next === text) continue;
        values.set(source.id, { ...values.get(source.id), [field]: next });
        changed.add(source);
      }
    }
    if (values.size) await writeTextsOfSources(db, model, values);
  }
  return sources.filter((source) => changed.has(source));
}

/**
 * Applies plans to the records' current texts. A reference changes only if it
 * still sits at the planned position with the planned target, so the caller's
 * locks plus a fresh plan guarantee nothing else is rewritten. Resolves to the
 * plans that changed their record.
 */
export function applyRewrites(
  db: Db,
  plans: readonly PlannedRewrite[],
): Promise<PlannedRewrite[]> {
  return rewriteSources(db, plans, (plan, field, text) => {
    const changes = plan.changes.get(field);
    if (!changes) return text;
    return rewriteTargets(text, (ref) => {
      const change = changes.get(ref.start);
      return change && change.from === ref.target ? change.to : null;
    });
  });
}
