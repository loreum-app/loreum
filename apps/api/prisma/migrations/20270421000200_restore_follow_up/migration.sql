-- Expand: nullable columns of a table that no running release reads. A restore
-- ends only its own pause, and what follows it is remembered until it is done.
-- On a lock timeout nothing is changed.

BEGIN;

SET LOCAL lock_timeout = '5s';

ALTER TABLE "world_restores"
    ADD COLUMN "pausedUntil" TIMESTAMP(3),
    ADD COLUMN "followUp" JSONB;

COMMIT;
