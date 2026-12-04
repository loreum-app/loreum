/**
 * Shared settings for the MCP evaluation scripts: command-line parsing, the
 * eval database URL, and the guard that keeps the harness away from any
 * database that is not a throwaway test database.
 */
import { readFileSync } from "fs";
import path from "path";
import { parse as parseEnv } from "dotenv";

const TEST_DB_SUFFIX = "_test";

/** The harness folder's API package (apps/api), the default --api-dir. */
export const HARNESS_API_DIR = path.resolve(__dirname, "..", "..");

/** Parses `--name value` and `--flag` arguments. */
export function parseArgs(argv: string[]): Map<string, string> {
  const args = new Map<string, string>();
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i]!;
    if (!arg.startsWith("--")) throw new Error(`Unexpected argument "${arg}"`);
    const next = argv[i + 1];
    if (next === undefined || next.startsWith("--")) {
      args.set(arg.slice(2), "true");
    } else {
      args.set(arg.slice(2), next);
      i++;
    }
  }
  return args;
}

export function requireArg(args: Map<string, string>, name: string): string {
  const value = args.get(name);
  if (!value) throw new Error(`Missing required argument --${name}`);
  return value;
}

/** Reads one variable from an API package's .env file. */
export function readApiEnv(apiDir: string, name: string): string {
  const env = parseEnv(readFileSync(path.join(apiDir, ".env")));
  const value = env[name];
  if (!value) throw new Error(`${name} is not set in ${apiDir}/.env`);
  return value;
}

/**
 * Throws unless the name ends in "_test". Every script calls this before it
 * connects, so a typo cannot point the harness at the development database.
 */
export function assertEvalDatabaseName(dbName: string): void {
  if (!/^[A-Za-z0-9_]+$/.test(dbName) || !dbName.endsWith(TEST_DB_SUFFIX)) {
    throw new Error(
      `Refusing to use database "${dbName}": the eval harness truncates every ` +
        `table, so the name must end in "${TEST_DB_SUFFIX}".`,
    );
  }
}

/**
 * The eval database URL: the .env DATABASE_URL with only the database name
 * replaced. The user name can contain the dev database's name, so the URL is
 * edited as a URL, never by substring replacement.
 */
export function evalDatabaseUrl(apiDir: string, dbName: string): string {
  assertEvalDatabaseName(dbName);
  const url = new URL(readApiEnv(apiDir, "DATABASE_URL"));
  url.pathname = `/${dbName}`;
  const result = url.toString();
  if (databaseNameFromUrl(result) !== dbName) {
    throw new Error(`Could not point DATABASE_URL at "${dbName}"`);
  }
  return result;
}

export function databaseNameFromUrl(url: string): string {
  return decodeURIComponent(new URL(url).pathname.replace(/^\//, ""));
}

/** A database URL with the password hidden, for logs. */
export function maskUrl(url: string): string {
  const parsed = new URL(url);
  if (parsed.password) parsed.password = "***";
  return parsed.toString();
}
