-- Expand: the search index, the functions that compute it, and the table that
-- remembers how far the first fill has come. Nothing here changes an existing
-- table; the triggers that write the index are in the next migration.
--
-- Both extensions are trusted: any role with CREATE on the database may
-- create them. See "Workspace search" in docs/DEPLOYMENT.md for a role
-- without it.

BEGIN;

SET LOCAL lock_timeout = '5s';

CREATE EXTENSION IF NOT EXISTS pg_trgm;
CREATE EXTENSION IF NOT EXISTS btree_gin;

-- CreateTable
CREATE TABLE "search_entries" (
    "source" TEXT NOT NULL,
    "partId" TEXT NOT NULL,
    "field" TEXT NOT NULL,
    "chunk" INTEGER NOT NULL,
    "projectId" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "recordId" TEXT NOT NULL,
    "gates" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[],
    "secret" BOOLEAN NOT NULL DEFAULT false,
    "authorsOnly" BOOLEAN NOT NULL DEFAULT false,
    "isName" BOOLEAN NOT NULL DEFAULT false,
    "nameKey" TEXT,
    "text" TEXT NOT NULL,
    "words" tsvector NOT NULL,

    CONSTRAINT "search_entries_pkey" PRIMARY KEY ("source","partId","field","chunk")
);

-- CreateTable
CREATE TABLE "search_fills" (
    "source" TEXT NOT NULL,
    "position" TEXT NOT NULL DEFAULT '',
    "finishedAt" TIMESTAMP(3),

    CONSTRAINT "search_fills_pkey" PRIMARY KEY ("source")
);

-- The tables whose existing rows are still to be indexed.
INSERT INTO "search_fills" ("source") VALUES
  ('entities'), ('entity_names'), ('entity_statuses'), ('characters'),
  ('locations'), ('organizations'), ('items'), ('lore_articles'),
  ('text_sections'), ('timeline_events'), ('eras'), ('works'), ('chapters'),
  ('scenes'), ('plotlines'), ('plot_points'), ('plot_structures'), ('quests'),
  ('quest_nodes'), ('quest_paths'), ('conversations'), ('conversation_lines'),
  ('maps'), ('map_layers'), ('map_regions'), ('map_routes'),
  ('relationships'), ('tags'), ('style_guides'), ('member_notes');

-- Text for comparison: lower case, without accents. foldText in
-- src/search/search-text.ts applies the same rules to queries.
CREATE FUNCTION search_fold(input TEXT) RETURNS TEXT
LANGUAGE sql IMMUTABLE STRICT PARALLEL SAFE
AS $$
  SELECT CASE
    WHEN octet_length(input) = length(input) THEN lower(input)
    ELSE normalize(
      replace(replace(replace(replace(
        translate(
          lower(regexp_replace(
            normalize(input, NFKD),
            '[\u0300-\u036f\u0591-\u05c7\u0610-\u061a\u064b-\u065f\u0670]',
            '', 'g'
          )),
          'øłđðħŧı', 'olddhti'
        ),
        'ß', 'ss'), 'æ', 'ae'), 'œ', 'oe'), 'þ', 'th'),
      NFC)
  END
$$;

-- Folded text as its words, separated by one space: runs of letters, digits,
-- and the marks that South and Southeast Asian scripts write inside words.
CREATE FUNCTION search_spaced(folded TEXT) RETURNS TEXT
LANGUAGE sql IMMUTABLE STRICT PARALLEL SAFE
AS $$
  SELECT btrim(regexp_replace(
    folded, '[^[:alnum:]\u0900-\u0963\u0966-\u109f\u1780-\u17d3]+', ' ', 'g'
  ))
$$;

-- The words of folded text, in order.
CREATE FUNCTION search_split(folded TEXT) RETURNS SETOF TEXT
LANGUAGE sql IMMUTABLE STRICT PARALLEL SAFE
AS $$
  SELECT unnest(string_to_array(search_spaced(folded), ' '))
$$;

-- A folded name as names are compared: its words separated by one space, and
-- a word with an apostrophe kept whole.
CREATE FUNCTION search_name_key(folded TEXT) RETURNS TEXT
LANGUAGE sql IMMUTABLE STRICT PARALLEL SAFE
AS $$
  SELECT nullif(search_spaced(regexp_replace(
    folded, '([[:alnum:]])[''’ʼ](?=[[:alnum:]])', '\1', 'g'
  )), '')
$$;

-- What a piece of text is found by. Each word is kept whole. A word with an
-- apostrophe is found with and without it. Scripts written without spaces
-- give each pair of neighbouring characters.
CREATE FUNCTION search_words(folded TEXT) RETURNS tsvector
LANGUAGE plpgsql IMMUTABLE STRICT PARALLEL SAFE
AS $$
DECLARE
  rest TEXT := folded;
  found TEXT[] := ARRAY[]::TEXT[];
BEGIN
  -- Most text is ASCII, and has none of these scripts.
  IF octet_length(folded) <> length(folded) AND folded ~ '[\u0e00-\u0eff\u1000-\u109f\u1780-\u17ff\u3040-\u30ff\u3400-\u4dbf\u4e00-\u9fff\uf900-\ufaff\U00020000-\U0003ffff]' THEN
    rest := regexp_replace(folded, '[\u0e00-\u0eff\u1000-\u109f\u1780-\u17ff\u3040-\u30ff\u3400-\u4dbf\u4e00-\u9fff\uf900-\ufaff\U00020000-\U0003ffff]+', ' ', 'g');
    SELECT coalesce(array_agg(pair), found) INTO found
    FROM regexp_matches(folded, '[\u0e00-\u0eff\u1000-\u109f\u1780-\u17ff\u3040-\u30ff\u3400-\u4dbf\u4e00-\u9fff\uf900-\ufaff\U00020000-\U0003ffff]+', 'g') AS run,
      search_split(run[1]) AS word,
      LATERAL (
        SELECT letter || coalesce(lead(letter) OVER (ORDER BY place), '') AS pair
        FROM unnest(string_to_array(word, NULL)) WITH ORDINALITY AS l(letter, place)
      ) AS pairs;
  END IF;
  IF folded ~ '[''’ʼ]' THEN
    rest := concat_ws(' ', rest, (
      SELECT string_agg(regexp_replace(joined[1], '[''’ʼ]', '', 'g'), ' ')
      FROM regexp_matches(
        folded, '[[:alnum:]]+(?:[''’ʼ][[:alnum:]]+)+', 'g'
      ) AS joined
    ));
  END IF;
  rest := search_spaced(rest);
  IF rest ~ '\S{61}' THEN
    rest := regexp_replace(rest, '(\S{60})\S+', '\1', 'g');
  END IF;
  -- It sorts the words and keeps each once.
  RETURN array_to_tsvector(found || string_to_array(rest, ' '));
END
$$;

-- The words inside a stored JSON value: its strings and numbers. Ids of
-- linked records and table rows are left out.
CREATE FUNCTION search_json_text(value JSONB) RETURNS TEXT
LANGUAGE sql IMMUTABLE STRICT PARALLEL SAFE
AS $$
  SELECT string_agg(leaf #>> '{}', E'\n')
  FROM jsonb_path_query(value, 'strict $.**') AS leaf
  WHERE jsonb_typeof(leaf) IN ('string', 'number')
    AND NOT (leaf #>> '{}' ~ '^[a-z0-9]{20,40}$' AND leaf #>> '{}' ~ '[0-9]')
$$;

-- The pieces of text of one source row, each with who may read it. A row of
-- the index depends on this row of the source and no other.
CREATE FUNCTION search_parts(p_source TEXT, r JSONB)
RETURNS TABLE (
  kind TEXT, record_id TEXT, field TEXT, gates TEXT[], secret BOOLEAN,
  authors_only BOOLEAN, is_name BOOLEAN, txt TEXT
)
LANGUAGE plpgsql STABLE
AS $$
#variable_conflict use_column
DECLARE
  none CONSTANT TEXT[] := ARRAY[]::TEXT[];
  id CONSTANT TEXT := r->>'id';
  entity CONSTANT TEXT := r->>'entityId';
  hidden CONSTANT BOOLEAN := coalesce((r->>'secret')::BOOLEAN, false);
  unshown CONSTANT BOOLEAN := NOT coalesce((r->>'shownToPlayers')::BOOLEAN, false);
BEGIN
  CASE p_source
  WHEN 'entities' THEN RETURN QUERY VALUES
    ('entity', id, 'name', none, hidden, false, true, r->>'name'),
    ('entity', id, 'summary', none, hidden, false, false, r->>'summary'),
    ('entity', id, 'description', none, hidden, false, false, r->>'description'),
    ('entity', id, 'backstory', none, hidden, false, false, r->>'backstory'),
    ('entity', id, 'notes', none, hidden, false, false, r->>'notes'),
    ('entity', id, 'secrets', none, hidden, true, false, r->>'secrets');
  WHEN 'entity_names' THEN RETURN QUERY VALUES
    ('entity', entity, 'otherName', none, hidden, false, true, r->>'name');
  WHEN 'entity_statuses' THEN RETURN QUERY VALUES
    ('entity', entity, 'status', none, hidden, false, false, r->>'status');
  WHEN 'characters', 'locations', 'organizations' THEN
    RETURN QUERY VALUES
      ('entity', entity, 'species', none, false, false, false, r->>'species'),
      ('entity', entity, 'role', none, false, false, false, r->>'role'),
      ('entity', entity, 'voiceNotes', none, false, true, false, r->>'voiceNotes'),
      ('entity', entity, 'region', none, false, false, false, r->>'region'),
      ('entity', entity, 'condition', none, false, false, false, r->>'condition'),
      ('entity', entity, 'ideology', none, false, false, false, r->>'ideology'),
      ('entity', entity, 'territory', none, false, false, false, r->>'territory');
    RETURN QUERY
      SELECT 'entity', entity, 'customFields.' || f.key, none, false, false,
        false, search_json_text(f.value)
      FROM jsonb_each(
        CASE jsonb_typeof(r->'customFields') WHEN 'object' THEN r->'customFields' END
      ) AS f;
  WHEN 'items' THEN
    RETURN QUERY
      SELECT 'entity', entity, 'customFields.' || f.key, none, false, false,
        false, search_json_text(f.value)
      FROM jsonb_each(
        CASE jsonb_typeof(r->'fields') WHEN 'object' THEN r->'fields' END
      ) AS f;
  WHEN 'lore_articles' THEN RETURN QUERY VALUES
    ('lore', id, 'name', none, hidden, false, true, r->>'title'),
    ('lore', id, 'content', none, hidden, false, false, r->>'content'),
    ('lore', id, 'infobox', none, hidden, false, false, search_json_text(r->'infobox'));
  WHEN 'text_sections' THEN RETURN QUERY VALUES
    (
      CASE
        WHEN r->>'entityId' IS NOT NULL THEN 'entity'
        WHEN r->>'loreArticleId' IS NOT NULL THEN 'lore'
        ELSE 'timeline'
      END,
      coalesce(r->>'entityId', r->>'loreArticleId', r->>'timelineEventId'),
      'section', none, false, false, false, r->>'body'
    );
  WHEN 'timeline_events' THEN RETURN QUERY VALUES
    ('timeline', id, 'name', none, hidden, false, true, r->>'name'),
    ('timeline', id, 'description', none, hidden, false, false, r->>'description');
  WHEN 'eras' THEN RETURN QUERY VALUES
    ('era', id, 'name', none, hidden, false, true, r->>'name'),
    ('era', id, 'description', none, hidden, false, false, r->>'description');
  WHEN 'works' THEN RETURN QUERY VALUES
    ('work', id, 'name', none, false, false, true, r->>'title'),
    ('work', id, 'synopsis', none, false, false, false, r->>'synopsis');
  WHEN 'chapters' THEN RETURN QUERY VALUES
    ('chapter', id, 'name', none, false, false, true, r->>'title'),
    ('chapter', id, 'notes', none, false, true, false, r->>'notes');
  WHEN 'scenes' THEN RETURN QUERY VALUES
    ('scene', id, 'name', none, false, false, true, r->>'title'),
    ('scene', id, 'description', none, false, false, false, r->>'description'),
    ('scene', id, 'content', none, false, false, false, r->>'content'),
    ('scene', id, 'styleNotes', none, false, true, false, r->>'styleNotes');
  WHEN 'plotlines' THEN RETURN QUERY VALUES
    ('plotline', id, 'name', none, false, false, true, r->>'name'),
    ('plotline', id, 'description', none, false, false, false, r->>'description'),
    ('plotline', id, 'thematicStatement', none, false, false, false, r->>'thematicStatement');
  WHEN 'plot_points' THEN RETURN QUERY VALUES
    ('plot_point', id, 'name', none, false, false, true, r->>'title'),
    ('plot_point', id, 'label', none, false, false, false, r->>'label'),
    ('plot_point', id, 'description', none, false, false, false, r->>'description'),
    ('plot_point', id, 'guidance', none, false, true, false, r->>'guidance');
  WHEN 'plot_structures' THEN RETURN QUERY VALUES
    ('plot_structure', id, 'name', none, false, true, true, r->>'name'),
    ('plot_structure', id, 'description', none, false, true, false, r->>'description'),
    ('plot_structure', id, 'beats', none, false, true, false, search_json_text(r->'beats'));
  WHEN 'quests' THEN RETURN QUERY VALUES
    ('quest', id, 'name', none, unshown, false, true, r->>'name'),
    ('quest', id, 'summary', none, unshown, false, false, r->>'summary'),
    ('quest', id, 'reward', none, unshown, false, false, r->>'reward'),
    ('quest', id, 'notes', none, unshown, true, false, r->>'notes'),
    ('quest', id, 'recommendedLevel', none, unshown, true, false, r->>'recommendedLevel');
  WHEN 'quest_nodes' THEN RETURN QUERY VALUES
    ('quest', r->>'questId', 'nodeTitle', none, false, true, false, r->>'title'),
    ('quest', r->>'questId', 'nodeDescription', none, false, true, false, r->>'description');
  WHEN 'quest_paths' THEN RETURN QUERY VALUES
    ('quest', r->>'questId', 'pathLabel', none, false, true, false, r->>'label');
  WHEN 'conversations' THEN RETURN QUERY VALUES
    ('conversation', id, 'name', none, false, true, true, r->>'name'),
    ('conversation', id, 'notes', none, false, true, false, r->>'notes');
  WHEN 'conversation_lines' THEN RETURN QUERY VALUES
    ('conversation', r->>'conversationId', 'lineText', none, false, true, false, r->>'text'),
    ('conversation', r->>'conversationId', 'lineDirection', none, false, true, false, r->>'direction');
  WHEN 'maps' THEN RETURN QUERY VALUES
    ('map', id, 'name', array_remove(ARRAY[r->>'locationId'], NULL), false, false, true, r->>'name');
  WHEN 'map_layers' THEN RETURN QUERY VALUES
    ('map', r->>'mapId', 'layer', none, hidden, false, false, r->>'name');
  WHEN 'map_regions' THEN RETURN QUERY VALUES
    ('map', r->>'mapId', 'region', array_remove(ARRAY[r->>'entityId', r->>'layerId'], NULL), false, false, false, r->>'name');
  WHEN 'map_routes' THEN RETURN QUERY VALUES
    ('map', r->>'mapId', 'route', array_remove(ARRAY[r->>'fromEntityId', r->>'toEntityId', r->>'eventId', r->>'layerId'], NULL), false, false, false, r->>'name');
  WHEN 'relationships' THEN RETURN QUERY VALUES
    ('relationship', id, 'label', ARRAY[r->>'sourceEntityId', r->>'targetEntityId'], hidden, false, false, r->>'label'),
    ('relationship', id, 'targetLabel', ARRAY[r->>'sourceEntityId', r->>'targetEntityId'], hidden, false, false, r->>'targetLabel'),
    ('relationship', id, 'description', ARRAY[r->>'sourceEntityId', r->>'targetEntityId'], hidden, false, false, r->>'description');
  WHEN 'tags' THEN RETURN QUERY VALUES
    ('tag', id, 'name', none, false, false, true, r->>'name');
  WHEN 'style_guides' THEN
    RETURN QUERY
      SELECT 'style_guide', r->>'projectId', f.key, none, false, true, false, f.value
      FROM jsonb_each_text(r - ARRAY['projectId', 'createdAt', 'updatedAt']) AS f;
  WHEN 'member_notes' THEN
    IF r->>'deletedAt' IS NULL THEN RETURN QUERY VALUES
      ('note', id, 'name', none, false, false, true, r->>'title'),
      ('note', id, 'body', none, false, false, false, r->>'body');
    END IF;
  END CASE;
END
$$;

-- The column that identifies a row of a source.
CREATE FUNCTION search_key(p_source TEXT) RETURNS TEXT
LANGUAGE sql IMMUTABLE STRICT PARALLEL SAFE
AS $$
  SELECT CASE
    WHEN p_source IN ('characters', 'locations', 'organizations', 'items')
      THEN 'entityId'
    WHEN p_source = 'style_guides' THEN 'projectId'
    ELSE 'id'
  END
$$;

-- Writes the index rows of one source row that changed from `before` to
-- `after`. Only fields whose text changed are written again.
CREATE FUNCTION search_write(p_source TEXT, before JSONB, after JSONB)
RETURNS VOID
LANGUAGE plpgsql
AS $$
DECLARE
  part TEXT := after->>search_key(p_source);
  project TEXT;
  changed RECORD;
  clean TEXT;
  piece TEXT;
  folded TEXT;
  at INTEGER;
  size CONSTANT INTEGER := 8000;
  overlap CONSTANT INTEGER := 100;
BEGIN
  FOR changed IN
    SELECT coalesce(n.field, o.field) AS field, n.kind, n.record_id, n.gates,
      n.secret, n.authors_only, n.is_name, n.txt,
      n.txt IS DISTINCT FROM o.txt AS text_changed
    FROM (SELECT * FROM search_parts(p_source, after)) n
    FULL JOIN (
      SELECT * FROM search_parts(p_source, before) WHERE before IS NOT NULL
    ) o ON o.field = n.field
    WHERE n IS DISTINCT FROM o
  LOOP
    IF NOT changed.text_changed THEN
      UPDATE search_entries SET kind = changed.kind,
        "recordId" = changed.record_id, gates = changed.gates,
        secret = changed.secret, "authorsOnly" = changed.authors_only
      WHERE source = p_source AND "partId" = part AND field = changed.field;
      CONTINUE;
    END IF;

    IF before IS NOT NULL THEN
      DELETE FROM search_entries
      WHERE source = p_source AND "partId" = part AND field = changed.field;
    END IF;
    -- A section's marker is an author's, and its words have their own row.
    clean := regexp_replace(
      changed.txt, '<!--[ \t]{0,20}loreum:section[^>\n]{0,100}>', '', 'g'
    );
    CONTINUE WHEN clean IS NULL OR clean !~ '\S';

    project := coalesce(project, after->>'projectId', CASE
      WHEN p_source = 'map_routes' THEN
        (SELECT m."projectId" FROM maps m WHERE m.id = after->>'mapId')
      ELSE
        (SELECT e."projectId" FROM entities e WHERE e.id = after->>'entityId')
    END);
    at := 0;
    LOOP
      piece := substr(clean, at * (size - overlap) + 1, size);
      -- A word cut by the split is whole in the neighbouring piece.
      IF at > 0 THEN
        piece := regexp_replace(piece, '^\S{0,80}\s', '');
      END IF;
      IF length(clean) > at * (size - overlap) + size THEN
        piece := left(piece, -length(right(piece, 80)))
          || regexp_replace(right(piece, 80), '\s\S*$', '');
      END IF;
      folded := search_fold(regexp_replace(piece, '\]\([^)\s]*\)', ' ', 'g'));
      INSERT INTO search_entries (
        source, "partId", field, chunk, "projectId", kind, "recordId", gates,
        secret, "authorsOnly", "isName", "nameKey", text, words
      ) VALUES (
        p_source, part, changed.field, at, project, changed.kind,
        changed.record_id, changed.gates, changed.secret, changed.authors_only,
        changed.is_name,
        CASE WHEN changed.is_name THEN search_name_key(folded) END,
        piece,
        CASE WHEN changed.is_name THEN ''::tsvector ELSE search_words(folded) END
      );
      EXIT WHEN length(clean) <= at * (size - overlap) + size;
      at := at + 1;
    END LOOP;
  END LOOP;
END
$$;

-- Keeps the index in step with one source table, in the same transaction. The
-- triggers name the columns that search_parts reads, so a change to any other
-- column of a record costs nothing here.
CREATE FUNCTION search_sync() RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
DECLARE
  -- TG_TABLE_NAME has the collation "C", which no index on text has: passed
  -- on as it is, it would make every statement read the whole table.
  source_table TEXT := TG_TABLE_NAME;
  part TEXT;
BEGIN
  IF TG_OP = 'DELETE' THEN
    -- By its column rather than as JSON, which would read all its text. A
    -- world that is deleted has no index rows left when its records go.
    IF source_table IN ('characters', 'locations', 'organizations', 'items') THEN
      part := OLD."entityId";
    ELSIF source_table = 'style_guides' THEN
      part := OLD."projectId";
    ELSE
      part := OLD.id;
    END IF;
    DELETE FROM search_entries WHERE source = source_table AND "partId" = part;
  ELSIF TG_OP = 'INSERT' THEN
    PERFORM search_write(source_table, NULL, to_jsonb(NEW));
  ELSE
    PERFORM search_write(source_table, to_jsonb(OLD), to_jsonb(NEW));
  END IF;
  RETURN NULL;
END
$$;

-- Removes a deleted world from the index. This is a trigger and not a cascading
-- foreign key because a cascade needs an index on "projectId" over all rows.
-- With one, Postgres plans a search for a common word as a read of all the
-- world's texts, which takes several times as long as the index on words. Each
-- statement here can use one of the partial indexes.
CREATE FUNCTION search_forget_world() RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
BEGIN
  DELETE FROM search_entries WHERE "projectId" = OLD.id AND "isName";
  DELETE FROM search_entries WHERE "projectId" = OLD.id AND NOT "isName";
  RETURN NULL;
END
$$;

-- The next rows of a source to index, in the order of their ids. Index rows
-- in between whose source row is gone are removed.
CREATE FUNCTION search_next(p_source TEXT, after TEXT, size INTEGER)
RETURNS SETOF TEXT
LANGUAGE plpgsql
AS $$
DECLARE
  ids TEXT[];
BEGIN
  EXECUTE format(
    'SELECT coalesce(array_agg(id ORDER BY id), ARRAY[]::TEXT[]) FROM (
       SELECT %1$I AS id FROM %2$I WHERE %1$I > $1 ORDER BY 1 LIMIT $2
     ) next_rows',
    search_key(p_source), p_source
  ) INTO ids USING after, size;
  EXECUTE format(
    'DELETE FROM search_entries s
     WHERE s.source = $1 AND s."partId" > $2 AND ($3 IS NULL OR s."partId" <= $3)
       AND NOT EXISTS (SELECT FROM %2$I t WHERE t.%1$I = s."partId")',
    search_key(p_source), p_source
  ) USING p_source, after,
    CASE WHEN cardinality(ids) = size THEN ids[size] END;
  RETURN QUERY SELECT unnest(ids);
END
$$;

-- Indexes these rows of a source again, and returns those it did. With
-- `wait` false it skips rows that someone else is changing.
CREATE FUNCTION search_refresh(p_source TEXT, p_ids TEXT[], wait BOOLEAN)
RETURNS SETOF TEXT
LANGUAGE plpgsql
AS $$
DECLARE
  found_row RECORD;
BEGIN
  FOR found_row IN EXECUTE format(
    'SELECT %1$I AS id, to_jsonb(t) AS content FROM %2$I t
     WHERE %1$I = ANY($1) ORDER BY 1 FOR SHARE %3$s',
    search_key(p_source), p_source, CASE WHEN wait THEN '' ELSE 'SKIP LOCKED' END
  ) USING p_ids
  LOOP
    DELETE FROM search_entries
    WHERE source = p_source AND "partId" = found_row.id;
    PERFORM search_write(p_source, NULL, found_row.content);
    RETURN NEXT found_row.id;
  END LOOP;
END
$$;

COMMIT;
