import { Prisma } from "../../generated/prisma/client";

/**
 * Which secret other names and status changes a read counts: all of them
 * (authors), none (the public wiki), or those with these ids, which are
 * revealed to the player who reads (see Visibility.shownSecrets).
 */
export type SecretsShown = boolean | ReadonlySet<string>;

/**
 * The condition on a table with `id` and `secret` columns, to spread into a
 * query's `where`. It is an AND rather than a bare OR, so a query's own OR
 * can't replace it.
 */
export function secretRowsWhere(shown: SecretsShown): {
  secret?: false;
  AND?: { OR: ({ secret: false } | { id: { in: string[] } })[] };
} {
  if (shown === true) return {};
  if (shown === false || shown.size === 0) return { secret: false };
  return { AND: { OR: [{ secret: false }, { id: { in: [...shown] } }] } };
}

/** The same as an SQL condition that starts with AND, for the alias `n`. */
export function andShownNames(shown: SecretsShown): Prisma.Sql {
  if (shown === true) return Prisma.empty;
  if (shown === false || shown.size === 0) {
    return Prisma.sql`AND NOT n."secret"`;
  }
  return Prisma.sql`AND (NOT n."secret" OR n."id" = ANY(${[...shown]}))`;
}
