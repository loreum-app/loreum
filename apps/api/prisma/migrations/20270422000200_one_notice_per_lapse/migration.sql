-- Expand only: three nullable columns the release running during the deploy
-- never reads or writes.
ALTER TABLE "subscriptions" ADD COLUMN "overLimitEndedAt" TIMESTAMP(3);
ALTER TABLE "subscriptions" ADD COLUMN "keptWorldChangedAt" TIMESTAMP(3);
ALTER TABLE "subscriptions" ADD COLUMN "membersOverLimitEndedAt" TIMESTAMP(3);
