import { Prisma } from "../../generated/prisma/client";
import { referenceKey, rewriteTargets, splitTarget } from "@loreum/references";
import {
  accepts,
  interpret,
  loadPrefixes,
  readSourceTexts,
  RenameableModel,
  SourceModel,
  targetsByKeys,
  writeSourceTexts,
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
  }
}

export interface Rename {
  projectId: string;
  model: RenameableModel;
  targetId: string;
  from: string;
  to: string;
}

/** A source record and the new text for the fields a rename changes. */
export interface PlannedRewrite {
  model: SourceModel;
  id: string;
  /** Reference positions to rewrite, per field, mapped to their new target. */
  changes: Map<string, Map<number, string>>;
}

/**
 * Works out which references pointed at the renamed record under its old name
 * and what they should now say. A reference only counts if, before the rename,
 * it resolved to this record alone: one that was ambiguous, or that named a
 * different record of the same name, is left as written.
 */
export async function planRenameRewrites(
  db: Db,
  rename: Rename,
): Promise<PlannedRewrite[]> {
  const oldKey = referenceKey(rename.from);
  const prefixes = await loadPrefixes(db, rename.projectId);
  const plans = new Map<string, PlannedRewrite>();
  const plan = (
    model: string,
    id: string,
    field: string,
    position: number,
    next: string,
  ) => {
    const key = `${model}:${id}`;
    const entry = plans.get(key) ?? {
      model: model as SourceModel,
      id,
      changes: new Map(),
    };
    const fieldChanges = entry.changes.get(field) ?? new Map<number, string>();
    fieldChanges.set(position, next);
    entry.changes.set(field, fieldChanges);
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
      plan(
        ref.sourceModel,
        ref.sourceId,
        ref.field,
        ref.position,
        `${rename.to}:${name}`,
      );
    }
  } else {
    const targets = await targetsByKeys(db, rename.projectId, [
      referenceKey(rename.to),
      oldKey,
    ]);
    const renamed = (targets.get(referenceKey(rename.to)) ?? []).find(
      (t) => t.id === rename.targetId,
    );
    if (!renamed) return [];
    const others = (targets.get(oldKey) ?? []).filter(
      (t) => t.id !== rename.targetId,
    );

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
      const prefix = reading.matcher ? splitTarget(ref.target).prefix : null;
      plan(
        ref.sourceModel,
        ref.sourceId,
        ref.field,
        ref.position,
        prefix ? `${prefix}:${rename.to}` : rename.to,
      );
    }
  }

  return [...plans.values()].sort((a, b) =>
    a.id < b.id ? -1 : a.id > b.id ? 1 : 0,
  );
}

/**
 * Applies one planned rewrite to the record's current text. References are
 * matched by position and the target as written, so text that moved since
 * the index was built is left alone. Returns null when nothing changes.
 */
export async function applyRewrite(
  db: Db,
  rewrite: PlannedRewrite,
  originalTargets: Map<string, Map<number, string>>,
): Promise<Record<string, string> | null> {
  const texts = await readSourceTexts(db, rewrite.model, rewrite.id);
  if (!texts) return null;
  const values: Record<string, string> = {};
  for (const { field, text } of texts) {
    const changes = rewrite.changes.get(field);
    if (!changes) continue;
    const written = originalTargets.get(field);
    const next = rewriteTargets(text, (ref) => {
      const to = changes.get(ref.start);
      if (to === undefined || written?.get(ref.start) !== ref.target)
        return null;
      return to;
    });
    if (next !== text) values[field] = next;
  }
  if (!Object.keys(values).length) return null;
  await writeSourceTexts(db, rewrite.model, rewrite.id, values);
  return values;
}

/** The targets as written at each planned position, read from the index. */
export async function writtenTargets(
  db: Db,
  rewrite: PlannedRewrite,
): Promise<Map<string, Map<number, string>>> {
  const rows = await db.contentReference.findMany({
    where: { sourceModel: rewrite.model, sourceId: rewrite.id },
    select: { field: true, position: true, target: true },
  });
  const out = new Map<string, Map<number, string>>();
  for (const row of rows) {
    const field = out.get(row.field) ?? new Map<number, string>();
    field.set(row.position, row.target);
    out.set(row.field, field);
  }
  return out;
}
