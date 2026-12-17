-- Serves the cascade from a route's from pin, which the pair key served until
-- the next migration drops it. Built CONCURRENTLY, alone in its migration; on
-- a failed build see 20261230000500_timeline_event_travelled_from_index.
CREATE INDEX CONCURRENTLY "map_routes_mapId_fromEntityId_idx" ON "map_routes"("mapId", "fromEntityId");
