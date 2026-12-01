import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { readdirSync, readFileSync } from "fs";
import path from "path";
import pg from "pg";
import { assertTestDatabase, databaseNameFromUrl } from "../test/db-guard";

/*
 * Runs the migration history up to the public-profiles migration against a
 * scratch database holding pre-existing data, then applies that migration,
 * to check what existing users and worlds look like afterwards.
 */

const MIGRATION = "20261202000000_public_profiles_and_world_credits";
const migrationsDir = path.resolve(__dirname, "../../prisma/migrations");

function migrationSql(name: string): string {
  return readFileSync(path.join(migrationsDir, name, "migration.sql"), "utf8");
}

function withDatabase(url: string, database: string): string {
  return url.replace(/\/([^/?]+)(\?|$)/, `/${database}$2`);
}

describe("public profiles migration", () => {
  const testUrl = process.env.DATABASE_URL!;
  const base = databaseNameFromUrl(testUrl)!.replace(/_test$/, "");
  const templateDb = `${base}_profiles_premigration_test`;
  // One scratch database per test, all dropped at the end: dropping a
  // database forces a checkpoint, which after the rest of the suite can take
  // longer than a test is allowed.
  const scratchDbs: string[] = [];
  const adminUrl = withDatabase(testUrl, "postgres");
  const earlier = readdirSync(migrationsDir, { withFileTypes: true })
    .filter((entry) => entry.isDirectory() && entry.name < MIGRATION)
    .map((entry) => entry.name)
    .sort();
  let client: pg.Client;

  async function admin(sql: string) {
    const adminClient = new pg.Client({ connectionString: adminUrl });
    await adminClient.connect();
    try {
      await adminClient.query(sql);
    } finally {
      await adminClient.end();
    }
  }

  /**
   * Builds the pre-migration database once, as a template: replaying the
   * migration history per test is too slow for the suite's timeouts.
   */
  async function buildTemplate() {
    await admin(`DROP DATABASE IF EXISTS "${templateDb}" WITH (FORCE)`);
    await admin(`CREATE DATABASE "${templateDb}"`);
    const templateClient = new pg.Client({
      connectionString: withDatabase(testUrl, templateDb),
    });
    await templateClient.connect();
    try {
      for (const name of earlier)
        await templateClient.query(migrationSql(name));
      await templateClient.query(`
        INSERT INTO users (id, email, name, username, "avatarUrl", "updatedAt")
        VALUES ('u1', 'grace@example.com', 'Grace Googlename', 'grace', 'https://lh3.example/p', now());
        INSERT INTO user_profiles ("userId", "updatedAt") VALUES ('u1', now());
        INSERT INTO projects (id, name, slug, visibility, "ownerId", "updatedAt")
        VALUES ('p1', 'Ashen Reach', 'ashen-reach', 'PUBLIC', 'u1', now()),
               ('p2', 'Hidden Reach', 'hidden-reach', 'UNLISTED', 'u1', now());
      `);
    } finally {
      await templateClient.end();
    }
  }

  async function freshDatabaseBeforeMigration() {
    await client?.end();
    const scratchDb = `${base}_profiles_migration_${scratchDbs.length + 1}_test`;
    assertTestDatabase(withDatabase(testUrl, scratchDb));
    scratchDbs.push(scratchDb);
    await admin(`DROP DATABASE IF EXISTS "${scratchDb}" WITH (FORCE)`);
    await admin(`CREATE DATABASE "${scratchDb}" TEMPLATE "${templateDb}"`);
    client = new pg.Client({
      connectionString: withDatabase(testUrl, scratchDb),
    });
    await client.connect();
  }

  beforeAll(async () => {
    assertTestDatabase(withDatabase(testUrl, templateDb));
    await buildTemplate();
  }, 120_000);

  afterAll(async () => {
    await client?.end();
    for (const db of [...scratchDbs, templateDb]) {
      await admin(`DROP DATABASE IF EXISTS "${db}" WITH (FORCE)`);
    }
  }, 120_000);

  it("leaves every existing world uncredited and every profile unpublished and empty", async () => {
    await freshDatabaseBeforeMigration();

    await client.query(migrationSql(MIGRATION));

    const projects = await client.query(
      `SELECT slug, "creditKind", "creditName", "creditUrl" FROM projects ORDER BY slug`,
    );
    expect(projects.rows).toEqual([
      {
        slug: "ashen-reach",
        creditKind: "NONE",
        creditName: null,
        creditUrl: null,
      },
      {
        slug: "hidden-reach",
        creditKind: "NONE",
        creditName: null,
        creditUrl: null,
      },
    ]);
    const profiles = await client.query(
      `SELECT handle, "displayName", bio, links, "avatarStyle", published FROM user_profiles`,
    );
    expect(profiles.rows).toEqual([
      {
        handle: null,
        displayName: null,
        bio: null,
        links: [],
        avatarStyle: "NONE",
        published: false,
      },
    ]);
  });

  it("stops instead of dropping legacy profile fields that hold data", async () => {
    await freshDatabaseBeforeMigration();
    await client.query(
      `UPDATE user_profiles SET website = 'https://grace.example' WHERE "userId" = 'u1'`,
    );

    await expect(client.query(migrationSql(MIGRATION))).rejects.toThrow(
      /migrate them into links/,
    );
  });
});
