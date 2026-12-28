-- Expand: when the transaction that wrote a history entry began. Together with
-- its id it names the transaction, also after the database was loaded from a
-- dump, where transaction ids start again. The default is worked out once for
-- the rows that exist, so the table isn't rewritten, and it fills the column
-- in entries that the running release writes. On a lock timeout nothing is
-- changed.

BEGIN;

SET LOCAL lock_timeout = '5s';

ALTER TABLE "ledger_entries"
    ADD COLUMN "xactStartedAt" TIMESTAMPTZ(3) DEFAULT transaction_timestamp();

COMMIT;
