-- The unique key on a route's ends allowed one route of any kind per pair of
-- places; map_routes_road_key now allows one road per pair and any number of
-- journeys. No release has used map_routes, so the key is dropped in the
-- release that stops using it. CONCURRENTLY, alone in its migration.
DROP INDEX CONCURRENTLY IF EXISTS "map_routes_mapId_fromEntityId_toEntityId_key";
