-- Alone in its migration, since it can't run in a transaction.
CREATE INDEX CONCURRENTLY "search_entries_projectId_nameKey_idx" ON "search_entries" USING GIN ("projectId", "nameKey" gin_trgm_ops) WHERE "isName";
