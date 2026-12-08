/**
 * The integration suite empties every table between tests. Pointed at a
 * development database that is a data-loss bug, not a test run: it deletes the
 * worlds you are working on and the sessions your browser holds.
 *
 * So the suite refuses to run destructive SQL unless the database it is
 * connected to is clearly a throwaway test database.
 */

import { parse } from "pg-connection-string";

const TEST_DB_SUFFIX = "_test";

/**
 * The database a Postgres connection URL connects to, or null unless the URL
 * names it explicitly. The name is the one pg-connection-string, the parser
 * pg itself uses, resolves, and the URL's path must agree with it. A guard
 * that read the name some other way could approve one database while pg
 * connected to another: pg drops a fragment ("/lorekeeper#_test" connects to
 * lorekeeper), and a URL without a database path connects to the user's
 * database.
 */
export function databaseNameFromUrl(url: string): string | null {
  try {
    const path = new URL(url).pathname.replace(/^\//, "");
    const database = parse(url).database;
    return database && database === path ? database : null;
  } catch {
    return null;
  }
}

/**
 * Why databaseNameFromUrl read no name from a URL, for error messages. It
 * never includes the URL, which holds the password.
 */
export function unreadDatabaseReason(url: string): string {
  let path: string;
  let database: string | null | undefined;
  try {
    path = new URL(url).pathname.replace(/^\//, "");
    database = parse(url).database;
  } catch {
    return "a URL that can't be parsed";
  }
  if (!database || path === "") return "a URL that doesn't name its database";
  // pg decodes the path ("%5F" reads as "_"). The guards compare the name as
  // written, so a quote or other character can't slip into the SQL that
  // creates or drops the database, and they refuse an encoded name.
  return "a URL whose database name is percent-encoded";
}

/**
 * The URL with its database replaced and any fragment dropped. Edited as a
 * URL, because the user name can contain the database's name. Throws if the
 * result would not connect to `database`.
 */
export function withDatabase(url: string, database: string): string {
  const target = new URL(url);
  target.pathname = `/${database}`;
  target.hash = "";
  const result = target.toString();
  if (databaseNameFromUrl(result) !== database) {
    throw new Error(`Could not point the database URL at "${database}".`);
  }
  return result;
}

/**
 * The test database URL for a configured URL: the URL itself when it names a
 * test database, otherwise the same server with "<name>_test". Throws when
 * the configured URL doesn't name its database.
 */
export function testDatabaseUrlFor(configured: string): string {
  if (isTestDatabaseUrl(configured)) return configured;
  const name = databaseNameFromUrl(configured);
  if (name === null) {
    throw new Error(
      "DATABASE_URL must name its database explicitly, without percent-encoding " +
        "(postgresql://user:password@host:port/name), so the test database can be " +
        `derived from it. It is ${unreadDatabaseReason(configured)}.`,
    );
  }
  return withDatabase(configured, `${name}${TEST_DB_SUFFIX}`);
}

export function isTestDatabaseUrl(url: string | undefined): boolean {
  if (!url) return false;
  const name = databaseNameFromUrl(url);
  return name !== null && name.endsWith(TEST_DB_SUFFIX);
}

/**
 * Throws unless DATABASE_URL names a test database. Call before anything that
 * destroys data.
 */
export function assertTestDatabase(url = process.env.DATABASE_URL): void {
  if (isTestDatabaseUrl(url)) return;

  // Never the URL itself, which holds the password.
  const name = url
    ? (databaseNameFromUrl(url) ?? `(${unreadDatabaseReason(url)})`)
    : "(DATABASE_URL unset)";
  throw new Error(
    `Refusing to run destructive test SQL against "${name}": the database name ` +
      `must end in "${TEST_DB_SUFFIX}". This guard exists because the suite ` +
      `truncates every table, which would delete development data. Point ` +
      `DATABASE_URL at a dedicated test database (see apps/api/.env.test).`,
  );
}
