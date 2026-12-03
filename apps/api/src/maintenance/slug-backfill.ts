import { Prisma, PrismaClient } from "../../generated/prisma/client";
import {
  generateUniqueProjectSlug,
  generateUniqueSlug,
  slugify,
} from "../common/utils/slug";

/**
 * Re-slugs records whose slug an earlier slugify got wrong.
 *
 * Before slugs kept non-Latin scripts, a name such as "Фортуна" produced an
 * empty slug, and the uniqueness counter then gave "", "-1", "-2", and so on.
 * No slugify output starts with a hyphen or is empty, so those are exactly the
 * broken slugs, and every one of them is replaced. With `includeAccented`,
 * records whose name has an accented Latin letter ("Padmé") and whose slug is
 * not the current slugify output for that name ("padm-amidala" rather than
 * "padme-amidala") are replaced too.
 *
 * New slugs follow the rules of a create or rename: slugify(name), with "-1",
 * "-2", and so on added on a collision. Records are processed oldest first, so
 * the oldest keeps the slug without a counter. Each table is processed in one
 * transaction; a dry run does the same work and rolls it back, so it reports
 * exactly what an applied run would change. Running it again changes nothing.
 *
 * Saved relationship-graph positions are keyed by entity slug, so an entity's
 * saved position moves to its new slug. No other stored data holds slugs:
 * references are indexed by name and record id.
 *
 * The script writes no history entries: history entries are attributed to a
 * person or a connected app, and undoing one would restore a broken address.
 */

export type SlugTable =
  | "project"
  | "entity"
  | "itemType"
  | "era"
  | "loreArticle"
  | "plotline"
  | "work"
  | "map";

export interface SlugChange {
  table: SlugTable;
  id: string;
  /** Null for a project. */
  projectId: string | null;
  name: string;
  from: string;
  to: string;
}

export interface SlugBackfillOptions {
  /** Write the changes. Without it, the run reports them and rolls back. */
  apply: boolean;
  /** Also re-slug names with accented Latin letters. */
  includeAccented: boolean;
}

interface SluggedRow {
  id: string;
  projectId: string | null;
  name: string;
  slug: string;
}

type Tx = Prisma.TransactionClient;

const OLDEST_FIRST = [{ createdAt: "asc" as const }, { id: "asc" as const }];

/** Rows of one table, oldest first, with the name or title as `name`. */
async function rowsOf(tx: Tx, table: SlugTable): Promise<SluggedRow[]> {
  const select = { id: true, projectId: true, slug: true } as const;
  switch (table) {
    case "project":
      return (
        await tx.project.findMany({
          select: { id: true, name: true, slug: true },
          orderBy: OLDEST_FIRST,
        })
      ).map((row) => ({ ...row, projectId: null }));
    case "entity":
      return tx.entity.findMany({
        select: { ...select, name: true },
        orderBy: OLDEST_FIRST,
      });
    case "itemType":
      return tx.itemType.findMany({
        select: { ...select, name: true },
        orderBy: OLDEST_FIRST,
      });
    case "era":
      return tx.era.findMany({
        select: { ...select, name: true },
        orderBy: OLDEST_FIRST,
      });
    case "plotline":
      return tx.plotline.findMany({
        select: { ...select, name: true },
        orderBy: OLDEST_FIRST,
      });
    case "map":
      return tx.map.findMany({
        select: { ...select, name: true },
        orderBy: OLDEST_FIRST,
      });
    case "loreArticle":
      return (
        await tx.loreArticle.findMany({
          select: { ...select, title: true },
          orderBy: OLDEST_FIRST,
        })
      ).map(({ title, ...row }) => ({ ...row, name: title }));
    case "work":
      return (
        await tx.work.findMany({
          select: { ...select, title: true },
          orderBy: OLDEST_FIRST,
        })
      ).map(({ title, ...row }) => ({ ...row, name: title }));
  }
}

async function writeSlug(tx: Tx, table: SlugTable, id: string, slug: string) {
  const args = { where: { id }, data: { slug }, select: { id: true } };
  switch (table) {
    case "project":
      return tx.project.update(args);
    case "entity":
      return tx.entity.update(args);
    case "itemType":
      return tx.itemType.update(args);
    case "era":
      return tx.era.update(args);
    case "loreArticle":
      return tx.loreArticle.update(args);
    case "plotline":
      return tx.plotline.update(args);
    case "work":
      return tx.work.update(args);
    case "map":
      return tx.map.update(args);
  }
}

/** True for a slug no slugify output can be: empty or starting with "-". */
export function isBrokenSlug(slug: string): boolean {
  return slug === "" || slug.startsWith("-");
}

// A Latin letter outside A-Z: "é", "ø", "ß", and so on.
const ACCENTED_LATIN = /(?![A-Za-z])\p{Script=Latin}/u;

/** True when `slug` is slugify(name), possibly with a uniqueness counter. */
function isCurrentSlug(slug: string, name: string): boolean {
  const base = slugify(name);
  return slug === base || new RegExp(`^${base}-\\d+$`, "u").test(slug);
}

function needsNewSlug(row: SluggedRow, includeAccented: boolean): boolean {
  if (isBrokenSlug(row.slug)) return true;
  return (
    includeAccented &&
    ACCENTED_LATIN.test(row.name) &&
    !isCurrentSlug(row.slug, row.name)
  );
}

/** Moves an entity's saved graph position from its old slug to its new one. */
async function moveGraphPosition(
  tx: Tx,
  projectId: string,
  from: string,
  to: string,
) {
  await tx.$executeRaw`
    UPDATE projects
    SET "graphLayout" = ("graphLayout" - ${from}::text)
      || jsonb_build_object(${to}::text, "graphLayout" -> ${from}::text)
    WHERE id = ${projectId} AND jsonb_exists("graphLayout", ${from}::text)
  `;
}

class DryRunRollback extends Error {}

const TABLES: readonly SlugTable[] = [
  "project",
  "entity",
  "itemType",
  "era",
  "loreArticle",
  "plotline",
  "work",
  "map",
];

export async function backfillSlugs(
  prisma: PrismaClient,
  options: SlugBackfillOptions,
): Promise<SlugChange[]> {
  const changes: SlugChange[] = [];
  for (const table of TABLES) {
    const tableChanges: SlugChange[] = [];
    try {
      await prisma.$transaction(
        async (tx) => {
          const rows = await rowsOf(tx, table);
          for (const row of rows) {
            if (!needsNewSlug(row, options.includeAccented)) continue;
            const to =
              row.projectId === null
                ? await generateUniqueProjectSlug(tx, row.name, row.id)
                : await generateUniqueSlug(
                    tx,
                    table,
                    row.name,
                    row.projectId,
                    row.id,
                  );
            if (to === row.slug) continue;
            await writeSlug(tx, table, row.id, to);
            if (table === "entity" && row.projectId) {
              await moveGraphPosition(tx, row.projectId, row.slug, to);
            }
            tableChanges.push({
              table,
              id: row.id,
              projectId: row.projectId,
              name: row.name,
              from: row.slug,
              to,
            });
          }
          if (!options.apply) throw new DryRunRollback();
        },
        { timeout: 120_000 },
      );
    } catch (err) {
      if (!(err instanceof DryRunRollback)) throw err;
    }
    changes.push(...tableChanges);
  }
  return changes;
}
