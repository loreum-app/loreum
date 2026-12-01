-- entity_ref fields named the entities their picker offers by slug
-- ("entityTypeSlug": "characters", or a custom type's slug), which broke when
-- a custom type was renamed. They now store "entityTypeId": a built-in type
-- name or the custom type's id. A slug that names no type in the project is
-- dropped, which is what the picker already did with it (it offered every
-- entity). Data-only: no schema change.

CREATE FUNCTION pg_temp.entity_ref_targets_by_id(fields jsonb, project text)
RETURNS jsonb
LANGUAGE sql
AS $$
  SELECT COALESCE(
    jsonb_agg(
      CASE
        WHEN jsonb_typeof(field) = 'object' AND field ? 'entityTypeSlug' THEN
          (field - 'entityTypeSlug') || COALESCE(
            CASE field ->> 'entityTypeSlug'
              WHEN 'characters' THEN '{"entityTypeId": "CHARACTER"}'::jsonb
              WHEN 'locations' THEN '{"entityTypeId": "LOCATION"}'::jsonb
              WHEN 'organizations' THEN '{"entityTypeId": "ORGANIZATION"}'::jsonb
              ELSE (
                SELECT jsonb_build_object('entityTypeId', t.id)
                FROM item_types t
                WHERE t."projectId" = project AND t.slug = field ->> 'entityTypeSlug'
              )
            END,
            '{}'::jsonb
          )
        ELSE field
      END
      ORDER BY position
    ),
    '[]'::jsonb
  )
  FROM jsonb_array_elements(fields) WITH ORDINALITY AS e(field, position)
$$;

UPDATE item_types
SET "fieldSchema" = pg_temp.entity_ref_targets_by_id("fieldSchema", "projectId")
WHERE jsonb_typeof("fieldSchema") = 'array'
  AND jsonb_path_exists("fieldSchema", '$[*].entityTypeSlug');

UPDATE entity_field_schemas
SET "fieldSchema" = pg_temp.entity_ref_targets_by_id("fieldSchema", "projectId")
WHERE jsonb_typeof("fieldSchema") = 'array'
  AND jsonb_path_exists("fieldSchema", '$[*].entityTypeSlug');
