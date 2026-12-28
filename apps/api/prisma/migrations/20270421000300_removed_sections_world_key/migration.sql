-- Expand: the index of the primary key that the next migration gives this
-- table. Clients choose the ids of sections, so two worlds can remember a
-- section under one id. CREATE INDEX CONCURRENTLY can't run in a transaction,
-- so it is alone here.
CREATE UNIQUE INDEX CONCURRENTLY "removed_sections_projectId_id_key" ON "removed_sections"("projectId", "id");
