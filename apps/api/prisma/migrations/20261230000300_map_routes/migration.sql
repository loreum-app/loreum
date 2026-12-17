-- Routes drawn on maps between two pinned locations (map_routes). Expand
-- only: a new table the running release never reads. The table is new and
-- empty, so its indexes and foreign keys are built here.
--
-- Each end refers to its pin in map_placements, so removing a pin, or
-- deleting its location or its map, removes the routes that end there. The
-- ends are stored in id order, which makes the unique key one route per pair
-- of places whichever way it was drawn.

BEGIN;

CREATE TABLE "map_routes" (
    "id" TEXT NOT NULL,
    "mapId" TEXT NOT NULL,
    "fromEntityId" TEXT NOT NULL,
    "toEntityId" TEXT NOT NULL,
    "name" TEXT,
    "waypoints" JSONB NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "map_routes_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "map_routes_ends_order_check" CHECK ("fromEntityId" < "toEntityId"),
    CONSTRAINT "map_routes_waypoints_check" CHECK (jsonb_typeof("waypoints") = 'array')
);

CREATE UNIQUE INDEX "map_routes_mapId_fromEntityId_toEntityId_key" ON "map_routes"("mapId", "fromEntityId", "toEntityId");
CREATE INDEX "map_routes_mapId_toEntityId_idx" ON "map_routes"("mapId", "toEntityId");

ALTER TABLE "map_routes" ADD CONSTRAINT "map_routes_mapId_fkey" FOREIGN KEY ("mapId") REFERENCES "maps"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "map_routes" ADD CONSTRAINT "map_routes_mapId_fromEntityId_fkey" FOREIGN KEY ("mapId", "fromEntityId") REFERENCES "map_placements"("mapId", "entityId") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "map_routes" ADD CONSTRAINT "map_routes_mapId_toEntityId_fkey" FOREIGN KEY ("mapId", "toEntityId") REFERENCES "map_placements"("mapId", "entityId") ON DELETE CASCADE ON UPDATE CASCADE;

COMMIT;
