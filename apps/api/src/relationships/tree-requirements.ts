import { recordRequirements, type RankedRequirement } from "@loreum/references";
import type { LevelRequirement } from "@loreum/types";
import type { Tx } from "../audit/record-snapshot";

/** A record that needs more than this is worked out with the whole world. */
const MOST_ASKED = 5_000;

const inOrder = { orderBy: { forward: "asc" } } as const;

/**
 * What the world's records need, by id, because of the level lines in its
 * skill trees and tech trees. Records and relationships that the reader can't
 * see count, and only their level or name comes through. Lines of the tree of
 * a hidden record, such as a secret school's, don't. The caller leaves out
 * the hidden records themselves.
 */
export function loadRequirements(
  db: Tx,
  projectId: string,
  isHidden: (entityId: string) => boolean,
): Promise<ReadonlyMap<string, RankedRequirement>> {
  return requirementsOf(db, projectId, isHidden, null);
}

/** What one record needs, or null for nothing. Reads only what it depends on. */
export async function requirementOf(
  db: Tx,
  { projectId, id }: { projectId: string; id: string },
  isHidden: (entityId: string) => boolean,
): Promise<LevelRequirement | null> {
  const found = (await requirementsOf(db, projectId, isHidden, id)).get(id);
  return found ? { level: found.level, name: found.name } : null;
}

/** `only` is the one record that is asked about, or null for all of them. */
async function requirementsOf(
  db: Tx,
  projectId: string,
  isHidden: (entityId: string) => boolean,
  only: string | null,
): Promise<ReadonlyMap<string, RankedRequirement>> {
  const layouts = (
    await db.treeLayout.findMany({
      where: { projectId, levels: { some: {} } },
      // The trees of more records come first; see recordRequirements.
      orderBy: [
        { linkEntityId: { sort: "asc", nulls: "first" } },
        { itemTypeId: { sort: "asc", nulls: "first" } },
        { id: "asc" },
      ],
      select: {
        id: true,
        itemTypeId: true,
        linkField: true,
        linkEntityId: true,
        levels: {
          ...inOrder,
          select: { forward: true, level: true, name: true },
        },
      },
    })
  ).filter(({ linkEntityId }) => !linkEntityId || !isHidden(linkEntityId));
  if (!layouts.length) return new Map();

  // One record depends on its own cards, and on those of all it needs.
  let asked = only === null ? null : await withAllItNeeds(db, projectId, only);
  if (asked && asked.length > MOST_ASKED) asked = null;
  const places = await db.treePlace.findMany({
    where: {
      layoutId: { in: layouts.map(({ id }) => id) },
      ...(asked && { entityId: { in: asked } }),
    },
    select: { layoutId: true, entityId: true, forward: true },
  });
  if (!places.length) return new Map();
  const cardsOf = new Map(
    layouts.map(({ id }): [string, typeof places] => [id, []]),
  );
  for (const place of places) cardsOf.get(place.layoutId)!.push(place);

  const relationships = await db.relationship.findMany({
    where: {
      projectId,
      meaning: { not: null },
      ...(asked && {
        OR: [
          { sourceEntityId: { in: asked } },
          { targetEntityId: { in: asked } },
        ],
      }),
    },
    select: { sourceEntityId: true, targetEntityId: true, meaning: true },
  });
  const typeIds = layouts.flatMap(({ itemTypeId }) => itemTypeId ?? []);
  const items = await db.item.findMany({
    where: {
      itemTypeId: { in: typeIds },
      ...(asked && {
        entityId: {
          in: [
            ...new Set([
              ...asked,
              ...relationships.flatMap((rel) => [
                rel.sourceEntityId,
                rel.targetEntityId,
              ]),
            ]),
          ],
        },
      }),
    },
    select: {
      entityId: true,
      itemTypeId: true,
      fields: layouts.some(({ linkField }) => linkField !== null),
    },
  });

  // A record that left a tree keeps its place there, and no longer counts.
  // The cards of a tree are its own records and those a line joins to them.
  const trees = layouts.map((layout) => {
    const { itemTypeId, linkField, linkEntityId } = layout;
    const own =
      itemTypeId === null
        ? null
        : new Set(
            items
              .filter(
                (item) =>
                  item.itemTypeId === itemTypeId &&
                  (linkField === null ||
                    (item.fields as Record<string, unknown> | null)?.[
                      linkField
                    ] === linkEntityId),
              )
              .map(({ entityId }) => entityId),
          );
    const shown = new Set(own);
    for (const { sourceEntityId, targetEntityId } of relationships) {
      if (own && !own.has(sourceEntityId) && !own.has(targetEntityId)) continue;
      shown.add(sourceEntityId).add(targetEntityId);
    }
    return {
      lines: layout.levels,
      cards: cardsOf
        .get(layout.id)!
        .filter(({ entityId }) => shown.has(entityId)),
    };
  });
  return recordRequirements(
    trees,
    relationships
      .filter(({ meaning }) => meaning === "needs")
      .map(({ sourceEntityId, targetEntityId }) => ({
        needing: sourceEntityId,
        needed: targetEntityId,
      })),
  );
}

/** A record and all it needs, however far back. A ring ends the search. */
async function withAllItNeeds(
  db: Tx,
  projectId: string,
  id: string,
): Promise<string[]> {
  const rows = await db.$queryRaw<{ id: string }[]>`
    WITH RECURSIVE "needed"("id") AS (
      SELECT ${id}::text
      UNION
      SELECT "rel"."targetEntityId"
      FROM "needed"
      JOIN "relationships" "rel" ON "rel"."sourceEntityId" = "needed"."id"
      WHERE "rel"."projectId" = ${projectId} AND "rel"."meaning" = 'needs'
    )
    SELECT "id" FROM "needed"`;
  return rows.map((row) => row.id);
}
