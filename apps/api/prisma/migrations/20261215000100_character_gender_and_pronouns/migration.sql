-- AlterTable
ALTER TABLE "characters" ADD COLUMN     "gender" TEXT,
ADD COLUMN     "pronouns" TEXT;

-- AlterTable
ALTER TABLE "projects" ADD COLUMN     "usePronouns" BOOLEAN NOT NULL DEFAULT false;
