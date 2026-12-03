import type { Tx } from "../audit/record-snapshot";
import { slugify } from "../common/utils/slug";

/*
 * Addresses that lead to an entity besides its current slug.
 *
 * A slug is looked up in this order, and the first match wins:
 * 1. The slug an entity has now.
 * 2. A slug an entity had before a rename (see EntityFormerSlug).
 * 3. The slug form of an other name, when exactly one entity in the world
 *    has an other name with that slug form. A slug that several entities'
 *    names share leads nowhere, as an unknown slug does.
 *
 * Public reads leave secret names out of step 3, and skip a former slug that
 * is also the slug form of one of the entity's secret names: following it
 * would show which entity the secret name belongs to.
 */

/**
 * The id of the entity a slug leads to in a project, or null when it leads to
 * none. `includeSecretNames` is for the world's owner and their AI; the
 * public wiki passes false.
 */
export async function resolveEntitySlug(
  db: Tx,
  projectId: string,
  slug: string,
  { includeSecretNames }: { includeSecretNames: boolean },
): Promise<string | null> {
  const current = await db.entity.findUnique({
    where: { projectId_slug: { projectId, slug } },
    select: { id: true },
  });
  if (current) return current.id;

  const former = await db.entityFormerSlug.findUnique({
    where: { projectId_slug: { projectId, slug } },
    select: {
      entityId: true,
      entity: {
        select: { names: { where: { secret: true }, select: { name: true } } },
      },
    },
  });
  if (
    former &&
    (includeSecretNames ||
      !former.entity.names.some((n) => slugify(n.name) === slug))
  ) {
    return former.entityId;
  }

  // Slug forms are computed here, not in SQL, so they match slugify exactly.
  // This runs only for slugs no entity has, so reading every name is cheap
  // next to how rarely it happens.
  const names = await db.entityName.findMany({
    where: {
      entity: { projectId },
      ...(includeSecretNames ? {} : { secret: false }),
    },
    select: { name: true, entityId: true },
  });
  const owners = new Set(
    names.filter((n) => slugify(n.name) === slug).map((n) => n.entityId),
  );
  return owners.size === 1 ? ([...owners][0] ?? null) : null;
}

/**
 * Records that an entity's slug changed from `from` to `to`, so `from` keeps
 * leading to it. A former slug that another entity left earlier now leads to
 * this one instead. Does nothing when the slug did not change.
 */
export async function recordFormerSlug(
  db: Tx,
  change: { projectId: string; entityId: string; from: string; to: string },
): Promise<void> {
  const { projectId, entityId, from, to } = change;
  if (from === to) return;
  await db.entityFormerSlug.upsert({
    where: { projectId_slug: { projectId, slug: from } },
    create: { projectId, slug: from, entityId },
    update: { entityId },
  });
}
