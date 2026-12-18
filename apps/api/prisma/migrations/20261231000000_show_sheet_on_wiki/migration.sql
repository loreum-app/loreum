-- The per-type switch that shows or hides a type's sheet on the public wiki.
-- Expand only: a constant default makes adding the NOT NULL column a catalog
-- change without a table rewrite, and the running release never reads it.
ALTER TABLE "entity_field_schemas" ADD COLUMN "showSheetOnWiki" BOOLEAN NOT NULL DEFAULT true;
ALTER TABLE "item_types" ADD COLUMN "showSheetOnWiki" BOOLEAN NOT NULL DEFAULT true;
