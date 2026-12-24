-- Alone in its migration: CONCURRENTLY can't run in a transaction.
CREATE INDEX CONCURRENTLY "content_references_conversationId_idx" ON "content_references"("conversationId");
