-- Expand only: two nullable columns the release running during the deploy
-- never reads or writes.
ALTER TABLE "subscriptions" ADD COLUMN "changePayBy" TIMESTAMP(3);
ALTER TABLE "subscriptions" ADD COLUMN "stripeCheckedAt" TIMESTAMP(3);
