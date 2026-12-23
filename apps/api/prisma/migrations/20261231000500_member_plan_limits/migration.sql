-- Expand: the over-limit notice for members. Nullable columns and a column
-- with a default only; the running release ignores them.

-- AlterTable
ALTER TABLE "subscriptions" ADD COLUMN     "membersOverLimitSince" TIMESTAMP(3),
ADD COLUMN     "membersReadOnlyAfter" TIMESTAMP(3);

-- AlterTable
ALTER TABLE "world_members" ADD COLUMN     "keptOverLimit" BOOLEAN NOT NULL DEFAULT false;
