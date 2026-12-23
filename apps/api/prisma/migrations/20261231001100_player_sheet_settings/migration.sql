-- Expand: whether a game's players see each other's sheets and NPCs' sheets.
-- Columns with a constant default are added without rewriting the table, and
-- the running release ignores them.

-- AlterTable
ALTER TABLE "projects" ADD COLUMN "playersSeePartySheets" BOOLEAN NOT NULL DEFAULT true;

-- AlterTable
ALTER TABLE "projects" ADD COLUMN "playersSeeNpcSheets" BOOLEAN NOT NULL DEFAULT false;
