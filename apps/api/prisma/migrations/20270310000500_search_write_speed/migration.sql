-- Makes the search index's triggers faster for statements that write many
-- records, such as an import or the undo of a large delete. What they write to
-- the index is the same.
--
-- Postgres planned the statement that compares a row with its earlier version
-- again for every new row, because a plan that knows there is no earlier
-- version is cheaper. New rows have their own statement now, and the choices
-- by kind of record are made outside the statements, so that Postgres keeps
-- one plan for each. The search for section markers, which was slow on text
-- without any, is limited to text that names one.
CREATE OR REPLACE FUNCTION search_write(p_source TEXT, before JSONB, after JSONB)
RETURNS VOID
LANGUAGE plpgsql
AS $$
DECLARE
  part TEXT := after->>search_key(p_source);
  project TEXT := after->>'projectId';
  fields REFCURSOR;
  changed RECORD;
  clean TEXT;
  piece TEXT;
  folded TEXT;
  name_key TEXT;
  words tsvector;
  at INTEGER;
  size CONSTANT INTEGER := 8000;
  overlap CONSTANT INTEGER := 100;
BEGIN
  IF before IS NULL THEN
    OPEN fields FOR
      SELECT n.*, true AS text_changed FROM search_parts(p_source, after) n
      WHERE n.txt IS NOT NULL;
  ELSE
    OPEN fields FOR
      SELECT coalesce(n.field, o.field) AS field, n.kind, n.record_id, n.gates,
        n.secret, n.authors_only, n.is_name, n.txt,
        n.txt IS DISTINCT FROM o.txt AS text_changed
      FROM search_parts(p_source, after) n
      FULL JOIN search_parts(p_source, before) o ON o.field = n.field
      WHERE n IS DISTINCT FROM o;
  END IF;
  LOOP
    FETCH fields INTO changed;
    EXIT WHEN NOT FOUND;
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
    clean := changed.txt;
    IF strpos(clean, 'loreum:section') > 0 THEN
      clean := regexp_replace(
        clean, '<!--[ \t]{0,20}loreum:section[^>\n]{0,100}>', '', 'g'
      );
    END IF;
    CONTINUE WHEN clean IS NULL OR clean !~ '\S';

    IF project IS NULL THEN
      IF p_source = 'map_routes' THEN
        SELECT m."projectId" INTO project FROM maps m
        WHERE m.id = after->>'mapId';
      ELSE
        SELECT e."projectId" INTO project FROM entities e
        WHERE e.id = after->>'entityId';
      END IF;
    END IF;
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
      IF changed.is_name THEN
        name_key := search_name_key(folded);
        words := ''::tsvector;
      ELSE
        name_key := NULL;
        words := search_words(folded);
      END IF;
      INSERT INTO search_entries (
        source, "partId", field, chunk, "projectId", kind, "recordId", gates,
        secret, "authorsOnly", "isName", "nameKey", text, words
      ) VALUES (
        p_source, part, changed.field, at, project, changed.kind,
        changed.record_id, changed.gates, changed.secret, changed.authors_only,
        changed.is_name, name_key, piece, words
      );
      EXIT WHEN length(clean) <= at * (size - overlap) + size;
      at := at + 1;
    END LOOP;
  END LOOP;
  CLOSE fields;
END
$$;
