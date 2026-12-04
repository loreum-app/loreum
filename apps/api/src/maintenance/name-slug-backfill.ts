import type { PrismaClient } from "../../generated/prisma/client";
import { slugify } from "../common/utils/slug";

export interface NameSlugChange {
  id: string;
  name: string;
  slug: string;
}

/**
 * Stores the slug form of every other name saved before slug forms were
 * stored (see EntityName.slug). Names written since store it themselves.
 * Without `apply`, returns the changes and writes nothing. Safe to run again:
 * a second run finds nothing to change.
 */
export async function backfillNameSlugs(
  prisma: Pick<PrismaClient, "entityName">,
  { apply }: { apply: boolean },
): Promise<NameSlugChange[]> {
  const rows = await prisma.entityName.findMany({
    where: { slug: null },
    orderBy: [{ entityId: "asc" }, { position: "asc" }],
    select: { id: true, name: true },
  });
  const changes = rows.map((row) => ({ ...row, slug: slugify(row.name) }));
  if (apply) {
    for (const change of changes) {
      await prisma.entityName.update({
        where: { id: change.id },
        data: { slug: change.slug },
      });
    }
  }
  return changes;
}
