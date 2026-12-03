-- Slugs entities had before a rename, so links to an old address still find
-- the entity. History starts empty: renames before this migration left no
-- record of the slug they replaced.
CREATE TABLE "entity_former_slugs" (
    "id" TEXT NOT NULL,
    "projectId" TEXT NOT NULL,
    "slug" TEXT NOT NULL,
    "entityId" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "entity_former_slugs_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "entity_former_slugs_projectId_slug_key" ON "entity_former_slugs"("projectId", "slug");
CREATE INDEX "entity_former_slugs_entityId_idx" ON "entity_former_slugs"("entityId");

ALTER TABLE "entity_former_slugs" ADD CONSTRAINT "entity_former_slugs_projectId_fkey" FOREIGN KEY ("projectId") REFERENCES "projects"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "entity_former_slugs" ADD CONSTRAINT "entity_former_slugs_entityId_fkey" FOREIGN KEY ("entityId") REFERENCES "entities"("id") ON DELETE CASCADE ON UPDATE CASCADE;
