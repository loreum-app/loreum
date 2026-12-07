-- CreateEnum
CREATE TYPE "RelationshipKind" AS ENUM ('general', 'membership');

-- AlterTable
ALTER TABLE "relationships" ADD COLUMN     "endDate" TEXT,
ADD COLUMN     "endDateValue" DOUBLE PRECISION,
ADD COLUMN     "endDetachedEventId" TEXT,
ADD COLUMN     "endEventId" TEXT,
ADD COLUMN     "kind" "RelationshipKind" NOT NULL DEFAULT 'general',
ADD COLUMN     "startDate" TEXT,
ADD COLUMN     "startDateValue" DOUBLE PRECISION,
ADD COLUMN     "startDetachedEventId" TEXT,
ADD COLUMN     "startEventId" TEXT,
ADD COLUMN     "targetLabel" TEXT;

-- CreateIndex
CREATE INDEX "relationships_startEventId_idx" ON "relationships"("startEventId");

-- CreateIndex
CREATE INDEX "relationships_endEventId_idx" ON "relationships"("endEventId");

-- CreateIndex
CREATE INDEX "relationships_projectId_kind_sourceEntityId_targetEntityId_idx" ON "relationships"("projectId", "kind", "sourceEntityId", "targetEntityId");

-- AddForeignKey
ALTER TABLE "relationships" ADD CONSTRAINT "relationships_startEventId_fkey" FOREIGN KEY ("startEventId") REFERENCES "timeline_events"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "relationships" ADD CONSTRAINT "relationships_endEventId_fkey" FOREIGN KEY ("endEventId") REFERENCES "timeline_events"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- A two-way relationship had one label that read the same from both sides, so
-- the target side gets that same label.
UPDATE "relationships" SET "targetLabel" = "label" WHERE "bidirectional" = true;

-- AlterTable
ALTER TABLE "relationships" DROP COLUMN "bidirectional";
