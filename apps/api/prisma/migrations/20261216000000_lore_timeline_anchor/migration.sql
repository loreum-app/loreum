-- Lore articles can name the timeline event or era they are about. Both are
-- optional and cleared when the event or era is deleted.
ALTER TABLE "lore_articles" ADD COLUMN "timelineEventId" TEXT;
ALTER TABLE "lore_articles" ADD COLUMN "eraId" TEXT;

CREATE INDEX "lore_articles_timelineEventId_idx" ON "lore_articles"("timelineEventId");
CREATE INDEX "lore_articles_eraId_idx" ON "lore_articles"("eraId");

ALTER TABLE "lore_articles" ADD CONSTRAINT "lore_articles_timelineEventId_fkey" FOREIGN KEY ("timelineEventId") REFERENCES "timeline_events"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "lore_articles" ADD CONSTRAINT "lore_articles_eraId_fkey" FOREIGN KEY ("eraId") REFERENCES "eras"("id") ON DELETE SET NULL ON UPDATE CASCADE;
