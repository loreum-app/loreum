-- Expand: when an invite last brought a removed member back. Nullable, and the
-- running release ignores it. On a lock timeout nothing is changed.

BEGIN;

SET LOCAL lock_timeout = '5s';

ALTER TABLE "world_members" ADD COLUMN     "rejoinedAt" TIMESTAMP(3);

COMMIT;
