-- Expand: a record-level secret flag on entities, relationships, eras,
-- timeline events, and lore articles. Columns with a constant default are
-- added without rewriting the table, and the running release ignores them.
-- Turn collaboration on only after the previous color has drained: its
-- public wiki does not read these columns.

-- AlterTable
ALTER TABLE "entities" ADD COLUMN "secret" BOOLEAN NOT NULL DEFAULT false;

-- AlterTable
ALTER TABLE "relationships" ADD COLUMN "secret" BOOLEAN NOT NULL DEFAULT false;

-- AlterTable
ALTER TABLE "eras" ADD COLUMN "secret" BOOLEAN NOT NULL DEFAULT false;

-- AlterTable
ALTER TABLE "timeline_events" ADD COLUMN "secret" BOOLEAN NOT NULL DEFAULT false;

-- AlterTable
ALTER TABLE "lore_articles" ADD COLUMN "secret" BOOLEAN NOT NULL DEFAULT false;
