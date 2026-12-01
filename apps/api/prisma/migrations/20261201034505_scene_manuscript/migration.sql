-- CreateEnum
CREATE TYPE "SceneDraftStatus" AS ENUM ('outline', 'drafting', 'revising', 'final');

-- AlterTable
ALTER TABLE "scenes" ADD COLUMN     "draftStatus" "SceneDraftStatus" NOT NULL DEFAULT 'outline',
ADD COLUMN     "wordCount" INTEGER NOT NULL DEFAULT 0;

-- AlterTable
ALTER TABLE "works" ADD COLUMN     "publishManuscript" BOOLEAN NOT NULL DEFAULT false;

-- Scenes that already have prose are being drafted, not outlined. Word counts
-- are filled in by `pnpm --filter api db:backfill-word-counts`, which uses the
-- same countWords() the API applies on every save.
UPDATE "scenes" SET "draftStatus" = 'drafting'
WHERE "content" IS NOT NULL AND btrim("content") <> '';
