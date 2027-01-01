/**
 * Creates a throwaway database for the integration suite and drops it
 * afterwards, so tests never touch the development database.
 *
 * The Postgres server from docker-compose is reused; only the database inside
 * it is created and dropped, which takes about a second.
 */
import { execSync } from "child_process";
import { randomUUID } from "crypto";
import Redis from "ioredis";
import path from "path";
import { config } from "dotenv";
import pg from "pg";
import {
  databaseNameFromUrl,
  testDatabaseUrlFor,
  withDatabase,
} from "./db-guard";
import { addHistoryTriggers } from "./history-coverage-triggers";

const apiRoot = path.resolve(__dirname, "../..");

async function withAdminClient(
  url: string,
  fn: (client: pg.Client) => Promise<void>,
): Promise<void> {
  const client = new pg.Client({ connectionString: url });
  await client.connect();
  try {
    await fn(client);
  } finally {
    await client.end();
  }
}

/** Removes the run's queue keys from Redis; a Redis that is down is left. */
async function deleteQueueKeys(prefix: string): Promise<void> {
  const redis = new Redis(process.env.REDIS_URL ?? "redis://localhost:6379", {
    lazyConnect: true,
    maxRetriesPerRequest: 1,
  });
  try {
    await redis.connect();
    let cursor = "0";
    do {
      const [next, keys] = await redis.scan(
        cursor,
        "MATCH",
        `${prefix}:*`,
        "COUNT",
        500,
      );
      cursor = next;
      if (keys.length) await redis.del(...keys);
    } while (cursor !== "0");
  } catch {
    // Nothing to clean when Redis was never reachable.
  } finally {
    redis.disconnect();
  }
}

export default async function globalSetup() {
  // CI supplies a test DATABASE_URL directly; locally we derive one from .env
  // so nobody has to maintain a second connection string by hand.
  if (!process.env.DATABASE_URL) {
    config({ path: path.join(apiRoot, ".env") });
  }

  // The unit-test job (`test:unit`) runs with no database at all. Nothing to
  // provision, and the guard still stops anything that tries to truncate.
  const configured = process.env.DATABASE_URL;
  if (!configured) return;

  // Never reuse the configured database: derive a sibling <name>_test.
  const testUrl = testDatabaseUrlFor(configured);
  const testDb = databaseNameFromUrl(testUrl)!;
  process.env.DATABASE_URL = testUrl;

  const adminUrl = withDatabase(testUrl, "postgres");
  await withAdminClient(adminUrl, async (client) => {
    await client.query(`DROP DATABASE IF EXISTS "${testDb}" WITH (FORCE)`);
    await client.query(`CREATE DATABASE "${testDb}"`);
  });

  // `migrate deploy` (not `db push`): applies the committed migrations, so the
  // test schema is exactly what production gets, and it runs non-interactively.
  execSync("npx prisma migrate deploy", {
    cwd: apiRoot,
    stdio: "inherit",
    env: { ...process.env, DATABASE_URL: testUrl },
  });

  // A new database has no records from before the search index. Without this
  // the app fills it in the background when it starts, and that transaction
  // can deadlock with cleanDatabase, which locks every table.
  await withAdminClient(testUrl, async (client) => {
    await client.query(`UPDATE "search_fills" SET "finishedAt" = now()`);
    await addHistoryTriggers(client);
  });

  // Queues of their own: other Loreum processes on this machine (a dev or
  // review API) share the Redis server, and their workers would otherwise
  // take this run's jobs, and this run's workers theirs.
  const queuePrefix = `loreum-test-${randomUUID().slice(0, 8)}`;
  process.env.BULLMQ_PREFIX = queuePrefix;

  return async () => {
    await withAdminClient(adminUrl, async (client) => {
      await client.query(`DROP DATABASE IF EXISTS "${testDb}" WITH (FORCE)`);
    });
    await deleteQueueKeys(queuePrefix);
  };
}
