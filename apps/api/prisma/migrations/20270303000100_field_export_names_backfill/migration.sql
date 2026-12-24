-- Migrate: stores the name that each existing field had in a game data export
-- made before names were stored, a hundred worlds at a time. There, every field
-- that would share a name with another had a code.
--
-- It commits after each batch, so it is alone in its migration. It skips the
-- types that have names, so it is safe to stop and to run again. A field that
-- it doesn't see gets its name from the API, at the next save or export.
DO $backfill$
DECLARE
  batch TEXT[];
  last_project TEXT := '';
BEGIN
  LOOP
    SELECT array_agg(p."id" ORDER BY p."id") INTO batch
    FROM (
      SELECT "id" FROM "projects" WHERE "id" > last_project ORDER BY "id" LIMIT 100
    ) p;
    EXIT WHEN batch IS NULL;
    last_project := batch[cardinality(batch)];

    INSERT INTO "field_export_names"
      ("id", "projectId", "typeKey", "tableKey", "fieldKey", "suffix", "name", "nameKey")
    WITH types ("projectId", "typeKey", fields, reserved) AS (
      SELECT t."projectId", t."id", t."fieldSchema", '{}'::TEXT[]
      FROM "item_types" t WHERE t."projectId" = ANY (batch)
      UNION ALL
      SELECT s."projectId", s."entityType"::TEXT, s."fieldSchema",
        CASE s."entityType"::TEXT
          WHEN 'CHARACTER' THEN '{species,age,role,gender,pronouns}'
          WHEN 'LOCATION' THEN '{region,condition}'
          WHEN 'ORGANIZATION' THEN '{parentid,ideology,territory}'
          ELSE '{}'
        END::TEXT[]
      FROM "entity_field_schemas" s WHERE s."projectId" = ANY (batch)
    ),
    fields AS (
      SELECT t."projectId", t."typeKey", '' AS "tableKey", f.field,
        t.reserved || '{name,displayname,kind,unset}'::TEXT[] AS reserved
      FROM types t
      CROSS JOIN LATERAL jsonb_array_elements(
        CASE jsonb_typeof(t.fields) WHEN 'array' THEN t.fields ELSE '[]' END
      ) f (field)
      WHERE jsonb_typeof(f.field -> 'key') = 'string'
        AND jsonb_typeof(f.field -> 'label') = 'string'
        AND jsonb_typeof(f.field -> 'type') = 'string'
        AND NOT EXISTS (
          SELECT 1 FROM "field_export_names" n
          WHERE n."projectId" = t."projectId" AND n."typeKey" = t."typeKey"
        )
    ),
    cells AS (
      SELECT DISTINCT ON (c."projectId", c."typeKey", c."tableKey", c.field ->> 'key')
        c."projectId", c."typeKey", c."tableKey", c.reserved,
        c.field ->> 'key' AS "fieldKey",
        CASE c.field ->> 'type'
          WHEN 'pool' THEN '{Current,Max}'
          WHEN 'calculated' THEN '{"",Text}'
          WHEN 'entity_ref' THEN '{Id}'
          ELSE '{""}'
        END::TEXT[] AS suffixes,
        left(encode(sha256(convert_to(c.field ->> 'key', 'UTF8')), 'hex'), 8) AS code
      FROM (
        SELECT * FROM fields
        UNION ALL
        SELECT f."projectId", f."typeKey", f.field ->> 'key', col.field,
          '{name,recordid,sortorder,unset}'::TEXT[]
        FROM fields f
        CROSS JOIN LATERAL jsonb_array_elements(
          CASE jsonb_typeof(f.field -> 'columns')
            WHEN 'array' THEN f.field -> 'columns' ELSE '[]'
          END
        ) col (field)
        WHERE f.field ->> 'type' = 'table'
          AND jsonb_typeof(col.field -> 'key') = 'string'
      ) c
    ),
    -- pascalName in apps/api/src/projects/export/game-data-tables.ts.
    joined AS (
      SELECT c.*, coalesce((
        SELECT string_agg(
          upper(left(w.word, 1) COLLATE "C") || substr(w.word, 2), '' ORDER BY w.nth
        )
        FROM regexp_split_to_table(c."fieldKey", '[^A-Za-z0-9]+')
          WITH ORDINALITY w (word, nth)
      ), '') AS words
      FROM cells c
    ),
    plain AS (
      SELECT j.*, CASE
        WHEN j.words = '' THEN 'Field' || j.code
        WHEN j.words ~ '^[0-9]' THEN 'Field' || j.words
        ELSE j.words
      END AS base
      FROM joined j
    ),
    based AS (
      SELECT p."projectId", p."typeKey", p."tableKey", p."fieldKey",
        p.reserved, p.code, s.suffix,
        p.base || CASE WHEN EXISTS (
          SELECT 1 FROM unnest(p.suffixes) o (suffix)
          WHERE lower(p.base || o.suffix COLLATE "C") = ANY (p.reserved)
        ) THEN 'Field' ELSE '' END AS base
      FROM plain p CROSS JOIN LATERAL unnest(p.suffixes) s (suffix)
    ),
    counted AS (
      SELECT b.*,
        count(*) OVER (
          PARTITION BY b."projectId", b."typeKey", b."tableKey",
            lower(b.base || b.suffix COLLATE "C")
        ) > 1 OR lower(b.base || b.suffix COLLATE "C") = ANY (b.reserved) AS shared
      FROM based b
    ),
    named AS (
      SELECT c.*,
        c.base || CASE WHEN bool_or(c.shared) OVER (
          PARTITION BY c."projectId", c."typeKey", c."tableKey", c."fieldKey"
        ) THEN '_' || c.code ELSE '' END || c.suffix AS name
      FROM counted c
    )
    SELECT 'fx' || replace(gen_random_uuid()::TEXT, '-', ''),
      n."projectId", n."typeKey", n."tableKey", n."fieldKey", n.suffix,
      n.name, lower(n.name COLLATE "C")
    FROM named n
    ON CONFLICT DO NOTHING;
    COMMIT;
  END LOOP;
END
$backfill$;
