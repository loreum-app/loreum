-- Target of the composite foreign key of knowledge_grants, which keeps a
-- grant in its record's world. `id` is already unique, so no row can clash.
-- Alone in its migration: CONCURRENTLY can't run in a transaction.
CREATE UNIQUE INDEX CONCURRENTLY "relationships_projectId_id_key" ON "relationships"("projectId", "id");
