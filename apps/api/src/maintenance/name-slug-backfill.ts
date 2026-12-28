import type { PrismaClient } from "../../generated/prisma/client";
import { markHistoryIncomplete } from "../audit/history-rows";
import { fillLegacyNameSlugs } from "../entities/entity-slugs";

export interface NameSlugChange {
  id: string;
  name: string;
  slug: string;
}

/**
 * Stores a slug for every other name saved before slugs were stored (see
 * EntityName.slug), world by world, with the rule a save uses now (see
 * fillLegacyNameSlugs). Names written since store it themselves. Without
 * `apply`, returns the changes and writes nothing. Safe to run again: a second
 * run finds nothing to change.
 */
export async function backfillNameSlugs(
  prisma: PrismaClient,
  { apply }: { apply: boolean },
): Promise<NameSlugChange[]> {
  const projects = await prisma.project.findMany({
    where: { entities: { some: { names: { some: { slug: null } } } } },
    orderBy: { id: "asc" },
    select: { id: true },
  });
  const changes: NameSlugChange[] = [];
  for (const { id } of projects) {
    const filled = await prisma.$transaction(
      async (tx) => {
        const fills = await fillLegacyNameSlugs(tx, id, { apply });
        if (apply && fills.length) await markHistoryIncomplete(tx, [id]);
        return fills;
      },
      { timeout: 120_000 },
    );
    changes.push(...filled);
  }
  return changes;
}
