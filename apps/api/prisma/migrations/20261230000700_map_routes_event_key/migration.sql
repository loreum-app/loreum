-- A journey has at most one route per map. Leading with eventId also serves
-- the cascade when a journey's event is deleted. Built CONCURRENTLY, alone in
-- its migration; on a failed build see
-- 20261230000500_timeline_event_travelled_from_index.
CREATE UNIQUE INDEX CONCURRENTLY "map_routes_eventId_mapId_key" ON "map_routes"("eventId", "mapId");
