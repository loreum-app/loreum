-- Alone in its migration, since it can't run in a transaction.
CREATE INDEX CONCURRENTLY "map_routes_mapId_layerId_idx" ON "map_routes"("mapId", "layerId");
