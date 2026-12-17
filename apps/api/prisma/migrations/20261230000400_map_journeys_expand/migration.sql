-- Journeys, waypoints, and map scale. Expand only: new nullable columns or
-- columns with defaults, which the running release ignores.
--
-- timeline_events is in use, so the foreign key on travelledFromId is added
-- NOT VALID (validated in a later release) and its index is built
-- concurrently in the next migration. maps and map_routes have never been in
-- a release, so their constraints are added and checked here.

BEGIN;

ALTER TABLE "timeline_events" ADD COLUMN "travelledFromId" TEXT;
ALTER TABLE "timeline_events" ADD CONSTRAINT "timeline_events_travelledFromId_fkey" FOREIGN KEY ("travelledFromId") REFERENCES "entities"("id") ON DELETE SET NULL ON UPDATE CASCADE NOT VALID;

ALTER TABLE "locations" ADD COLUMN "waypoint" BOOLEAN NOT NULL DEFAULT false;

ALTER TABLE "maps" ADD COLUMN "distanceAcross" DOUBLE PRECISION;
ALTER TABLE "maps" ADD COLUMN "distanceUnit" TEXT;
ALTER TABLE "maps" ADD CONSTRAINT "maps_scale_check" CHECK (
    ("distanceAcross" IS NULL AND "distanceUnit" IS NULL)
    OR ("distanceAcross" > 0 AND "distanceUnit" IS NOT NULL)
);

ALTER TABLE "map_routes" ADD COLUMN "eventId" TEXT;
ALTER TABLE "map_routes" ADD CONSTRAINT "map_routes_eventId_fkey" FOREIGN KEY ("eventId") REFERENCES "timeline_events"("id") ON DELETE CASCADE ON UPDATE CASCADE;

COMMIT;
