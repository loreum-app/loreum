import { describe, it, expect, afterAll } from "vitest";
import { readdirSync, readFileSync } from "fs";
import path from "path";
import pg from "pg";
import { assertTestDatabase, databaseNameFromUrl } from "../test/db-guard";

/*
 * Runs the migration history up to the name-slugs migration against a
 * scratch database holding renamed entities and their history, then applies
 * that migration, to check which name each existing former slug gets.
 */

const MIGRATION = "20261212000000_name_slugs";
const migrationsDir = path.resolve(__dirname, "../../prisma/migrations");

function migrationSql(name: string): string {
  return readFileSync(path.join(migrationsDir, name, "migration.sql"), "utf8");
}

function withDatabase(url: string, database: string): string {
  return url.replace(/\/([^/?]+)(\?|$)/, `/${database}$2`);
}

describe("name slugs migration", () => {
  const testUrl = process.env.DATABASE_URL!;
  const base = databaseNameFromUrl(testUrl)!.replace(/_test$/, "");
  const scratchDb = `${base}_name_slugs_migration_test`;
  const adminUrl = withDatabase(testUrl, "postgres");
  let client: pg.Client | undefined;

  async function admin(sql: string) {
    const adminClient = new pg.Client({ connectionString: adminUrl });
    await adminClient.connect();
    try {
      await adminClient.query(sql);
    } finally {
      await adminClient.end();
    }
  }

  afterAll(async () => {
    await client?.end();
    await admin(`DROP DATABASE IF EXISTS "${scratchDb}" WITH (FORCE)`);
  }, 120_000);

  it("names each existing former slug from the newest history entry that shows the entity with it", async () => {
    assertTestDatabase(withDatabase(testUrl, scratchDb));
    await admin(`DROP DATABASE IF EXISTS "${scratchDb}" WITH (FORCE)`);
    await admin(`CREATE DATABASE "${scratchDb}"`);
    client = new pg.Client({
      connectionString: withDatabase(testUrl, scratchDb),
    });
    await client.connect();
    const earlier = readdirSync(migrationsDir, { withFileTypes: true })
      .filter((entry) => entry.isDirectory() && entry.name < MIGRATION)
      .map((entry) => entry.name)
      .sort();
    for (const name of earlier) await client.query(migrationSql(name));

    // Anakin was "Darth Vader", then "Vader", then renamed back and on to
    // "Anakin Skywalker"; "Ben" was renamed before history was kept.
    await client.query(`
      INSERT INTO users (id, email, name, username, "updatedAt")
      VALUES ('u1', 'grace@example.com', 'Grace', 'grace', now());
      INSERT INTO projects (id, name, slug, visibility, "ownerId", "updatedAt")
      VALUES ('p1', 'Galaxy', 'galaxy', 'PUBLIC', 'u1', now());
      INSERT INTO entities (id, "projectId", type, name, slug, "updatedAt")
      VALUES ('anakin', 'p1', 'CHARACTER', 'Anakin Skywalker', 'anakin-skywalker', now()),
             ('obi-wan', 'p1', 'CHARACTER', 'Obi-Wan Kenobi', 'obi-wan-kenobi', now());
      INSERT INTO entity_former_slugs (id, "projectId", slug, "entityId")
      VALUES ('f1', 'p1', 'darth-vader', 'anakin'),
             ('f2', 'p1', 'vader', 'anakin'),
             ('f3', 'p1', 'ben', 'obi-wan');
      INSERT INTO ledger_entries (id, "projectId", "createdAt", operation, "targetModel", "targetId", "beforeData", "afterData", "actorType", "actorId")
      VALUES
        ('l1', 'p1', '2026-12-01T10:00:00Z', 'UPDATE', 'Entity', 'anakin',
         '{"name": "darth vader", "slug": "darth-vader"}', '{"name": "Vader", "slug": "vader"}', 'user', 'u1'),
        ('l2', 'p1', '2026-12-01T11:00:00Z', 'UPDATE', 'Entity', 'anakin',
         '{"name": "Vader", "slug": "vader"}', '{"name": "Darth Vader", "slug": "darth-vader"}', 'user', 'u1'),
        ('l3', 'p1', '2026-12-01T12:00:00Z', 'UPDATE', 'Entity', 'anakin',
         '{"name": "Darth Vader", "slug": "darth-vader"}', '{"name": "Anakin Skywalker", "slug": "anakin-skywalker"}', 'user', 'u1');
    `);

    await client.query(migrationSql(MIGRATION));

    const formerSlugs = await client.query(
      `SELECT slug, "entityId", name FROM entity_former_slugs ORDER BY slug`,
    );
    expect(formerSlugs.rows).toEqual([
      { slug: "ben", entityId: "obi-wan", name: null },
      { slug: "darth-vader", entityId: "anakin", name: "Darth Vader" },
      { slug: "vader", entityId: "anakin", name: "Vader" },
    ]);
  }, 120_000);
});
