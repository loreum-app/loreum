-- Expand only: a new table that the running release never reads.
BEGIN;

-- The foreign key locks "projects" for a moment. Give up instead of holding
-- up every other request while waiting for that lock.
SET LOCAL lock_timeout = '5s';

CREATE TABLE "unlinked_name_dismissals" (
    "projectId" TEXT NOT NULL,
    "targetModel" TEXT NOT NULL,
    "targetId" TEXT NOT NULL,
    "hash" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "unlinked_name_dismissals_pkey" PRIMARY KEY ("projectId", "targetModel", "targetId", "hash"),
    CONSTRAINT "unlinked_name_dismissals_projectId_fkey" FOREIGN KEY ("projectId") REFERENCES "projects"("id") ON DELETE CASCADE ON UPDATE CASCADE
);

COMMIT;
