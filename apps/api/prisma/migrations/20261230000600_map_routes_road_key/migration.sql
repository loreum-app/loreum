-- One road per pair of places on a map. Journeys' routes (eventId set) are
-- left out, so two journeys between the same places can take different ways.
-- Partial, so it is written here and not in schema.prisma. Built
-- CONCURRENTLY, alone in its migration; on a failed build see
-- 20261230000500_timeline_event_travelled_from_index.
CREATE UNIQUE INDEX CONCURRENTLY "map_routes_road_key" ON "map_routes"("mapId", "fromEntityId", "toEntityId") WHERE "eventId" IS NULL;
