-- One Stripe customer per account, and the webhook's lookup by customer.
-- Built CONCURRENTLY, so it is the only statement in its migration. A failed
-- build leaves an INVALID index: drop it with DROP INDEX CONCURRENTLY, mark
-- this migration rolled back with `prisma migrate resolve`, and deploy again.
CREATE UNIQUE INDEX CONCURRENTLY "subscriptions_externalCustomerId_key" ON "subscriptions"("externalCustomerId");
