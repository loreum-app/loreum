-- Every organization member becomes one membership relationship from the
-- character to the organization. The role, trimmed of spaces, tabs, and
-- line breaks as the app trims it, becomes the character's side label in
-- full, even past the length new labels may have, so no membership changes
-- meaning; an empty role reads "Member of". The id is
-- derived from the pair, so the history migration that follows gives the
-- same membership the same id. No history entries are written.
INSERT INTO "relationships" (
    "id", "projectId", "sourceEntityId", "targetEntityId", "label",
    "kind", "targetLabel", "createdAt"
)
SELECT
    'orgm_' || md5(m."characterId" || ':' || m."organizationId"),
    e."projectId",
    m."characterId",
    m."organizationId",
    COALESCE(NULLIF(btrim(m."role", E' \t\r\n'), ''), 'Member of'),
    'membership',
    'Has member',
    now()
FROM "org_members" AS m
JOIN "entities" AS e ON e."id" = m."organizationId";
