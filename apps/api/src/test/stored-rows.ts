import type { PrismaService } from "../prisma/prisma.service";

/**
 * The rows of every table but the history, accounts, keys, visits, and those in
 * `leaveOut`, without what a rewritten row gets anew: when it was saved, and
 * the ids in the index of links.
 */
export async function storedRows(
  prisma: PrismaService,
  leaveOut: string[] = [],
): Promise<Record<string, string[]>> {
  const tables = await prisma.$queryRaw<{ name: string }[]>`
    SELECT tablename AS name FROM pg_tables
    WHERE schemaname = 'public'
      AND tablename NOT IN ('_prisma_migrations', 'ledger_entries',
        'notifications', 'users', 'sessions', 'api_keys', 'world_visits')
      AND tablename <> ALL(${leaveOut})
    ORDER BY 1`;
  const stored: Record<string, string[]> = {};
  for (const { name } of tables) {
    const anew =
      name === "content_references" ? "{id,createdAt}" : "{updatedAt}";
    const rows = await prisma.$queryRawUnsafe<{ row: string }[]>(
      `SELECT (to_jsonb(t) - $1::text[])::text AS row FROM "${name}" t
       ORDER BY 1`,
      anew,
    );
    if (rows.length) stored[name] = rows.map(({ row }) => row);
  }
  return stored;
}
