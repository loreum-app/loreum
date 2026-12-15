-- Built without blocking writes. CONCURRENTLY can't run in a transaction, so
-- this is the migration's only statement.
CREATE UNIQUE INDEX CONCURRENTLY "outbound_emails_idempotencyKey_key" ON "outbound_emails"("idempotencyKey");
