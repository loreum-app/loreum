-- Lore categories become records of their own, so they can be renamed,
-- reordered, and exist before any article is filed in them. Articles point at
-- a category instead of holding its name. Articles also gain an optional
-- infobox of label/value facts.
--
-- Existing data is carried over:
--   1. Every distinct category name an article uses becomes a category of its
--      project. Names that differ only by case or surrounding spaces become one
--      category; blank names mean "uncategorised".
--   2. Each article points at the category its old name matched.
--   3. Undo data in the audit ledger stores whole article rows. Those rows are
--      rewritten from the old "category" name to the new "categoryId", so undo
--      of a change recorded before this migration still restores the category.
--      A name that only appears in history also becomes a category, so no
--      recorded state is lost.

-- CreateTable
CREATE TABLE "lore_categories" (
    "id" TEXT NOT NULL,
    "projectId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "sortOrder" INTEGER NOT NULL DEFAULT 0,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "lore_categories_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "lore_categories_projectId_sortOrder_idx" ON "lore_categories"("projectId", "sortOrder");
CREATE UNIQUE INDEX "lore_categories_projectId_name_key" ON "lore_categories"("projectId", "name");

ALTER TABLE "lore_categories" ADD CONSTRAINT "lore_categories_projectId_fkey" FOREIGN KEY ("projectId") REFERENCES "projects"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "lore_articles"
ADD COLUMN "categoryId" TEXT,
ADD COLUMN "infobox" JSONB;

-- 1. One category per distinct name per project, ordered alphabetically. The
--    first spelling alphabetically wins when names differ only by case.
INSERT INTO "lore_categories" ("id", "projectId", "name", "sortOrder", "updatedAt")
SELECT
  'lc' || replace(gen_random_uuid()::text, '-', ''),
  grouped."projectId",
  grouped."name",
  (row_number() OVER (PARTITION BY grouped."projectId" ORDER BY lower(grouped."name")) - 1)::int,
  CURRENT_TIMESTAMP
FROM (
  SELECT "projectId", min(btrim("category")) AS "name"
  FROM "lore_articles"
  WHERE "category" IS NOT NULL AND btrim("category") <> ''
  GROUP BY "projectId", lower(btrim("category"))
) AS grouped;

-- 2. Point each article at its category.
UPDATE "lore_articles" AS a
SET "categoryId" = c."id"
FROM "lore_categories" AS c
WHERE c."projectId" = a."projectId"
  AND a."category" IS NOT NULL
  AND lower(c."name") = lower(btrim(a."category"));

-- 3. Rewrite article rows held as undo data in the ledger.
CREATE FUNCTION pg_temp.lore_category_id(project_id TEXT, raw_name TEXT)
RETURNS TEXT AS $$
DECLARE
  clean TEXT := btrim(coalesce(raw_name, ''));
  found_id TEXT;
BEGIN
  IF clean = '' THEN
    RETURN NULL;
  END IF;
  SELECT "id" INTO found_id FROM "lore_categories"
  WHERE "projectId" = project_id AND lower("name") = lower(clean)
  LIMIT 1;
  IF found_id IS NULL THEN
    found_id := 'lc' || replace(gen_random_uuid()::text, '-', '');
    INSERT INTO "lore_categories" ("id", "projectId", "name", "sortOrder", "updatedAt")
    SELECT found_id, project_id, clean, coalesce(max("sortOrder") + 1, 0), CURRENT_TIMESTAMP
    FROM "lore_categories" WHERE "projectId" = project_id;
  END IF;
  RETURN found_id;
END;
$$ LANGUAGE plpgsql;

DO $$
DECLARE
  entry RECORD;
  restore JSONB;
  section TEXT;
  rows_in JSONB;
  rows_out JSONB;
  row_in JSONB;
  from_view JSONB;
  name_in_view BOOLEAN;
  category_name TEXT;
  category_id TEXT;
BEGIN
  FOR entry IN
    SELECT "id", "projectId", "restoreData", "beforeData"
    FROM "ledger_entries"
    WHERE jsonb_typeof("restoreData") = 'object'
      AND ("restoreData" #> '{rows,loreArticle}' IS NOT NULL
        OR "restoreData" #> '{cascade,loreArticle}' IS NOT NULL)
  LOOP
    restore := entry."restoreData";
    from_view := restore #> '{fromView,loreArticle}';
    name_in_view := from_view IS NOT NULL AND from_view ? 'category';

    FOREACH section IN ARRAY ARRAY['rows', 'cascade'] LOOP
      rows_in := restore #> ARRAY[section, 'loreArticle'];
      CONTINUE WHEN rows_in IS NULL OR jsonb_typeof(rows_in) <> 'array';
      rows_out := '[]'::jsonb;
      FOR row_in IN SELECT value FROM jsonb_array_elements(rows_in) LOOP
        IF row_in ? 'category' THEN
          category_name := row_in ->> 'category';
        ELSIF section = 'rows' AND name_in_view THEN
          -- Stored once, in the entry's beforeData view.
          category_name := entry."beforeData" ->> 'category';
        ELSE
          category_name := NULL;
        END IF;
        category_id := pg_temp.lore_category_id(
          coalesce(row_in ->> 'projectId', entry."projectId"),
          category_name
        );
        rows_out := rows_out || jsonb_build_array(
          (row_in - 'category') || jsonb_build_object('categoryId', category_id)
        );
        IF category_id IS NOT NULL THEN
          restore := jsonb_set(
            restore,
            '{labels}',
            coalesce(restore -> 'labels', '{}'::jsonb)
              || jsonb_build_object(category_id, btrim(category_name))
          );
        END IF;
      END LOOP;
      restore := jsonb_set(restore, ARRAY[section, 'loreArticle'], rows_out);
    END LOOP;

    IF name_in_view THEN
      restore := jsonb_set(
        restore,
        '{fromView,loreArticle}',
        coalesce(
          (SELECT jsonb_agg(field) FROM jsonb_array_elements_text(from_view) AS field
           WHERE field <> 'category'),
          '[]'::jsonb
        )
      );
    END IF;

    UPDATE "ledger_entries" SET "restoreData" = restore WHERE "id" = entry."id";
  END LOOP;
END $$;

-- The old name column and its index are replaced by the category relation.
DROP INDEX "lore_articles_projectId_category_idx";
ALTER TABLE "lore_articles" DROP COLUMN "category";

CREATE INDEX "lore_articles_categoryId_idx" ON "lore_articles"("categoryId");
CREATE INDEX "lore_articles_parentArticleId_idx" ON "lore_articles"("parentArticleId");

ALTER TABLE "lore_articles" ADD CONSTRAINT "lore_articles_categoryId_fkey" FOREIGN KEY ("categoryId") REFERENCES "lore_categories"("id") ON DELETE SET NULL ON UPDATE CASCADE;
