import { describe, it, expect, afterAll } from "vitest";
import { readdirSync, readFileSync } from "fs";
import path from "path";
import pg from "pg";
import { assertTestDatabase, databaseNameFromUrl } from "../test/db-guard";

/*
 * Runs the migration history up to the detached-event migration against a
 * scratch database where event deletes left status changes and name bounds
 * without their events, then applies it, to check which rows get a marker.
 */

const MIGRATION = "20261213000000_detached_event_ids";
const migrationsDir = path.resolve(__dirname, "../../prisma/migrations");

function migrationSql(name: string): string {
  return readFileSync(path.join(migrationsDir, name, "migration.sql"), "utf8");
}

function withDatabase(url: string, database: string): string {
  return url.replace(/\/([^/?]+)(\?|$)/, `/${database}$2`);
}

describe("detached event ids migration", () => {
  const testUrl = process.env.DATABASE_URL!;
  const base = databaseNameFromUrl(testUrl)!.replace(/_test$/, "");
  const scratchDb = `${base}_detached_events_migration_test`;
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

  it("marks each unlinked row with the newest deleted event its history names, and leaves linked rows alone", async () => {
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

    // "old-fall" was deleted, then "fall" twice (its first delete undone
    // in between); "endor" was deleted and the undo linked "deceased" again.
    // "yavin" and "hoth" were deleted in the same millisecond, so their
    // sequence decides which delete is newer.
    await client.query(`
      INSERT INTO users (id, email, name, username, "updatedAt")
      VALUES ('u1', 'grace@example.com', 'Grace', 'grace', now());
      INSERT INTO projects (id, name, slug, visibility, "ownerId", "updatedAt")
      VALUES ('p1', 'Galaxy', 'galaxy', 'PUBLIC', 'u1', now());
      INSERT INTO entities (id, "projectId", type, name, slug, "updatedAt")
      VALUES ('anakin', 'p1', 'CHARACTER', 'Anakin Skywalker', 'anakin-skywalker', now());
      INSERT INTO timeline_events (id, "projectId", name, date, "sortOrder")
      VALUES ('endor', 'p1', 'Battle of Endor', '0023-03-01', 0);
      INSERT INTO entity_names (id, "entityId", name, position, "startDate", "endDate")
      VALUES ('vader', 'anakin', 'Darth Vader', 0, '0019-05-01', '0023-03-01');
      INSERT INTO entity_statuses (id, "entityId", status, position, "eventId", date)
      VALUES ('sith', 'anakin', 'Sith Lord', 0, NULL, '0019-05-01'),
             ('deceased', 'anakin', 'Deceased', 1, 'endor', NULL);
      INSERT INTO ledger_entries (id, "projectId", "createdAt", sequence, operation, "targetModel", "targetId", "restoreData", "undoneByEntryId", "actorType", "actorId")
      VALUES
        ('l1', 'p1', '2026-12-01T09:00:00Z', 1, 'DELETE', 'TimelineEvent', 'old-fall',
         '{"pointers": [{"table": "entityStatus", "field": "eventId", "keys": ["sith"], "value": "old-fall", "expect": null}]}', NULL, 'user', 'u1'),
        ('l2', 'p1', '2026-12-01T10:00:00Z', 2, 'DELETE', 'TimelineEvent', 'fall',
         '{"pointers": [{"table": "entityName", "field": "startEventId", "keys": ["vader"], "value": "fall", "expect": null}, {"table": "entityStatus", "field": "eventId", "keys": ["sith"], "value": "fall", "expect": null}]}', NULL, 'user', 'u1'),
        ('l3', 'p1', '2026-12-01T11:00:00Z', 3, 'DELETE', 'TimelineEvent', 'fall',
         '{"pointers": [{"table": "entityName", "field": "startEventId", "keys": ["vader"], "value": "fall", "expect": null}]}', NULL, 'user', 'u1'),
        ('l4', 'p1', '2026-12-01T12:00:00Z', 4, 'DELETE', 'TimelineEvent', 'endor',
         '{"pointers": [{"table": "entityStatus", "field": "eventId", "keys": ["deceased"], "value": "endor", "expect": null}]}', NULL, 'user', 'u1'),
        ('l5', 'p1', '2026-12-01T13:00:00Z', 5, 'DELETE', 'TimelineEvent', 'hoth',
         '{"pointers": [{"table": "entityName", "field": "endEventId", "keys": ["vader"], "value": "hoth", "expect": null}]}', NULL, 'user', 'u1'),
        ('l6', 'p1', '2026-12-01T13:00:00Z', 6, 'DELETE', 'TimelineEvent', 'yavin',
         '{"pointers": [{"table": "entityName", "field": "endEventId", "keys": ["vader"], "value": "yavin", "expect": null}]}', NULL, 'user', 'u1'),
        ('l7', 'p1', '2026-12-01T10:30:00Z', 7, 'UNDO', 'TimelineEvent', 'fall', NULL, NULL, 'user', 'u1');
      UPDATE ledger_entries SET "undoneByEntryId" = 'l7' WHERE id = 'l2';
    `);

    await client.query(migrationSql(MIGRATION));

    const statuses = await client.query(
      `SELECT id, "eventId", "detachedEventId" FROM entity_statuses ORDER BY id`,
    );
    expect(statuses.rows).toEqual([
      { id: "deceased", eventId: "endor", detachedEventId: null },
      { id: "sith", eventId: null, detachedEventId: "fall" },
    ]);
    const names = await client.query(
      `SELECT id, "startDetachedEventId", "endDetachedEventId" FROM entity_names`,
    );
    expect(names.rows).toEqual([
      {
        id: "vader",
        startDetachedEventId: "fall",
        endDetachedEventId: "yavin",
      },
    ]);
  }, 120_000);
});
