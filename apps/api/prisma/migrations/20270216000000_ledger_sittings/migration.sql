-- Expand: history entries that automatic saves extend (sittings). Nullable
-- columns, and a list with a default. The running release neither reads nor
-- writes them, and an entry it writes gets the defaults, so it is never
-- extended. Constant defaults don't rewrite the table.

-- Without a limit, waiting for a long query would make every later request on
-- ledger_entries wait too. On a timeout nothing is changed.

BEGIN;

SET LOCAL lock_timeout = '5s';

ALTER TABLE "ledger_entries" ADD COLUMN     "contributorUserIds" TEXT[] DEFAULT ARRAY[]::TEXT[],
ADD COLUMN     "lastChangedAt" TIMESTAMP(3),
ADD COLUMN     "sittingOpenedAt" TIMESTAMP(3);

COMMIT;
