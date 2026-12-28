-- Expand: a section is remembered for each world that had it. This only allows
-- more rows than before. The running release inserts without naming the key and
-- never looks one row up by it, so it goes on working. The index exists
-- already, so the lock is held for a moment; on a timeout nothing is changed.

BEGIN;

SET LOCAL lock_timeout = '5s';

ALTER TABLE "removed_sections"
    DROP CONSTRAINT "removed_sections_pkey",
    ADD CONSTRAINT "removed_sections_pkey" PRIMARY KEY USING INDEX "removed_sections_projectId_id_key";

COMMIT;
