-- Every invite is now for one email address, which names it, so the
-- inviter-written name goes. world_invites has not been in a release, so no
-- running release reads the column. Invites stored without an email stay,
-- and acceptance refuses them.

-- AlterTable
ALTER TABLE "world_invites" DROP COLUMN "label";
