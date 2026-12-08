-- History recorded before this release stores relationship rows with a
-- "bidirectional" flag, and organization members as rows of org_members.
-- Each entry's restore data is rewritten into the rows undo now writes back,
-- so undoing an entry recorded before the upgrade puts back the same
-- relationships and memberships. The recorded views (beforeData, afterData)
-- stay as they were, and no history entries are written.
--
-- 1. A relationship row gets the target-side label its flag meant: a two-way
--    relationship read the same from both sides, so the target side gets its
--    label, and a one-way one gets none. It is a general relationship with an
--    open period. A stored row whose label or flag is in the entry's view
--    (listed in fromView) reads them from beforeData. Rows without the flag
--    were written by this release and are left alone, so the rewrite can run
--    again safely.
-- 2. Members removed by a delete (an organization's own members, or a
--    character's memberships) become deleted membership relationships.
-- 3. An organization edit's members (adding or removing one) become the
--    organization's membership set, restored by undo in place of the
--    memberships this migration created.
--
-- Membership rows use the id the members migration gives the same pair, the
-- entry's project, and the entry's time as their creation time.
CREATE FUNCTION "rewrite_membership_restore"(
    restore JSONB,
    before_view JSONB,
    entry_operation "LedgerOperation",
    project_id TEXT,
    entry_created_at TIMESTAMP(3)
) RETURNS JSONB LANGUAGE plpgsql AS $$
DECLARE
    from_view JSONB := restore #> '{fromView,relationship}';
    flag_in_view BOOLEAN := COALESCE(from_view ? 'bidirectional', false);
    created TEXT := to_char(entry_created_at, 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"');
    part TEXT;
    destination TEXT;
    relationship_rows JSONB;
    rewritten JSONB;
    relationship_row JSONB;
    row_label JSONB;
    two_way JSONB;
    members JSONB;
    memberships JSONB;
BEGIN
    FOREACH part IN ARRAY ARRAY['rows', 'cascade'] LOOP
        relationship_rows := restore #> ARRAY[part, 'relationship'];
        CONTINUE WHEN jsonb_typeof(relationship_rows) IS DISTINCT FROM 'array';
        rewritten := '[]'::jsonb;
        FOR relationship_row IN
            SELECT value FROM jsonb_array_elements(relationship_rows)
        LOOP
            IF relationship_row ? 'bidirectional'
               OR (part = 'rows' AND flag_in_view) THEN
                row_label := COALESCE(
                    relationship_row -> 'label', before_view -> 'label');
                two_way := COALESCE(
                    relationship_row -> 'bidirectional',
                    before_view -> 'bidirectional');
                relationship_row := (relationship_row - 'bidirectional')
                    || jsonb_build_object(
                        'kind', 'general',
                        'targetLabel',
                        CASE WHEN two_way = 'true'::jsonb THEN row_label END,
                        'startEventId', NULL,
                        'startDate', NULL,
                        'startDateValue', NULL,
                        'startDetachedEventId', NULL,
                        'endEventId', NULL,
                        'endDate', NULL,
                        'endDateValue', NULL,
                        'endDetachedEventId', NULL);
            END IF;
            rewritten := rewritten || jsonb_build_array(relationship_row);
        END LOOP;
        restore := jsonb_set(restore, ARRAY[part, 'relationship'], rewritten);
    END LOOP;
    IF flag_in_view THEN
        restore := jsonb_set(
            restore, '{fromView,relationship}', from_view - 'bidirectional');
    END IF;

    FOREACH part IN ARRAY ARRAY['rows', 'cascade'] LOOP
        members := restore #> ARRAY[part, 'orgMember'];
        CONTINUE WHEN jsonb_typeof(members) IS DISTINCT FROM 'array';
        SELECT COALESCE(jsonb_agg(jsonb_build_object(
                'id', 'orgm_' || md5(
                    (m.member ->> 'characterId') || ':'
                    || (m.member ->> 'organizationId')),
                'projectId', project_id,
                'sourceEntityId', m.member ->> 'characterId',
                'targetEntityId', m.member ->> 'organizationId',
                'label', COALESCE(
                    NULLIF(btrim(m.member ->> 'role', E' \t\r\n'), ''),
                    'Member of'),
                'description', NULL,
                'metadata', NULL,
                'kind', 'membership',
                'targetLabel', 'Has member',
                'startEventId', NULL,
                'startDate', NULL,
                'startDateValue', NULL,
                'startDetachedEventId', NULL,
                'endEventId', NULL,
                'endDate', NULL,
                'endDateValue', NULL,
                'endDetachedEventId', NULL,
                'createdAt', created) ORDER BY m.position), '[]'::jsonb)
        INTO memberships
        FROM jsonb_array_elements(members) WITH ORDINALITY AS m(member, position);

        restore := jsonb_set(restore, ARRAY[part], (restore -> part) - 'orgMember');
        destination := CASE
            WHEN entry_operation = 'UPDATE' AND part = 'rows' THEN 'rows'
            ELSE 'cascade'
        END;
        restore := jsonb_set(
            restore,
            ARRAY[destination],
            COALESCE(restore -> destination, '{}'::jsonb) || jsonb_build_object(
                'relationship',
                COALESCE(restore #> ARRAY[destination, 'relationship'], '[]'::jsonb)
                    || memberships));
    END LOOP;
    RETURN restore;
END;
$$;

UPDATE "ledger_entries"
SET "restoreData" = "rewrite_membership_restore"(
    "restoreData", "beforeData", "operation", "projectId", "createdAt")
WHERE jsonb_typeof("restoreData") = 'object'
  AND (
    "restoreData" -> 'rows' ?| ARRAY['relationship', 'orgMember']
    OR "restoreData" -> 'cascade' ?| ARRAY['relationship', 'orgMember']
  );

DROP FUNCTION "rewrite_membership_restore"(
    JSONB, JSONB, "LedgerOperation", TEXT, TIMESTAMP(3));
