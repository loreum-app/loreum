-- Entries recorded before this migration carry display data only, so they
-- stay non-reversible; new entries store the rows needed to reverse them.
ALTER TABLE "ledger_entries" ADD COLUMN "restoreData" JSONB;
ALTER TABLE "ledger_entries" ADD COLUMN "reversible" BOOLEAN NOT NULL DEFAULT false;
