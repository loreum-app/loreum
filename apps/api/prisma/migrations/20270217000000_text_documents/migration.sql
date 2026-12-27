-- Expand: the shared documents of texts that authors edit together. Expand
-- only: the running release never reads or writes the new table, and the text
-- columns it writes stay the source of what everyone reads. The table is
-- empty, so its indexes and foreign key are built here.

-- The foreign key locks projects against writes. Without a limit, waiting for
-- a long query would make every later write to projects wait too. On a timeout
-- nothing is changed.

BEGIN;

SET LOCAL lock_timeout = '5s';

CREATE TABLE "text_documents" (
    "id" TEXT NOT NULL,
    "projectId" TEXT NOT NULL,
    "model" TEXT NOT NULL,
    "targetId" TEXT NOT NULL,
    "field" TEXT NOT NULL,
    "epoch" TEXT NOT NULL,
    "schemaVersion" INTEGER NOT NULL,
    "version" INTEGER NOT NULL DEFAULT 1,
    "tables" BOOLEAN NOT NULL,
    "state" BYTEA NOT NULL,
    "syncedText" TEXT NOT NULL,
    "syncedSections" JSONB NOT NULL,
    "removedSectionIds" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "removedById" TEXT,
    "unsavedState" BYTEA,
    "unsavedByIds" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "damagedState" BYTEA,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "text_documents_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "text_documents_projectId_idx" ON "text_documents"("projectId");

CREATE UNIQUE INDEX "text_documents_model_targetId_field_key" ON "text_documents"("model", "targetId", "field");

ALTER TABLE "text_documents" ADD CONSTRAINT "text_documents_projectId_fkey" FOREIGN KEY ("projectId") REFERENCES "projects"("id") ON DELETE CASCADE ON UPDATE CASCADE;

COMMIT;
