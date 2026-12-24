-- Expand: a table of story facts, and one of the conditions and outcomes that
-- use them. "onlyIf" and "makesTrue" stay, and the previous release goes on
-- writing them. The triggers at the end turn what it writes into uses.
-- See docs/superpowers/specs/2026-12-24-story-facts-and-checker.md.
--
-- The foreign keys and triggers lock projects, quest_nodes, quest_paths, and
-- conversation_lines. Without a limit, waiting for a long query would make
-- every later request on those tables wait too. On a timeout nothing is
-- changed.

BEGIN;

SET LOCAL lock_timeout = '5s';

-- CreateEnum
CREATE TYPE "StoryFactType" AS ENUM ('BOOLEAN', 'NUMBER', 'TEXT');

-- CreateEnum
CREATE TYPE "StoryFactOperator" AS ENUM ('EQUALS', 'NOT_EQUALS', 'AT_LEAST', 'AT_MOST', 'MORE_THAN', 'LESS_THAN', 'SET', 'ADD', 'SUBTRACT');

-- CreateTable
CREATE TABLE "story_facts" (
    "id" TEXT NOT NULL,
    "projectId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "nameKey" TEXT NOT NULL,
    "description" TEXT,
    "type" "StoryFactType" NOT NULL DEFAULT 'BOOLEAN',
    "startValue" TEXT NOT NULL DEFAULT 'false',
    "exportKey" TEXT NOT NULL,
    "mergedExportKeys" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "story_facts_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "story_fact_uses" (
    "id" TEXT NOT NULL,
    "projectId" TEXT NOT NULL,
    "factId" TEXT NOT NULL,
    "operator" "StoryFactOperator" NOT NULL,
    "value" TEXT NOT NULL,
    "sortOrder" INTEGER NOT NULL DEFAULT 0,
    "nodeId" TEXT,
    "pathId" TEXT,
    "lineId" TEXT,

    CONSTRAINT "story_fact_uses_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "story_facts_projectId_nameKey_key" ON "story_facts"("projectId", "nameKey");

-- CreateIndex
CREATE UNIQUE INDEX "story_facts_projectId_exportKey_key" ON "story_facts"("projectId", "exportKey");

-- CreateIndex
CREATE UNIQUE INDEX "story_facts_projectId_id_key" ON "story_facts"("projectId", "id");

-- CreateIndex
CREATE INDEX "story_fact_uses_projectId_factId_idx" ON "story_fact_uses"("projectId", "factId");

-- CreateIndex
CREATE INDEX "story_fact_uses_nodeId_idx" ON "story_fact_uses"("nodeId");

-- CreateIndex
CREATE INDEX "story_fact_uses_pathId_idx" ON "story_fact_uses"("pathId");

-- CreateIndex
CREATE INDEX "story_fact_uses_lineId_idx" ON "story_fact_uses"("lineId");

-- AddForeignKey
ALTER TABLE "story_facts" ADD CONSTRAINT "story_facts_projectId_fkey" FOREIGN KEY ("projectId") REFERENCES "projects"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "story_fact_uses" ADD CONSTRAINT "story_fact_uses_projectId_factId_fkey" FOREIGN KEY ("projectId", "factId") REFERENCES "story_facts"("projectId", "id") ON DELETE NO ACTION ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "story_fact_uses" ADD CONSTRAINT "story_fact_uses_nodeId_fkey" FOREIGN KEY ("nodeId") REFERENCES "quest_nodes"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "story_fact_uses" ADD CONSTRAINT "story_fact_uses_pathId_fkey" FOREIGN KEY ("pathId") REFERENCES "quest_paths"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "story_fact_uses" ADD CONSTRAINT "story_fact_uses_lineId_fkey" FOREIGN KEY ("lineId") REFERENCES "conversation_lines"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- A use belongs to exactly one card, path, or line, and a card only changes
-- facts.
ALTER TABLE "story_fact_uses"
  ADD CONSTRAINT "story_fact_uses_owner_check"
  CHECK (num_nonnulls("nodeId", "pathId", "lineId") = 1),
  ADD CONSTRAINT "story_fact_uses_node_check"
  CHECK ("nodeId" IS NULL OR "operator" IN ('SET', 'ADD', 'SUBTRACT'));

-- ── Reading conditions in words ───────────────────────────────────────────
-- For what the previous release writes, and for the backfill. All of it goes
-- away with "onlyIf" and "makesTrue" in a later release.

-- factNameKey in packages/references/src/story-facts.ts.
CREATE FUNCTION story_facts_name_key(name TEXT) RETURNS TEXT
LANGUAGE sql IMMUTABLE AS $$
  SELECT lower(btrim(name, E' \t\n\r') COLLATE "und-x-icu")
$$;

-- readPhrase in packages/references/src/story-facts.ts: the fact that a phrase
-- names, with the operator and the value. No row when it names none.
CREATE FUNCTION story_facts_read_phrase(
  project TEXT, phrase TEXT, is_condition BOOLEAN
) RETURNS TABLE ("factId" TEXT, "operator" "StoryFactOperator", "value" TEXT)
LANGUAGE plpgsql STABLE AS $$
DECLARE
  said TEXT := btrim(phrase, E' \t\n\r');
  yes_no "StoryFactOperator" := CASE WHEN is_condition THEN 'EQUALS' ELSE 'SET' END;
BEGIN
  RETURN QUERY
    SELECT f."id", yes_no, 'true'
    FROM "story_facts" f
    WHERE f."projectId" = project AND f."type" = 'BOOLEAN'
      AND f."nameKey" = story_facts_name_key(said);
  IF FOUND THEN RETURN; END IF;

  IF right(said, 4) = ': no' THEN
    RETURN QUERY
      SELECT f."id", yes_no, 'false'
      FROM "story_facts" f
      WHERE f."projectId" = project AND f."type" = 'BOOLEAN'
        AND f."nameKey" = story_facts_name_key(left(said, -4));
    IF FOUND THEN RETURN; END IF;
  END IF;

  RETURN QUERY
    WITH words ("operator", "between") AS (
      SELECT w."operator"::"StoryFactOperator", ' ' || w."between" || ' '
      FROM (VALUES
        ('EQUALS', 'is', TRUE),
        ('NOT_EQUALS', 'is not', TRUE),
        ('AT_LEAST', 'is at least', TRUE),
        ('AT_MOST', 'is at most', TRUE),
        ('MORE_THAN', 'is more than', TRUE),
        ('LESS_THAN', 'is less than', TRUE),
        ('SET', 'becomes', FALSE),
        ('ADD', 'goes up by', FALSE),
        ('SUBTRACT', 'goes down by', FALSE)
      ) w ("operator", "between", "forCondition")
      WHERE w."forCondition" = is_condition
    ),
    named AS (
      SELECT f."id", f."type", f."name", w."operator",
        substr(said, length(f."name") + length(w."between") + 1) AS shown
      FROM "story_facts" f, words w
      WHERE f."projectId" = project AND f."type" <> 'BOOLEAN'
        AND substr(said, length(f."name") + 1, length(w."between")) = w."between"
        AND story_facts_name_key(left(said, length(f."name"))) = f."nameKey"
    ),
    valued AS (
      SELECT n."id", n."name", n."operator",
        CASE
          WHEN n."type" = 'TEXT' THEN
            CASE WHEN n.shown ~ '^".*"$' AND length(n.shown) >= 2
              THEN substr(n.shown, 2, length(n.shown) - 2) END
          -- At most 9 digits come before the point, or 1000000000 itself.
          WHEN n.shown ~ '^-?[0-9]{1,10}(\.[0-9]{1,3})?$'
            AND abs(n.shown::NUMERIC) <= 1000000000
            THEN trim_scale(n.shown::NUMERIC)::TEXT
        END AS "value"
      FROM named n
    )
    SELECT v."id", v."operator", v."value"
    FROM valued v
    WHERE v."value" IS NOT NULL
    ORDER BY length(v."name") DESC
    LIMIT 1;
END
$$;

-- The yes/no fact with this name, made if there is none.
CREATE FUNCTION story_facts_yes_no(project TEXT, named TEXT) RETURNS TEXT
LANGUAGE plpgsql AS $$
DECLARE
  fact_name TEXT := btrim(named, E' \t\n\r');
  name_key TEXT := story_facts_name_key(named);
  new_id TEXT;
  export_key TEXT;
  found_id TEXT;
  found_type "StoryFactType";
BEGIN
  FOR attempt IN 1..5 LOOP
    SELECT f."id", f."type" INTO found_id, found_type
    FROM "story_facts" f
    WHERE f."projectId" = project AND f."nameKey" = name_key;
    IF FOUND THEN
      IF found_type = 'BOOLEAN' THEN RETURN found_id; END IF;
      -- The words name a number or text fact without saying a value.
      RETURN story_facts_yes_no(project, fact_name || ' (yes or no)');
    END IF;

    new_id := 'sf' || replace(gen_random_uuid()::TEXT, '-', '');
    export_key := name_key;
    -- A renamed or merged fact keeps the words its exported id is made from.
    IF EXISTS (
      SELECT 1 FROM "story_facts" f
      WHERE f."projectId" = project
        AND (f."exportKey" = name_key OR name_key = ANY (f."mergedExportKeys"))
    ) THEN
      export_key := name_key || ' ' || right(new_id, 8);
    END IF;
    INSERT INTO "story_facts" ("id", "projectId", "name", "nameKey", "exportKey")
    VALUES (new_id, project, fact_name, name_key, export_key)
    ON CONFLICT DO NOTHING;
    IF FOUND THEN RETURN new_id; END IF;
  END LOOP;
  RAISE EXCEPTION 'Could not make the story fact "%"', fact_name;
END
$$;

-- Writes the uses of a card, path, or line again from its words. "owner" is
-- the column of story_fact_uses that names it.
CREATE FUNCTION story_facts_sync(
  project TEXT, owner TEXT, owner_id TEXT, only_if TEXT[], makes_true TEXT[]
) RETURNS VOID
LANGUAGE plpgsql AS $$
DECLARE
  said RECORD;
  reading RECORD;
BEGIN
  EXECUTE format('DELETE FROM "story_fact_uses" WHERE %I = $1', owner)
    USING owner_id;
  -- One writer without this release's API at a time makes a world's facts, so
  -- two never wait for each other's.
  PERFORM pg_advisory_xact_lock(hashtextextended('story_facts:' || project, 0));
  FOR said IN
    SELECT p.phrase, p.nth, TRUE AS is_condition
    FROM unnest(only_if) WITH ORDINALITY p (phrase, nth)
    UNION ALL
    SELECT p.phrase, p.nth, FALSE
    FROM unnest(makes_true) WITH ORDINALITY p (phrase, nth)
    ORDER BY 3 DESC, 2
  LOOP
    CONTINUE WHEN btrim(said.phrase, E' \t\n\r') = '';
    SELECT * INTO reading
    FROM story_facts_read_phrase(project, said.phrase, said.is_condition);
    IF NOT FOUND THEN
      SELECT story_facts_yes_no(project, said.phrase) AS "factId",
        (CASE WHEN said.is_condition THEN 'EQUALS' ELSE 'SET' END)::"StoryFactOperator" AS "operator",
        'true' AS "value"
      INTO reading;
    END IF;
    INSERT INTO "story_fact_uses"
      ("id", "projectId", "factId", "operator", "value", "sortOrder", "nodeId", "pathId", "lineId")
    VALUES (
      'su' || replace(gen_random_uuid()::TEXT, '-', ''),
      project, reading."factId", reading."operator", reading."value", said.nth - 1,
      CASE WHEN owner = 'nodeId' THEN owner_id END,
      CASE WHEN owner = 'pathId' THEN owner_id END,
      CASE WHEN owner = 'lineId' THEN owner_id END
    );
  END LOOP;
END
$$;

-- ── The previous release's writes ─────────────────────────────────────────

-- This release sets loreum.story_facts on every connection and writes uses
-- itself (apps/api/src/prisma/pg-adapter.ts).
CREATE FUNCTION story_facts_on_write() RETURNS TRIGGER
LANGUAGE plpgsql AS $$
BEGIN
  IF TG_TABLE_NAME = 'quest_nodes' THEN
    PERFORM story_facts_sync(NEW."projectId", 'nodeId', NEW."id", '{}', NEW."makesTrue");
  ELSE
    PERFORM story_facts_sync(
      NEW."projectId",
      CASE TG_TABLE_NAME WHEN 'quest_paths' THEN 'pathId' ELSE 'lineId' END,
      NEW."id", NEW."onlyIf", NEW."makesTrue"
    );
  END IF;
  RETURN NULL;
END
$$;

CREATE TRIGGER "quest_nodes_story_facts_insert" AFTER INSERT ON "quest_nodes"
  FOR EACH ROW WHEN (
    current_setting('loreum.story_facts', TRUE) IS DISTINCT FROM 'on'
    AND cardinality(NEW."makesTrue") > 0
  ) EXECUTE FUNCTION story_facts_on_write();
CREATE TRIGGER "quest_nodes_story_facts_update" AFTER UPDATE ON "quest_nodes"
  FOR EACH ROW WHEN (
    current_setting('loreum.story_facts', TRUE) IS DISTINCT FROM 'on'
    AND OLD."makesTrue" IS DISTINCT FROM NEW."makesTrue"
  ) EXECUTE FUNCTION story_facts_on_write();

CREATE TRIGGER "quest_paths_story_facts_insert" AFTER INSERT ON "quest_paths"
  FOR EACH ROW WHEN (
    current_setting('loreum.story_facts', TRUE) IS DISTINCT FROM 'on'
    AND cardinality(NEW."onlyIf") + cardinality(NEW."makesTrue") > 0
  ) EXECUTE FUNCTION story_facts_on_write();
CREATE TRIGGER "quest_paths_story_facts_update" AFTER UPDATE ON "quest_paths"
  FOR EACH ROW WHEN (
    current_setting('loreum.story_facts', TRUE) IS DISTINCT FROM 'on'
    AND (OLD."onlyIf" IS DISTINCT FROM NEW."onlyIf"
      OR OLD."makesTrue" IS DISTINCT FROM NEW."makesTrue")
  ) EXECUTE FUNCTION story_facts_on_write();

CREATE TRIGGER "conversation_lines_story_facts_insert" AFTER INSERT ON "conversation_lines"
  FOR EACH ROW WHEN (
    current_setting('loreum.story_facts', TRUE) IS DISTINCT FROM 'on'
    AND cardinality(NEW."onlyIf") + cardinality(NEW."makesTrue") > 0
  ) EXECUTE FUNCTION story_facts_on_write();
CREATE TRIGGER "conversation_lines_story_facts_update" AFTER UPDATE ON "conversation_lines"
  FOR EACH ROW WHEN (
    current_setting('loreum.story_facts', TRUE) IS DISTINCT FROM 'on'
    AND (OLD."onlyIf" IS DISTINCT FROM NEW."onlyIf"
      OR OLD."makesTrue" IS DISTINCT FROM NEW."makesTrue")
  ) EXECUTE FUNCTION story_facts_on_write();

-- ── Backfill ──────────────────────────────────────────────────────────────

CREATE FUNCTION story_facts_has_words(phrases TEXT[]) RETURNS BOOLEAN
LANGUAGE sql IMMUTABLE AS $$
  SELECT EXISTS (
    SELECT 1 FROM unnest(phrases) phrase
    WHERE btrim(phrase, E' \t\n\r') <> ''
  )
$$;

-- Every card, path, and line that has words and no uses.
CREATE VIEW "story_facts_unread" AS
  SELECT n."projectId", 'quest_nodes' AS "table", 'nodeId' AS "owner", n."id"
  FROM "quest_nodes" n
  WHERE cardinality(n."makesTrue") > 0 AND story_facts_has_words(n."makesTrue")
    AND NOT EXISTS (SELECT 1 FROM "story_fact_uses" u WHERE u."nodeId" = n."id")
  UNION ALL
  SELECT p."projectId", 'quest_paths', 'pathId', p."id"
  FROM "quest_paths" p
  WHERE cardinality(p."onlyIf") + cardinality(p."makesTrue") > 0
    AND story_facts_has_words(p."onlyIf" || p."makesTrue")
    AND NOT EXISTS (SELECT 1 FROM "story_fact_uses" u WHERE u."pathId" = p."id")
  UNION ALL
  SELECT l."projectId", 'conversation_lines', 'lineId', l."id"
  FROM "conversation_lines" l
  WHERE cardinality(l."onlyIf") + cardinality(l."makesTrue") > 0
    AND story_facts_has_words(l."onlyIf" || l."makesTrue")
    AND NOT EXISTS (SELECT 1 FROM "story_fact_uses" u WHERE u."lineId" = l."id");

-- Reads the words of everything in story_facts_unread, committing after each
-- batch. Safe to stop and to run again, also while people write.
CREATE PROCEDURE story_facts_backfill(batch_size INTEGER DEFAULT 500)
LANGUAGE plpgsql AS $$
DECLARE
  project TEXT;
  batch RECORD;
  only_if TEXT[];
  makes_true TEXT[];
  read_any BOOLEAN;
BEGIN
  LOOP
    SELECT u."projectId" INTO project FROM "story_facts_unread" u LIMIT 1;
    EXIT WHEN NOT FOUND;
    -- The lock a trigger takes too, before any row lock, so this can't wait
    -- for a writer that waits for it. Rows someone is writing are left for
    -- another round.
    PERFORM pg_advisory_xact_lock(hashtextextended('story_facts:' || project, 0));
    read_any := FALSE;
    FOR batch IN
      SELECT u."table", u."owner", u."id"
      FROM "story_facts_unread" u
      WHERE u."projectId" = project
      ORDER BY u."table", u."id"
      LIMIT batch_size
    LOOP
      IF batch."table" = 'quest_nodes' THEN
        SELECT '{}'::TEXT[], n."makesTrue" INTO only_if, makes_true
        FROM "quest_nodes" n WHERE n."id" = batch."id" FOR UPDATE SKIP LOCKED;
      ELSE
        EXECUTE format(
          'SELECT "onlyIf", "makesTrue" FROM %I WHERE "id" = $1 FOR UPDATE SKIP LOCKED',
          batch."table"
        ) INTO only_if, makes_true USING batch."id";
      END IF;
      CONTINUE WHEN makes_true IS NULL;
      PERFORM story_facts_sync(project, batch."owner", batch."id", only_if, makes_true);
      read_any := TRUE;
    END LOOP;
    COMMIT;
    IF NOT read_any THEN PERFORM pg_sleep(0.2); END IF;
  END LOOP;
END
$$;

COMMIT;
