-- Alone in its migration: CONCURRENTLY can't run in a transaction.
CREATE INDEX CONCURRENTLY "projects_playersNowEventId_idx" ON "projects"("playersNowEventId");
