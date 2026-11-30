-- Repair JSON-object columns that hold a JSON *string* instead of an object.
--
-- The seed stored item fields as JSON.stringify(...), which Prisma writes into
-- a JSONB column as a string. Readers that expect an object then iterate the
-- string character by character. Any such value whose text parses as a JSON
-- object is replaced by that object; anything else is left untouched rather
-- than failing the deploy. Data-only: no schema change.

DO $$
DECLARE
  target RECORD;
  row_record RECORD;
  parsed JSONB;
BEGIN
  FOR target IN
    SELECT * FROM (VALUES
      ('items', 'fields'),
      ('characters', 'customFields'),
      ('locations', 'customFields'),
      ('organizations', 'customFields')
    ) AS t(table_name, column_name)
  LOOP
    FOR row_record IN EXECUTE format(
      'SELECT "entityId" AS entity_id, %1$I #>> ''{}'' AS raw FROM %2$I WHERE jsonb_typeof(%1$I) = ''string''',
      target.column_name, target.table_name
    )
    LOOP
      BEGIN
        parsed := row_record.raw::jsonb;
      EXCEPTION WHEN others THEN
        CONTINUE;
      END;
      IF jsonb_typeof(parsed) = 'object' THEN
        EXECUTE format('UPDATE %I SET %I = $1 WHERE "entityId" = $2', target.table_name, target.column_name)
          USING parsed, row_record.entity_id;
      END IF;
    END LOOP;
  END LOOP;
END $$;
