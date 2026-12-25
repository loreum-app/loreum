import type pg from "pg";
import { UNRECORDED_TABLES } from "./unrecorded-tables";

/**
 * In the test database only: notes every changed row of a recorded table, with
 * its transaction and whether a request to the API made the change (see
 * history-coverage.ts). It also notes each new history entry, which a test may
 * delete before the check, and entries that a test rewrites.
 */
export async function addHistoryTriggers(client: pg.Client): Promise<void> {
  await client.query(`
    CREATE SCHEMA history_check;
    CREATE UNLOGGED TABLE history_check.changed_rows (
      id bigint GENERATED ALWAYS AS IDENTITY,
      xact bigint NOT NULL,
      request text,
      name text NOT NULL,
      old jsonb,
      new jsonb
    );
    CREATE FUNCTION history_check.note() RETURNS trigger LANGUAGE plpgsql AS $$
    BEGIN
      INSERT INTO history_check.changed_rows (xact, request, name, old, new)
      VALUES (
        pg_current_xact_id()::text::bigint,
        nullif(current_setting('history_check.request', true), ''),
        TG_TABLE_NAME,
        CASE WHEN TG_OP <> 'INSERT' THEN to_jsonb(OLD) END,
        CASE WHEN TG_OP <> 'DELETE' THEN to_jsonb(NEW) END
      );
      RETURN NULL;
    END $$;
    CREATE FUNCTION history_check.note_entry() RETURNS trigger LANGUAGE plpgsql AS $$
    BEGIN
      IF TG_OP = 'INSERT' THEN
        INSERT INTO history_check.changed_rows (xact, name, new)
        VALUES (NEW."xactId", 'ledger_entries', '{}');
      ELSIF NEW."xactId" <> pg_current_xact_id()::text::bigint THEN
        INSERT INTO history_check.changed_rows (xact, name, old)
        VALUES (NEW."xactId", 'ledger_entries', '{}');
      END IF;
      RETURN NULL;
    END $$;
    CREATE TRIGGER note_entry
      AFTER INSERT OR UPDATE OF "beforeData", "afterData", "restoreData", "replacedRows"
      ON ledger_entries FOR EACH ROW WHEN (NEW."xactId" IS NOT NULL)
      EXECUTE FUNCTION history_check.note_entry();`);
  const { rows } = await client.query<{ name: string }>(
    `SELECT tablename AS name FROM pg_tables
     WHERE schemaname = 'public' AND tablename <> ALL($1)`,
    [Object.keys(UNRECORDED_TABLES)],
  );
  for (const { name } of rows) {
    await client.query(
      `CREATE TRIGGER note_change AFTER INSERT OR UPDATE OR DELETE ON "${name}"
       FOR EACH ROW EXECUTE FUNCTION history_check.note()`,
    );
  }
}
