-- Expand: the limits each member notice covers, and grandfathered members.
-- Nullable columns and a column with a default only; the running release
-- ignores them.

-- AlterTable
ALTER TABLE "subscriptions" ADD COLUMN     "membersEnforcedAuthorLimit" INTEGER,
ADD COLUMN     "membersEnforcedPlayerLimit" INTEGER,
ADD COLUMN     "membersNoticeAuthorLimit" INTEGER,
ADD COLUMN     "membersNoticePlayerLimit" INTEGER;

-- AlterTable
ALTER TABLE "world_members" ADD COLUMN     "grandfathered" BOOLEAN NOT NULL DEFAULT false;
