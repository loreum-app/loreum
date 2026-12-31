import { recordRequirements, type RankedRequirement } from "@loreum/references";
import type { LevelRequirement } from "@loreum/types";
import type { Tx } from "../audit/record-snapshot";

const inOrder = { orderBy: { forward: "asc" } } as const;

/**
 * What the world's records need, by id, because of the level lines in its
 * skill trees and tech trees. Records and relationships that the reader can't
 * see count, and only their level or name comes through. Lines of the tree of
 * a hidden record, such as a secret school's, don't. The caller leaves out
 * the hidden records themselves.
 */
export async function loadRequirements(
  db: Tx,
  projectId: string,
  isHidden: (entityId: string) => boolean,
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
        itemTypeId: true,
        linkField: true,
        linkEntityId: true,
        levels: {
          ...inOrder,
          select: { forward: true, level: true, name: true },
        },
        places: { select: { entityId: true, forward: true } },
      },
    })
  ).filter(({ linkEntityId }) => !linkEntityId || !isHidden(linkEntityId));
  if (!layouts.length) return new Map();

  const relationships = await db.relationship.findMany({
    where: { projectId, meaning: { not: null } },
    select: { sourceEntityId: true, targetEntityId: true, meaning: true },
  });
  const typeIds = layouts.flatMap(({ itemTypeId }) => itemTypeId ?? []);
  const items = await db.item.findMany({
    where: { itemTypeId: { in: typeIds } },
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
      cards: layout.places.filter(({ entityId }) => shown.has(entityId)),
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

/** What one record needs, or null for nothing. */
export async function requirementOf(
  db: Tx,
  { projectId, id }: { projectId: string; id: string },
  isHidden: (entityId: string) => boolean,
): Promise<LevelRequirement | null> {
  const found = (await loadRequirements(db, projectId, isHidden)).get(id);
  return found ? { level: found.level, name: found.name } : null;
}
