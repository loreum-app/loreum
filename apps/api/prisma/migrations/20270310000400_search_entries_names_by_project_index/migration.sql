-- Alone in its migration, since it can't run in a transaction.
CREATE INDEX CONCURRENTLY "search_entries_names_projectId_idx" ON "search_entries"("projectId") WHERE "isName";
