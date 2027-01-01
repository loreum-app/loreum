-- Imports: files that a person brings into a world. Expand only: a new table
-- that the running release never reads. It is empty, so its indexes and
-- foreign keys are built here. The foreign keys lock users and projects for a
-- moment; without a limit, waiting for a long query would make every later
-- request on those tables wait too. On a timeout nothing is changed.

BEGIN;

SET LOCAL lock_timeout = '5s';

CREATE TYPE "ImportState" AS ENUM ('READING', 'READY', 'SAVING', 'DONE', 'UNDOING', 'FAILED');

CREATE TABLE "imports" (
    "id" TEXT NOT NULL,
    "userId" TEXT,
    "projectId" TEXT,
    "newWorldName" TEXT,
    "state" "ImportState" NOT NULL DEFAULT 'READING',
    "source" TEXT,
    "files" JSONB NOT NULL,
    "pictureCount" INTEGER NOT NULL DEFAULT 0,
    "choices" JSONB NOT NULL DEFAULT '{}',
    "readyChoices" JSONB,
    "tables" JSONB NOT NULL DEFAULT '[]',
    "confirmed" JSONB,
    "saved" JSONB NOT NULL DEFAULT '{}',
    "result" JSONB,
    "progressDone" INTEGER NOT NULL DEFAULT 0,
    "progressTotal" INTEGER NOT NULL DEFAULT 0,
    "savingRun" TEXT,
    "savingSince" TIMESTAMP(3),
    "savingFrom" INTEGER NOT NULL DEFAULT 0,
    "error" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "expiresAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "imports_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "imports_userId_createdAt_idx" ON "imports"("userId", "createdAt");
CREATE INDEX "imports_projectId_idx" ON "imports"("projectId");
CREATE INDEX "imports_expiresAt_idx" ON "imports"("expiresAt");

ALTER TABLE "imports" ADD CONSTRAINT "imports_userId_fkey" FOREIGN KEY ("userId") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "imports" ADD CONSTRAINT "imports_projectId_fkey" FOREIGN KEY ("projectId") REFERENCES "projects"("id") ON DELETE SET NULL ON UPDATE CASCADE;

COMMIT;
