-- Expand: which import wrote a history entry, so that the history can show an
-- import as one entry. The column is nullable and unknown to the running
-- release. Without a limit, waiting for a long query would make every later
-- request on the table wait too. On a timeout nothing is changed.

BEGIN;

SET LOCAL lock_timeout = '5s';

ALTER TABLE "ledger_entries" ADD COLUMN     "importId" TEXT;

COMMIT;
