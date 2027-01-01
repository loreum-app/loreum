-- Expand only: three new tables that the running release never reads.
-- How a skill tree or tech tree is laid out: which way it reads, and where
-- its author put the cards and the level lines.
BEGIN;

-- The foreign keys lock "projects", "item_types", and "entities" for a moment.
-- Give up instead of holding up every other request while waiting for a lock.
SET LOCAL lock_timeout = '5s';

CREATE TYPE "TreeDirection" AS ENUM ('down', 'up', 'across');

CREATE TABLE "tree_layouts" (
    "id" TEXT NOT NULL,
    "projectId" TEXT NOT NULL,
    "itemTypeId" TEXT,
    "linkField" TEXT,
    "linkEntityId" TEXT,
    "direction" "TreeDirection",
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "tree_layouts_pkey" PRIMARY KEY ("id"),
    -- A link belongs to a type, and has both a field and a record.
    CONSTRAINT "tree_layouts_link_check" CHECK (
        ("linkField" IS NULL) = ("linkEntityId" IS NULL)
        AND ("linkField" IS NULL OR "itemTypeId" IS NOT NULL)
    ),
    CONSTRAINT "tree_layouts_projectId_fkey" FOREIGN KEY ("projectId") REFERENCES "projects"("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "tree_layouts_itemTypeId_fkey" FOREIGN KEY ("itemTypeId") REFERENCES "item_types"("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "tree_layouts_projectId_linkEntityId_fkey" FOREIGN KEY ("projectId", "linkEntityId") REFERENCES "entities"("projectId", "id") ON DELETE CASCADE ON UPDATE CASCADE
);

-- The tree of everything has no type, and most trees have no link. NULLS NOT
-- DISTINCT keeps each of those to one row too.
CREATE UNIQUE INDEX "tree_layouts_projectId_itemTypeId_linkField_linkEntityId_key"
    ON "tree_layouts"("projectId", "itemTypeId", "linkField", "linkEntityId") NULLS NOT DISTINCT;
CREATE UNIQUE INDEX "tree_layouts_projectId_id_key" ON "tree_layouts"("projectId", "id");
CREATE INDEX "tree_layouts_itemTypeId_idx" ON "tree_layouts"("itemTypeId");
CREATE INDEX "tree_layouts_linkEntityId_idx" ON "tree_layouts"("linkEntityId");

CREATE TABLE "tree_places" (
    "projectId" TEXT NOT NULL,
    "layoutId" TEXT NOT NULL,
    "entityId" TEXT NOT NULL,
    "forward" INTEGER NOT NULL,
    "side" INTEGER NOT NULL,

    CONSTRAINT "tree_places_pkey" PRIMARY KEY ("layoutId", "entityId"),
    CONSTRAINT "tree_places_projectId_layoutId_fkey" FOREIGN KEY ("projectId", "layoutId") REFERENCES "tree_layouts"("projectId", "id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "tree_places_projectId_entityId_fkey" FOREIGN KEY ("projectId", "entityId") REFERENCES "entities"("projectId", "id") ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE INDEX "tree_places_entityId_idx" ON "tree_places"("entityId");

CREATE TABLE "tree_levels" (
    "id" TEXT NOT NULL,
    "projectId" TEXT NOT NULL,
    "layoutId" TEXT NOT NULL,
    "forward" INTEGER NOT NULL,
    "level" INTEGER,
    "name" TEXT,

    CONSTRAINT "tree_levels_pkey" PRIMARY KEY ("id"),
    -- A line has a level or a name.
    CONSTRAINT "tree_levels_level_or_name_check" CHECK (("level" IS NULL) <> ("name" IS NULL)),
    CONSTRAINT "tree_levels_projectId_layoutId_fkey" FOREIGN KEY ("projectId", "layoutId") REFERENCES "tree_layouts"("projectId", "id") ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE INDEX "tree_levels_layoutId_idx" ON "tree_levels"("layoutId");

COMMIT;
