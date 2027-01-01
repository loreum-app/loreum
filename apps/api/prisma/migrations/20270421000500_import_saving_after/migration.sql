-- Expand: a nullable column that the running release doesn't read. On a lock
-- timeout nothing is changed.

BEGIN;

SET LOCAL lock_timeout = '5s';

ALTER TABLE "imports" ADD COLUMN "savingAfter" BIGINT;

COMMIT;
