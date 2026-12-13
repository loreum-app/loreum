-- A built-in type can define kinds (such as Droid for characters), and an
-- entity can have one. Both start empty, so existing data is unchanged.
ALTER TABLE "entity_field_schemas" ADD COLUMN "kinds" TEXT[] DEFAULT ARRAY[]::TEXT[];
ALTER TABLE "entities" ADD COLUMN "kind" TEXT;

CREATE INDEX "entities_projectId_type_kind_idx" ON "entities"("projectId", "type", "kind");
