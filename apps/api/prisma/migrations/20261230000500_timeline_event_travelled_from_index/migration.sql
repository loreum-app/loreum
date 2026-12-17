-- Built CONCURRENTLY so writes to timeline_events continue while it builds,
-- which is why it is the only statement in its migration. A failed build
-- leaves an INVALID index: drop it with DROP INDEX CONCURRENTLY, mark this
-- migration rolled back with `prisma migrate resolve`, and deploy again.
CREATE INDEX CONCURRENTLY "timeline_events_travelledFromId_idx" ON "timeline_events"("travelledFromId");
