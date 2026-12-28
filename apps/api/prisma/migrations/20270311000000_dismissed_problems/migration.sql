-- The problems of the consistency check that a world's authors dismissed.
-- Expand only: a new table that 0.17 neither reads nor writes.

BEGIN;

-- The foreign key takes a short lock on projects. The migration fails rather
-- than wait behind a long transaction and hold up every other write.
SET LOCAL lock_timeout = '5s';

CREATE TABLE "dismissed_problems" (
    "projectId" TEXT NOT NULL,
    "key" TEXT NOT NULL,
    "dismissedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "dismissed_problems_pkey" PRIMARY KEY ("projectId", "key")
);

ALTER TABLE "dismissed_problems" ADD CONSTRAINT "dismissed_problems_projectId_fkey" FOREIGN KEY ("projectId") REFERENCES "projects"("id") ON DELETE CASCADE ON UPDATE CASCADE;

COMMIT;
