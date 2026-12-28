-- Alone in its migration, since it can't run in a transaction.
CREATE INDEX CONCURRENTLY "search_entries_projectId_words_idx" ON "search_entries" USING GIN ("projectId", "words") WHERE NOT "isName";
