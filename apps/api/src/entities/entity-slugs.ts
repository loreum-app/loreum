import { formerNameIsSecret } from "@loreum/references";
import type { FormerSlug } from "@loreum/types";
import type { Tx } from "../audit/record-snapshot";
import { slugify } from "../common/utils/slug";
import { secretRowsWhere, type SecretsShown } from "./shown-secrets";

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
 * none. `includeSecretNames` says which secret names count: all of them for
 * the world's authors and their AI, none for the public wiki, and those
 * revealed to them for a player.
 */
export async function resolveEntitySlug(
  db: Tx,
  projectId: string,
  slug: string,
  { includeSecretNames }: { includeSecretNames: SecretsShown },
): Promise<string | null> {
  const current = await db.entity.findUnique({
    where: { projectId_slug: { projectId, slug } },
    select: { id: true },
  });
  if (current) return current.id;

  const revealed =
    typeof includeSecretNames === "boolean" ? [] : [...includeSecretNames];
  const former = await db.entityFormerSlug.findUnique({
    where: { projectId_slug: { projectId, slug } },
    select: {
      entityId: true,
      name: true,
      entity: {
        select: {
          names: {
            where: { secret: true, id: { notIn: revealed } },
            select: { name: true },
          },
        },
      },
    },
  });
  if (
    former &&
    (includeSecretNames === true || !formerSlugIsSecret(slug, former))
  ) {
    return former.entityId;
  }

  const owners = await db.entityName.findMany({
    where: {
      slug,
      entity: { projectId },
      ...secretRowsWhere(includeSecretNames),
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

/*
 * Slugs for other names. An other name's slug is its slug form, with the
 * counter rule entity slugs use (base, base-1, base-2, ...) when that address
 * already leads to another entity by a step that wins over names: its current
 * slug or a former slug. Other entities' other names don't count, so a name
 * two entities share still leads nowhere. A name keeps its stored slug while
 * its text is unchanged and the slug still leads to no other entity, so its
 * address stays put. New entity slugs skip other entities' public name slugs
 * (see uniqueEntitySlug), so a later entity can't take a name's address.
 */

/**
 * Whether `slug` leads to an entity other than `entityId` ahead of names: as
 * that entity's current slug or one of its former slugs.
 */
async function leadsAheadOfNames(
  db: Tx,
  projectId: string,
  entityId: string,
  slug: string,
): Promise<boolean> {
  const current = await db.entity.findUnique({
    where: { projectId_slug: { projectId, slug } },
    select: { id: true },
  });
  if (current) return current.id !== entityId;
  const former = await db.entityFormerSlug.findUnique({
    where: { projectId_slug: { projectId, slug } },
    select: { entityId: true },
  });
  return former !== null && former.entityId !== entityId;
}

/** The first of base, base-1, base-2, ... that `taken` doesn't reject. */
async function firstFree(
  base: string,
  taken: (slug: string) => Promise<boolean>,
): Promise<string> {
  let slug = base;
  for (let counter = 1; await taken(slug); counter++) {
    slug = `${base}-${counter}`;
  }
  return slug;
}

/**
 * The slug an other name of `entityId` is saved with. `stored` is the row's
 * stored name and slug when the save updates a row.
 */
export async function otherNameSlug(
  db: Tx,
  projectId: string,
  entityId: string,
  name: string,
  stored?: { name: string; slug: string | null },
): Promise<string> {
  const taken = (slug: string) =>
    leadsAheadOfNames(db, projectId, entityId, slug);
  const base = slugify(name);
  if (
    stored?.slug != null &&
    slugify(stored.name) === base &&
    !(await taken(stored.slug))
  ) {
    return stored.slug;
  }
  return firstFree(base, taken);
}

export interface NameSlugFill {
  id: string;
  name: string;
  slug: string;
}

/**
 * Gives a project's other names that were saved before names had slugs the
 * slug a save would give them now (see otherNameSlug), so their addresses are
 * stored and stable. The name-slug backfill runs it; it writes no history
 * entries. Without `apply`, returns the slugs and writes nothing. A second
 * run finds nothing to fill.
 */
export async function fillLegacyNameSlugs(
  db: Tx,
  projectId: string,
  { apply }: { apply: boolean },
): Promise<NameSlugFill[]> {
  const rows = await db.entityName.findMany({
    where: { slug: null, entity: { projectId } },
    orderBy: [{ entityId: "asc" }, { position: "asc" }],
    select: { id: true, name: true, entityId: true },
  });
  const fills: NameSlugFill[] = [];
  for (const row of rows) {
    const slug = await otherNameSlug(db, projectId, row.entityId, row.name);
    fills.push({ id: row.id, name: row.name, slug });
    if (apply) {
      await db.entityName.update({ where: { id: row.id }, data: { slug } });
    }
  }
  return fills;
}

/**
 * A slug for an entity named `name` that no other entity in the project has
 * as its slug or as a public other name's slug.
 */
export async function uniqueEntitySlug(
  db: Tx,
  projectId: string,
  name: string,
  entityId?: string,
): Promise<string> {
  const others = entityId ? { id: { not: entityId } } : {};
  return firstFree(slugify(name), async (slug) => {
    const entity = await db.entity.findFirst({
      where: { projectId, slug, ...others },
      select: { id: true },
    });
    if (entity) return true;
    const name = await db.entityName.findFirst({
      where: { slug, secret: false, entity: { projectId, ...others } },
      select: { id: true },
    });
    return name !== null;
  });
}
