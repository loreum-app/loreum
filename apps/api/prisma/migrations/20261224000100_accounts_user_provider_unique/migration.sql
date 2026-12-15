-- One account per provider for each user, so two link flows at once cannot
-- attach two accounts of the same provider. Built CONCURRENTLY, so it is the
-- only statement in its migration. A failed build leaves an INVALID index:
-- drop it with DROP INDEX CONCURRENTLY, mark this migration rolled back with
-- `prisma migrate resolve`, and deploy again.
CREATE UNIQUE INDEX CONCURRENTLY "accounts_userId_provider_key" ON "accounts"("userId", "provider");
