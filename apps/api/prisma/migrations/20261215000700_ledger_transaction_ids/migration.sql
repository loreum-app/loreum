-- Records the Postgres transaction that wrote each history entry, so an
-- incremental project export can find entries that committed after its
-- snapshot whatever their timestamps. The column is added without a default
-- so existing rows stay null (they predate every export cursor) and the table
-- is not rewritten; the default then applies to new rows only.
ALTER TABLE "ledger_entries" ADD COLUMN "xactId" BIGINT;
ALTER TABLE "ledger_entries" ALTER COLUMN "xactId" SET DEFAULT (pg_current_xact_id())::text::bigint;

CREATE INDEX "ledger_entries_projectId_xactId_idx" ON "ledger_entries"("projectId", "xactId");
