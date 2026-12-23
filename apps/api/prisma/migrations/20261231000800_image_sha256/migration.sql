-- Expand: a SHA-256 fingerprint of each stored image file, original and
-- variant. Nullable columns without a default are added without rewriting
-- the tables, and the running release ignores them. Files stored before
-- this release, and by the previous release during the deploy, stay null
-- until `pnpm --filter api images:backfill-sha256` fills them.

-- AlterTable
ALTER TABLE "images" ADD COLUMN "sha256" TEXT;

-- AlterTable
ALTER TABLE "image_variants" ADD COLUMN "sha256" TEXT;
