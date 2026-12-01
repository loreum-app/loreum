-- Account images (owned by a user rather than a project) and uploaded profile
-- avatars. Existing images all belong to projects and are unchanged.

-- AlterEnum
ALTER TYPE "ProfileAvatarStyle" ADD VALUE 'IMAGE';

-- AlterTable
ALTER TABLE "images" ADD COLUMN     "accountOwnerId" TEXT,
ALTER COLUMN "projectId" DROP NOT NULL;

-- AlterTable
ALTER TABLE "user_profiles" ADD COLUMN     "avatarImageId" TEXT;

-- CreateIndex
CREATE INDEX "images_accountOwnerId_idx" ON "images"("accountOwnerId");

-- CreateIndex
CREATE UNIQUE INDEX "images_id_accountOwnerId_key" ON "images"("id", "accountOwnerId");

-- CreateIndex
CREATE INDEX "user_profiles_avatarImageId_idx" ON "user_profiles"("avatarImageId");

-- AddForeignKey
ALTER TABLE "user_profiles" ADD CONSTRAINT "user_profiles_avatarImageId_userId_fkey" FOREIGN KEY ("avatarImageId", "userId") REFERENCES "images"("id", "accountOwnerId") ON DELETE NO ACTION ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "images" ADD CONSTRAINT "images_accountOwnerId_fkey" FOREIGN KEY ("accountOwnerId") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;


-- Every image belongs to exactly one project or one account.
ALTER TABLE "images" ADD CONSTRAINT "images_one_owner"
  CHECK (("projectId" IS NULL) <> ("accountOwnerId" IS NULL));
