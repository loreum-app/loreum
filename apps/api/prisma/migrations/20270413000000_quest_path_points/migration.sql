-- Expand only: a nullable column that the running release never reads.
BEGIN;

-- Adding it locks "quest_paths" for a moment. Give up instead of holding up
-- every other request while waiting for that lock.
SET LOCAL lock_timeout = '5s';

ALTER TABLE "quest_paths" ADD COLUMN "points" JSONB;

COMMIT;
