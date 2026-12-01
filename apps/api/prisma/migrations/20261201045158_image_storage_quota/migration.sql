-- AlterTable
ALTER TABLE "subscriptions" ADD COLUMN     "addonStorageBytes" BIGINT NOT NULL DEFAULT 0,
ADD COLUMN     "seats" INTEGER NOT NULL DEFAULT 1;

-- AlterTable
ALTER TABLE "users" ADD COLUMN     "imageStorageOverrideBytes" BIGINT;
