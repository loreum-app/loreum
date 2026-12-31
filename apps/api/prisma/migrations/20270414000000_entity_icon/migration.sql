-- Expand only: a nullable column that the running release never reads.
-- The icon a record shows when it has no profile image. Null shows its type's.
BEGIN;

-- Adding it locks "entities" for a moment. Give up instead of holding up
-- every other request while waiting for that lock.
SET LOCAL lock_timeout = '5s';

ALTER TABLE "entities" ADD COLUMN "icon" TEXT;

COMMIT;
