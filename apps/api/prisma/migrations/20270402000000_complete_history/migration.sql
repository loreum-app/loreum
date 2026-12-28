-- Expand: what restoring a world to an earlier moment needs from its history
-- (see docs/superpowers/specs/2026-12-24-world-restore.md). Every column is
-- nullable and unknown to the running release.
--
-- rowsXactId gets its default in a second step. Adding the column with it
-- would rewrite the table, because the default is a different value for each
-- row. This way only new rows get it, also those of the running release, which
-- are still told apart by their missing rowsVersion.

-- Without a limit, waiting for a long query would make every later request on
-- these tables wait too. On a timeout nothing is changed.

BEGIN;

SET LOCAL lock_timeout = '5s';

ALTER TABLE "ledger_entries" ADD COLUMN     "replacedRows" JSONB,
ADD COLUMN     "restoreId" TEXT,
ADD COLUMN     "rowsVersion" INTEGER,
ADD COLUMN     "rowsXactId" BIGINT;

ALTER TABLE "ledger_entries" ALTER COLUMN "rowsXactId" SET DEFAULT ((pg_current_xact_id())::text)::bigint;

ALTER TABLE "projects" ADD COLUMN     "historyCompleteFrom" BIGINT,
ADD COLUMN     "restoringUntil" TIMESTAMP(3);

COMMIT;
