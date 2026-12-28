-- Restoring a world to an earlier moment. Expand only: two new tables that the
-- running release never reads. They are empty, so their indexes and foreign
-- keys are built here. The foreign keys lock users and projects for a moment;
-- without a limit, waiting for a long query would make every later request on
-- those tables wait too. On a timeout nothing is changed.

BEGIN;

SET LOCAL lock_timeout = '5s';

CREATE TYPE "WorldRestoreStatus" AS ENUM ('PLANNING', 'READY', 'APPLYING', 'DONE', 'FAILED', 'CANCELED');

CREATE TABLE "world_restores" (
    "id" TEXT NOT NULL,
    "projectId" TEXT NOT NULL,
    "userId" TEXT,
    "status" "WorldRestoreStatus" NOT NULL DEFAULT 'PLANNING',
    "at" TIMESTAMP(3) NOT NULL,
    "afterSequence" BIGINT NOT NULL,
    "before" TEXT,
    "seen" TEXT,
    "preview" JSONB,
    "choices" JSONB NOT NULL DEFAULT '{}',
    "undoneRestoreId" TEXT,
    "accepted" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "message" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "expiresAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "world_restores_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "world_restore_records" (
    "restoreId" TEXT NOT NULL,
    "position" INTEGER NOT NULL,
    "record" TEXT NOT NULL,
    "heading" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "name" TEXT,
    "flags" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "parts" TEXT,
    "changes" JSONB NOT NULL DEFAULT '[]',

    CONSTRAINT "world_restore_records_pkey" PRIMARY KEY ("restoreId", "position")
);

CREATE INDEX "world_restores_projectId_createdAt_idx" ON "world_restores"("projectId", "createdAt");
CREATE INDEX "world_restores_undoneRestoreId_idx" ON "world_restores"("undoneRestoreId");
CREATE INDEX "world_restores_userId_idx" ON "world_restores"("userId");
CREATE INDEX "world_restores_expiresAt_idx" ON "world_restores"("expiresAt");
CREATE INDEX "world_restore_records_restoreId_heading_kind_idx" ON "world_restore_records"("restoreId", "heading", "kind");

-- One open restore per world. Prisma has no partial unique indexes.
CREATE UNIQUE INDEX "world_restores_open_key" ON "world_restores"("projectId")
    WHERE "status" IN ('PLANNING', 'READY', 'APPLYING');

ALTER TABLE "world_restores" ADD CONSTRAINT "world_restores_userId_fkey" FOREIGN KEY ("userId") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "world_restores" ADD CONSTRAINT "world_restores_projectId_fkey" FOREIGN KEY ("projectId") REFERENCES "projects"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "world_restore_records" ADD CONSTRAINT "world_restore_records_restoreId_fkey" FOREIGN KEY ("restoreId") REFERENCES "world_restores"("id") ON DELETE CASCADE ON UPDATE CASCADE;

COMMIT;
