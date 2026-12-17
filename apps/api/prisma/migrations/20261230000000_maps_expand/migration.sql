-- Maps with pins (map_placements), map images from the image store
-- (maps.imageId), the place a map shows (maps.locationId), and where a
-- timeline event is set (timeline_events.locationId). Expand only: every
-- column is nullable and the running release never reads them.
--
-- maps.imageUrl becomes nullable; no release has written maps, and the
-- column is dropped in a later release with maps.gridSize and
-- locations.mapId/x/y.
--
-- No release has written to maps, so its indexes and foreign keys are built
-- here on an empty table. timeline_events is in use: its foreign key is
-- added NOT VALID (validated in a later release) and its index is built
-- CONCURRENTLY in the next migration.

BEGIN;

ALTER TABLE "maps" ADD COLUMN "imageId" TEXT,
ADD COLUMN "locationId" TEXT,
ALTER COLUMN "imageUrl" DROP NOT NULL;

CREATE UNIQUE INDEX "maps_projectId_id_key" ON "maps"("projectId", "id");
CREATE INDEX "maps_imageId_idx" ON "maps"("imageId");
CREATE INDEX "maps_locationId_idx" ON "maps"("locationId");

ALTER TABLE "maps" ADD CONSTRAINT "maps_projectId_imageId_fkey" FOREIGN KEY ("projectId", "imageId") REFERENCES "images"("projectId", "id") ON DELETE NO ACTION ON UPDATE CASCADE;
ALTER TABLE "maps" ADD CONSTRAINT "maps_locationId_fkey" FOREIGN KEY ("locationId") REFERENCES "entities"("id") ON DELETE SET NULL ON UPDATE CASCADE;

CREATE TABLE "map_placements" (
    "projectId" TEXT NOT NULL,
    "mapId" TEXT NOT NULL,
    "entityId" TEXT NOT NULL,
    "x" DOUBLE PRECISION NOT NULL,
    "y" DOUBLE PRECISION NOT NULL,

    CONSTRAINT "map_placements_pkey" PRIMARY KEY ("mapId","entityId"),
    -- Positions are fractions of the map image.
    CONSTRAINT "map_placements_position_check" CHECK ("x" >= 0 AND "x" <= 1 AND "y" >= 0 AND "y" <= 1)
);

CREATE INDEX "map_placements_entityId_idx" ON "map_placements"("entityId");

ALTER TABLE "map_placements" ADD CONSTRAINT "map_placements_projectId_mapId_fkey" FOREIGN KEY ("projectId", "mapId") REFERENCES "maps"("projectId", "id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "map_placements" ADD CONSTRAINT "map_placements_projectId_entityId_fkey" FOREIGN KEY ("projectId", "entityId") REFERENCES "entities"("projectId", "id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "timeline_events" ADD COLUMN "locationId" TEXT;
ALTER TABLE "timeline_events" ADD CONSTRAINT "timeline_events_locationId_fkey" FOREIGN KEY ("locationId") REFERENCES "entities"("id") ON DELETE SET NULL ON UPDATE CASCADE NOT VALID;

COMMIT;
