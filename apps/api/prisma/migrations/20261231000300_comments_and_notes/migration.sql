-- Expand: comments on records, and members' notes (private, to the GM,
-- party, and session notes). New tables only; the running release ignores
-- them. The tables are empty, so their indexes, foreign keys, and checks are
-- built here without CONCURRENTLY or NOT VALID.

-- CreateEnum
CREATE TYPE "NoteAudience" AS ENUM ('PRIVATE', 'GM', 'PARTY');

-- CreateEnum
CREATE TYPE "CommentAudience" AS ENUM ('TABLE', 'AUTHORS');

-- CreateTable
CREATE TABLE "member_notes" (
    "id" TEXT NOT NULL,
    "projectId" TEXT NOT NULL,
    "authorUserId" TEXT,
    "audience" "NoteAudience" NOT NULL DEFAULT 'PRIVATE',
    "title" TEXT NOT NULL,
    "body" TEXT NOT NULL,
    "timelineEventId" TEXT,
    "sessionDate" DATE,
    "lastEditedByUserId" TEXT,
    "promotedToModel" TEXT,
    "promotedToId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "deletedAt" TIMESTAMP(3),

    CONSTRAINT "member_notes_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "comments" (
    "id" TEXT NOT NULL,
    "projectId" TEXT NOT NULL,
    "authorUserId" TEXT,
    "targetModel" TEXT NOT NULL,
    "targetId" TEXT NOT NULL,
    "parentId" TEXT,
    "audience" "CommentAudience" NOT NULL DEFAULT 'TABLE',
    "body" TEXT NOT NULL,
    "resolvedAt" TIMESTAMP(3),
    "editedAt" TIMESTAMP(3),
    "deletedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "comments_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "member_notes_projectId_audience_idx" ON "member_notes"("projectId", "audience");

-- CreateIndex
CREATE INDEX "member_notes_projectId_authorUserId_idx" ON "member_notes"("projectId", "authorUserId");

-- CreateIndex
CREATE INDEX "member_notes_projectId_timelineEventId_idx" ON "member_notes"("projectId", "timelineEventId");

-- CreateIndex
CREATE INDEX "comments_projectId_targetModel_targetId_idx" ON "comments"("projectId", "targetModel", "targetId");

-- CreateIndex
CREATE INDEX "comments_projectId_createdAt_idx" ON "comments"("projectId", "createdAt");

-- CreateIndex
CREATE INDEX "comments_parentId_idx" ON "comments"("parentId");

-- AddForeignKey
ALTER TABLE "member_notes" ADD CONSTRAINT "member_notes_projectId_fkey" FOREIGN KEY ("projectId") REFERENCES "projects"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "member_notes" ADD CONSTRAINT "member_notes_authorUserId_fkey" FOREIGN KEY ("authorUserId") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "member_notes" ADD CONSTRAINT "member_notes_lastEditedByUserId_fkey" FOREIGN KEY ("lastEditedByUserId") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "comments" ADD CONSTRAINT "comments_projectId_fkey" FOREIGN KEY ("projectId") REFERENCES "projects"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "comments" ADD CONSTRAINT "comments_authorUserId_fkey" FOREIGN KEY ("authorUserId") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "comments" ADD CONSTRAINT "comments_parentId_fkey" FOREIGN KEY ("parentId") REFERENCES "comments"("id") ON DELETE CASCADE ON UPDATE CASCADE;


-- Comments name their target by model and id, with no foreign key; these are
-- the models a comment can be on.
ALTER TABLE "comments" ADD CONSTRAINT "comments_targetModel_check" CHECK ("targetModel" IN ('Entity', 'LoreArticle', 'TimelineEvent'));

ALTER TABLE "member_notes" ADD CONSTRAINT "member_notes_promotedToModel_check" CHECK ("promotedToModel" IS NULL OR "promotedToModel" IN ('TimelineEvent', 'LoreArticle'));
