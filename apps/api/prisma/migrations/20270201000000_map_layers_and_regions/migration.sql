-- Map layers and regions. Expand only: the running release never reads the
-- new tables and columns, and the columns are nullable. The new tables are
-- empty, so their indexes and foreign keys are built here. map_placements and
-- map_routes hold rows, so their foreign keys are added NOT VALID, and their
-- indexes are built in the migrations that follow.
--
-- A foreign key to a layer holds the map's id too, so a layer always belongs
-- to the same map. ON DELETE SET NULL names the column to clear, because
-- without the list Postgres would also clear the map's or the world's id,
-- which can't be null.

-- The ALTERs lock map_placements, map_routes, and the tables the foreign keys
-- point at. Without a limit, waiting for a long query would make every later
-- request on those tables wait too. On a timeout nothing is changed.

BEGIN;

SET LOCAL lock_timeout = '5s';

CREATE TABLE "map_layers" (
    "id" TEXT NOT NULL,
    "projectId" TEXT NOT NULL,
    "mapId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "sortOrder" INTEGER NOT NULL DEFAULT 0,
    "shownAtFirst" BOOLEAN NOT NULL DEFAULT true,
    "secret" BOOLEAN NOT NULL DEFAULT false,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "map_layers_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "map_regions" (
    "id" TEXT NOT NULL,
    "projectId" TEXT NOT NULL,
    "mapId" TEXT NOT NULL,
    "layerId" TEXT,
    "name" TEXT NOT NULL,
    "color" TEXT NOT NULL,
    "entityId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "map_regions_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "map_region_shapes" (
    "id" TEXT NOT NULL,
    "projectId" TEXT NOT NULL,
    "mapId" TEXT NOT NULL,
    "regionId" TEXT NOT NULL,
    "position" INTEGER NOT NULL,
    "points" JSONB NOT NULL,
    "fromTimelineStart" BOOLEAN NOT NULL DEFAULT false,
    "startEventId" TEXT,
    "startDate" TEXT,
    "startDateValue" DOUBLE PRECISION,
    "startDetachedEventId" TEXT,

    CONSTRAINT "map_region_shapes_pkey" PRIMARY KEY ("id")
);

ALTER TABLE "map_placements" ADD COLUMN "layerId" TEXT;

ALTER TABLE "map_routes" ADD COLUMN "layerId" TEXT;

CREATE UNIQUE INDEX "map_layers_mapId_id_key" ON "map_layers"("mapId", "id");

CREATE INDEX "map_layers_projectId_mapId_idx" ON "map_layers"("projectId", "mapId");

CREATE UNIQUE INDEX "map_regions_projectId_mapId_id_key" ON "map_regions"("projectId", "mapId", "id");

CREATE INDEX "map_regions_mapId_layerId_idx" ON "map_regions"("mapId", "layerId");

CREATE INDEX "map_regions_projectId_entityId_idx" ON "map_regions"("projectId", "entityId");

CREATE INDEX "map_region_shapes_projectId_mapId_regionId_idx" ON "map_region_shapes"("projectId", "mapId", "regionId");

CREATE INDEX "map_region_shapes_projectId_startEventId_idx" ON "map_region_shapes"("projectId", "startEventId");

ALTER TABLE "map_layers" ADD CONSTRAINT "map_layers_projectId_mapId_fkey" FOREIGN KEY ("projectId", "mapId") REFERENCES "maps"("projectId", "id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "map_regions" ADD CONSTRAINT "map_regions_projectId_mapId_fkey" FOREIGN KEY ("projectId", "mapId") REFERENCES "maps"("projectId", "id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "map_regions" ADD CONSTRAINT "map_regions_mapId_layerId_fkey" FOREIGN KEY ("mapId", "layerId") REFERENCES "map_layers"("mapId", "id") ON DELETE SET NULL ("layerId") ON UPDATE CASCADE;

ALTER TABLE "map_regions" ADD CONSTRAINT "map_regions_projectId_entityId_fkey" FOREIGN KEY ("projectId", "entityId") REFERENCES "entities"("projectId", "id") ON DELETE SET NULL ("entityId") ON UPDATE CASCADE;

ALTER TABLE "map_region_shapes" ADD CONSTRAINT "map_region_shapes_projectId_mapId_regionId_fkey" FOREIGN KEY ("projectId", "mapId", "regionId") REFERENCES "map_regions"("projectId", "mapId", "id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "map_region_shapes" ADD CONSTRAINT "map_region_shapes_projectId_startEventId_fkey" FOREIGN KEY ("projectId", "startEventId") REFERENCES "timeline_events"("projectId", "id") ON DELETE SET NULL ("startEventId") ON UPDATE CASCADE;

ALTER TABLE "map_placements" ADD CONSTRAINT "map_placements_mapId_layerId_fkey" FOREIGN KEY ("mapId", "layerId") REFERENCES "map_layers"("mapId", "id") ON DELETE SET NULL ("layerId") ON UPDATE CASCADE NOT VALID;

ALTER TABLE "map_routes" ADD CONSTRAINT "map_routes_mapId_layerId_fkey" FOREIGN KEY ("mapId", "layerId") REFERENCES "map_layers"("mapId", "id") ON DELETE SET NULL ("layerId") ON UPDATE CASCADE NOT VALID;

COMMIT;
