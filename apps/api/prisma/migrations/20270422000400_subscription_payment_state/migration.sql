-- Expand only: two nullable columns the release running during the deploy
-- never reads or writes.
ALTER TABLE "subscriptions" ADD COLUMN "pastDueSince" TIMESTAMP(3);
ALTER TABLE "subscriptions" ADD COLUMN "pendingChange" JSONB;
