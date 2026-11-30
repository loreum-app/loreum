-- AlterTable
ALTER TABLE "ledger_entries" ADD COLUMN     "operationId" TEXT;

-- CreateTable
CREATE TABLE "content_references" (
    "id" TEXT NOT NULL,
    "projectId" TEXT NOT NULL,
    "sourceModel" TEXT NOT NULL,
    "sourceId" TEXT NOT NULL,
    "field" TEXT NOT NULL,
    "position" INTEGER NOT NULL,
    "target" TEXT NOT NULL,
    "label" TEXT,
    "targetKey" TEXT NOT NULL,
    "nameKey" TEXT,
    "isPrivate" BOOLEAN NOT NULL DEFAULT false,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "entityId" TEXT,
    "loreArticleId" TEXT,
    "timelineEventId" TEXT,
    "plotlineId" TEXT,
    "plotPointId" TEXT,
    "workId" TEXT,
    "chapterId" TEXT,
    "sceneId" TEXT,

    CONSTRAINT "content_references_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "content_references_projectId_targetKey_idx" ON "content_references"("projectId", "targetKey");

-- CreateIndex
CREATE INDEX "content_references_projectId_nameKey_idx" ON "content_references"("projectId", "nameKey");

-- CreateIndex
CREATE INDEX "content_references_sourceModel_sourceId_idx" ON "content_references"("sourceModel", "sourceId");

-- CreateIndex
CREATE INDEX "content_references_entityId_idx" ON "content_references"("entityId");

-- CreateIndex
CREATE INDEX "content_references_loreArticleId_idx" ON "content_references"("loreArticleId");

-- CreateIndex
CREATE INDEX "content_references_timelineEventId_idx" ON "content_references"("timelineEventId");

-- CreateIndex
CREATE INDEX "content_references_plotlineId_idx" ON "content_references"("plotlineId");

-- CreateIndex
CREATE INDEX "content_references_plotPointId_idx" ON "content_references"("plotPointId");

-- CreateIndex
CREATE INDEX "content_references_workId_idx" ON "content_references"("workId");

-- CreateIndex
CREATE INDEX "content_references_chapterId_idx" ON "content_references"("chapterId");

-- CreateIndex
CREATE INDEX "content_references_sceneId_idx" ON "content_references"("sceneId");

-- CreateIndex
CREATE INDEX "ledger_entries_operationId_idx" ON "ledger_entries"("operationId");

-- AddForeignKey
ALTER TABLE "content_references" ADD CONSTRAINT "content_references_projectId_fkey" FOREIGN KEY ("projectId") REFERENCES "projects"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "content_references" ADD CONSTRAINT "content_references_entityId_fkey" FOREIGN KEY ("entityId") REFERENCES "entities"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "content_references" ADD CONSTRAINT "content_references_loreArticleId_fkey" FOREIGN KEY ("loreArticleId") REFERENCES "lore_articles"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "content_references" ADD CONSTRAINT "content_references_timelineEventId_fkey" FOREIGN KEY ("timelineEventId") REFERENCES "timeline_events"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "content_references" ADD CONSTRAINT "content_references_plotlineId_fkey" FOREIGN KEY ("plotlineId") REFERENCES "plotlines"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "content_references" ADD CONSTRAINT "content_references_plotPointId_fkey" FOREIGN KEY ("plotPointId") REFERENCES "plot_points"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "content_references" ADD CONSTRAINT "content_references_workId_fkey" FOREIGN KEY ("workId") REFERENCES "works"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "content_references" ADD CONSTRAINT "content_references_chapterId_fkey" FOREIGN KEY ("chapterId") REFERENCES "chapters"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "content_references" ADD CONSTRAINT "content_references_sceneId_fkey" FOREIGN KEY ("sceneId") REFERENCES "scenes"("id") ON DELETE CASCADE ON UPDATE CASCADE;

