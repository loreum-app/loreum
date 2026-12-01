-- Public profiles and world credits. Every existing world starts with no
-- credit and every existing profile starts unpublished, so nothing about an
-- owner becomes public until they opt in.

-- The legacy profile columns (website, twitter, location, isPublic) have had
-- no API that writes them since the initial commit, so they are expected to
-- be empty. Stop here rather than drop anything a user did enter.
DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM "user_profiles"
    WHERE "website" IS NOT NULL OR "twitter" IS NOT NULL OR "location" IS NOT NULL
  ) THEN
    RAISE EXCEPTION 'user_profiles has website, twitter, or location values; migrate them into links before dropping the columns';
  END IF;
END $$;

-- CreateEnum
CREATE TYPE "ProfileAvatarStyle" AS ENUM ('NONE', 'INITIALS');

-- CreateEnum
CREATE TYPE "WorldCreditKind" AS ENUM ('NONE', 'PROFILE', 'CUSTOM');

-- AlterTable
ALTER TABLE "projects" ADD COLUMN     "creditKind" "WorldCreditKind" NOT NULL DEFAULT 'NONE',
ADD COLUMN     "creditName" TEXT,
ADD COLUMN     "creditUrl" TEXT;

-- AlterTable
ALTER TABLE "user_profiles" DROP COLUMN "isPublic",
DROP COLUMN "location",
DROP COLUMN "twitter",
DROP COLUMN "website",
ADD COLUMN     "avatarStyle" "ProfileAvatarStyle" NOT NULL DEFAULT 'NONE',
ADD COLUMN     "displayName" TEXT,
ADD COLUMN     "handle" TEXT,
ADD COLUMN     "links" JSONB NOT NULL DEFAULT '[]',
ADD COLUMN     "published" BOOLEAN NOT NULL DEFAULT false;

-- CreateIndex
CREATE UNIQUE INDEX "user_profiles_handle_key" ON "user_profiles"("handle");

-- Handles are stored lowercase so the unique index above ignores case.
ALTER TABLE "user_profiles" ADD CONSTRAINT "user_profiles_handle_lowercase"
  CHECK ("handle" = lower("handle"));
