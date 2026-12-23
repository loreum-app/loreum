-- Expand: world members, invite links, and character assignments, plus the
-- world kind (story or game) and the person behind each history entry.
-- New tables and columns with defaults only; the running release ignores
-- them. The new tables are empty, so their indexes and foreign keys are
-- built here without CONCURRENTLY or NOT VALID.

-- CreateEnum
CREATE TYPE "WorldKind" AS ENUM ('STORY', 'GAME');

-- CreateEnum
CREATE TYPE "MemberRole" AS ENUM ('AUTHOR', 'PLAYER');

-- CreateEnum
CREATE TYPE "MemberStatus" AS ENUM ('ACTIVE', 'READ_ONLY', 'REMOVED');

-- AlterTable
ALTER TABLE "projects" ADD COLUMN     "kind" "WorldKind" NOT NULL DEFAULT 'STORY';

-- AlterTable
ALTER TABLE "ledger_entries" ADD COLUMN     "actorUserId" TEXT;

-- CreateTable
CREATE TABLE "world_members" (
    "id" TEXT NOT NULL,
    "projectId" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "role" "MemberRole" NOT NULL,
    "status" "MemberStatus" NOT NULL DEFAULT 'ACTIVE',
    "statusReason" TEXT,
    "isAdmin" BOOLEAN NOT NULL DEFAULT true,
    "canComment" BOOLEAN NOT NULL DEFAULT true,
    "canPartyNotes" BOOLEAN NOT NULL DEFAULT true,
    "canConnectAi" BOOLEAN NOT NULL DEFAULT false,
    "invitedById" TEXT,
    "inviteId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "removedAt" TIMESTAMP(3),

    CONSTRAINT "world_members_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "world_invites" (
    "id" TEXT NOT NULL,
    "projectId" TEXT NOT NULL,
    "role" "MemberRole" NOT NULL,
    "isAdmin" BOOLEAN NOT NULL DEFAULT true,
    "tokenHash" TEXT NOT NULL,
    "characterId" TEXT,
    "label" TEXT,
    "email" TEXT,
    "maxUses" INTEGER NOT NULL DEFAULT 1,
    "uses" INTEGER NOT NULL DEFAULT 0,
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "revokedAt" TIMESTAMP(3),
    "createdById" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "world_invites_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "character_assignments" (
    "projectId" TEXT NOT NULL,
    "entityId" TEXT NOT NULL,
    "memberId" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "character_assignments_pkey" PRIMARY KEY ("entityId","memberId")
);

-- CreateIndex
CREATE INDEX "world_members_userId_status_idx" ON "world_members"("userId", "status");

-- CreateIndex
CREATE UNIQUE INDEX "world_members_projectId_userId_key" ON "world_members"("projectId", "userId");

-- CreateIndex
CREATE UNIQUE INDEX "world_members_projectId_id_key" ON "world_members"("projectId", "id");

-- CreateIndex
CREATE UNIQUE INDEX "world_invites_tokenHash_key" ON "world_invites"("tokenHash");

-- CreateIndex
CREATE INDEX "world_invites_projectId_revokedAt_idx" ON "world_invites"("projectId", "revokedAt");

-- CreateIndex
CREATE INDEX "character_assignments_memberId_idx" ON "character_assignments"("memberId");

-- CreateIndex
CREATE INDEX "character_assignments_projectId_idx" ON "character_assignments"("projectId");

-- AddForeignKey
ALTER TABLE "world_members" ADD CONSTRAINT "world_members_projectId_fkey" FOREIGN KEY ("projectId") REFERENCES "projects"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "world_members" ADD CONSTRAINT "world_members_userId_fkey" FOREIGN KEY ("userId") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "world_members" ADD CONSTRAINT "world_members_invitedById_fkey" FOREIGN KEY ("invitedById") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "world_members" ADD CONSTRAINT "world_members_inviteId_fkey" FOREIGN KEY ("inviteId") REFERENCES "world_invites"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "world_invites" ADD CONSTRAINT "world_invites_projectId_fkey" FOREIGN KEY ("projectId") REFERENCES "projects"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "world_invites" ADD CONSTRAINT "world_invites_characterId_fkey" FOREIGN KEY ("characterId") REFERENCES "entities"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "world_invites" ADD CONSTRAINT "world_invites_createdById_fkey" FOREIGN KEY ("createdById") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "character_assignments" ADD CONSTRAINT "character_assignments_projectId_fkey" FOREIGN KEY ("projectId") REFERENCES "projects"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "character_assignments" ADD CONSTRAINT "character_assignments_projectId_entityId_fkey" FOREIGN KEY ("projectId", "entityId") REFERENCES "entities"("projectId", "id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "character_assignments" ADD CONSTRAINT "character_assignments_projectId_memberId_fkey" FOREIGN KEY ("projectId", "memberId") REFERENCES "world_members"("projectId", "id") ON DELETE CASCADE ON UPDATE CASCADE;

