import { BadRequestException } from "@nestjs/common";
import { EntityType, Prisma } from "../../../generated/prisma/client";

function quoteList(values: string[]): string {
  return values.map((v) => `"${v}"`).join(", ");
}

/**
 * Resolves entity slugs to ids in the given order. Any slug that matches no
 * entity in the project is an error: silently dropping it would report success
 * for a link that was never made.
 */
export async function resolveEntitySlugs(
  db: Prisma.TransactionClient,
  projectId: string,
  slugs: string[] | undefined,
  field: string,
): Promise<string[]> {
  const wanted = [...new Set(slugs ?? [])];
  if (!wanted.length) return [];

  const found = await db.entity.findMany({
    where: { projectId, slug: { in: wanted } },
    select: { id: true, slug: true },
  });
  const bySlug = new Map(found.map((e) => [e.slug, e.id]));
  const unknown = wanted.filter((s) => !bySlug.has(s));
  if (unknown.length) {
    throw new BadRequestException(
      `${field} contains unknown entity slug${unknown.length === 1 ? "" : "s"}: ${quoteList(unknown)}.`,
    );
  }
  return wanted.map((s) => bySlug.get(s)!);
}

/** Resolves one entity slug, optionally requiring a specific entity type. */
export async function resolveEntitySlug(
  db: Prisma.TransactionClient,
  projectId: string,
  slug: string,
  field: string,
  type?: EntityType,
): Promise<string> {
  const entity = await db.entity.findUnique({
    where: { projectId_slug: { projectId, slug } },
    select: { id: true, type: true },
  });
  if (!entity) {
    throw new BadRequestException(`${field} "${slug}" matches no entity.`);
  }
  if (type && entity.type !== type) {
    throw new BadRequestException(
      `${field} "${slug}" is a ${entity.type.toLowerCase()}, not a ${type.toLowerCase()}.`,
    );
  }
  return entity.id;
}
