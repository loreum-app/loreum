-- Expand: who could read the secret sections that were removed from a text,
-- so that a section that comes back gets its readers back, or its authors are
-- told that it has none. The running release never reads or writes the new
-- table, which is empty, so its indexes and foreign key are built here.
--
-- The columns dropped from "text_documents" were added by the migration
-- before this one, in the same release: no release ever wrote them.

-- The foreign key locks projects against writes. Without a limit, waiting for
-- a long query would make every later write to projects wait too. On a timeout
-- nothing is changed.

BEGIN;

SET LOCAL lock_timeout = '5s';

CREATE TABLE "removed_sections" (
    "id" TEXT NOT NULL,
    "projectId" TEXT NOT NULL,
    "model" TEXT NOT NULL,
    "recordId" TEXT NOT NULL,
    "body" TEXT NOT NULL,
    "grants" JSONB NOT NULL,
    "removedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "removed_sections_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "removed_sections_projectId_idx" ON "removed_sections"("projectId");

CREATE INDEX "removed_sections_recordId_idx" ON "removed_sections"("recordId");

ALTER TABLE "removed_sections" ADD CONSTRAINT "removed_sections_projectId_fkey" FOREIGN KEY ("projectId") REFERENCES "projects"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "text_documents"
    DROP COLUMN "removedSectionIds",
    DROP COLUMN "removedById",
    ADD COLUMN "unsharedSectionIds" TEXT[] DEFAULT ARRAY[]::TEXT[],
    ADD COLUMN "unsavedReason" TEXT,
    ADD COLUMN "unsavedMessage" TEXT;

COMMIT;
