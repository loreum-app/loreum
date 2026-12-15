-- Authors have recorded where an event happened by linking a location entity
-- as one of its participants. An event with exactly one such participant is
-- set at that location; an event with several (a battle on two planets) is
-- left for the author to choose. Participants are not changed.
--
-- Only events without a location are touched, so the migration is safe to
-- run again. It updates only the events it sets, which in the largest world
-- is a few hundred rows, so it runs as one statement.
UPDATE "timeline_events" ev
SET "locationId" = single."entityId"
FROM (
  SELECT l."timelineEventId", min(l."entityId") AS "entityId"
  FROM "timeline_event_entities" l
  JOIN "entities" e ON e."id" = l."entityId"
  WHERE e."type" = 'LOCATION'
  GROUP BY l."timelineEventId"
  HAVING count(*) = 1
) single
WHERE ev."id" = single."timelineEventId"
  AND ev."locationId" IS NULL;
