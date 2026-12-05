import { formerNameIsSecret } from "@loreum/references";
import type { FormerSlug } from "@loreum/types";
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
 * Public reads leave secret names out of step 3, and skip a former slug
 * whose name (the name the entity had while it had the slug) is now one of
 * the entity's secret names, ignoring case and spacing: following it would
 * show which entity the secret name belongs to. A former slug whose name is
 * not kept as an other name at all, or is kept as a public one, still leads
 * to the entity. For former slugs recorded without a name, a secret name
 * whose slug form is the slug counts the same way.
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
      name: true,
      entity: {
        select: {
          names: { where: { secret: true }, select: { name: true } },
        },
      },
    },
  });
  if (former && (includeSecretNames || !formerSlugIsSecret(slug, former))) {
    return former.entityId;
  }

  const owners = await db.entityName.findMany({
    where: {
      slug,
      entity: { projectId },
      ...(includeSecretNames ? {} : { secret: false }),
    },
    distinct: ["entityId"],
    take: 2,
    select: { entityId: true },
  });
  return owners.length === 1 ? owners[0]!.entityId : null;
}

/**
 * The entity's former slugs that still lead to it for its owner, in slug
 * order, with the name the entity had at each and whether the public wiki
 * follows it now. The owner's editor uses them to note, on the entity's
 * secret names, the old addresses that still lead to the page. Owner-only:
 * public responses never carry it.
 */
export async function ownerFormerSlugs(
  db: Tx,
  entity: { id: string; projectId: string },
): Promise<FormerSlug[]> {
  const formers = await db.entityFormerSlug.findMany({
    where: { entityId: entity.id },
    orderBy: { slug: "asc" },
    select: { slug: true, name: true },
  });
  // Lookups run in turn: `db` may be a transaction, which runs one query at
  // a time. Entities have few former slugs.
  const leading: FormerSlug[] = [];
  for (const { slug, name } of formers) {
    const resolve = (includeSecretNames: boolean) =>
      resolveEntitySlug(db, entity.projectId, slug, { includeSecretNames });
    if ((await resolve(true)) !== entity.id) continue;
    leading.push({ slug, name, public: (await resolve(false)) === entity.id });
  }
  return leading;
}

function formerSlugIsSecret(
  slug: string,
  former: { name: string | null; entity: { names: { name: string }[] } },
): boolean {
  const secretNames = former.entity.names.map((n) => n.name);
  if (formerNameIsSecret(former.name, secretNames)) return true;
  return secretNames.some((name) => slugify(name) === slug);
}

/**
 * Records that an entity's slug changed from `from` to `to`, so `from` keeps
 * leading to it. `name` is the name the entity had while it had `from`. A
 * former slug that another entity left earlier now leads to this one
 * instead, unless `keepOtherEntity` is set: undoing a rename passes it, so a
 * slug the rename took over goes back to the entity that gave it up. Does
 * nothing when the slug did not change.
 */
export async function recordFormerSlug(
  db: Tx,
  change: {
    projectId: string;
    entityId: string;
    from: string;
    to: string;
    name: string;
    keepOtherEntity?: boolean;
  },
): Promise<void> {
  const { projectId, entityId, from, to, name } = change;
  if (from === to) return;
  await db.entityFormerSlug.upsert({
    where: { projectId_slug: { projectId, slug: from } },
    create: { projectId, slug: from, entityId, name },
    update: change.keepOtherEntity ? {} : { entityId, name },
  });
}
