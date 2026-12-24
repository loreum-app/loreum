-- Every row holds nulls here, whichever release wrote it. Validating doesn't
-- block reads or writes.
ALTER TABLE "map_placements" VALIDATE CONSTRAINT "map_placements_mapId_layerId_fkey";
ALTER TABLE "map_routes" VALIDATE CONSTRAINT "map_routes_mapId_layerId_fkey";
