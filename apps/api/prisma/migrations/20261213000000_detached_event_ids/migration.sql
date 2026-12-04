-- The event a status change or other-name bound was linked to until that
-- event was deleted, so undoing the delete links it again only while the
-- author has left it alone.
ALTER TABLE "entity_names" ADD COLUMN "startDetachedEventId" TEXT;
ALTER TABLE "entity_names" ADD COLUMN "endDetachedEventId" TEXT;
ALTER TABLE "entity_statuses" ADD COLUMN "detachedEventId" TEXT;

-- Rows an event delete left without their event get the marker from the
-- newest delete whose history names them. Saves before this release
-- recreated rows with new ids, so a row whose id a delete still names has
-- not been saved since and holds what the delete left.
CREATE TEMPORARY TABLE "detached_bounds" AS
SELECT DISTINCT ON (pointer->>'table', pointer->>'field', row_key.id)
    pointer->>'table' AS "table",
    pointer->>'field' AS "field",
    row_key.id AS "rowId",
    l."targetId" AS "eventId"
FROM "ledger_entries" AS l
    CROSS JOIN LATERAL jsonb_array_elements(
        CASE WHEN jsonb_typeof(l."restoreData"->'pointers') = 'array'
            THEN l."restoreData"->'pointers' ELSE '[]'::jsonb END
    ) AS pointer
    CROSS JOIN LATERAL jsonb_array_elements_text(pointer->'keys') AS row_key(id)
WHERE l."targetModel" = 'TimelineEvent'
  AND l."operation" = 'DELETE'
  AND pointer->>'table' IN ('entityStatus', 'entityName')
ORDER BY pointer->>'table', pointer->>'field', row_key.id,
    l."createdAt" DESC, l."sequence" DESC;

UPDATE "entity_statuses" AS s
SET "detachedEventId" = d."eventId"
FROM "detached_bounds" AS d
WHERE d."table" = 'entityStatus' AND d."field" = 'eventId'
  AND d."rowId" = s."id" AND s."eventId" IS NULL;

UPDATE "entity_names" AS n
SET "startDetachedEventId" = d."eventId"
FROM "detached_bounds" AS d
WHERE d."table" = 'entityName' AND d."field" = 'startEventId'
  AND d."rowId" = n."id" AND n."startEventId" IS NULL;

UPDATE "entity_names" AS n
SET "endDetachedEventId" = d."eventId"
FROM "detached_bounds" AS d
WHERE d."table" = 'entityName' AND d."field" = 'endEventId'
  AND d."rowId" = n."id" AND n."endEventId" IS NULL;

DROP TABLE "detached_bounds";
