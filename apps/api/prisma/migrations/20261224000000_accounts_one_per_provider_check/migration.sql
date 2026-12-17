-- Stops the deploy before the next migration builds a unique index on
-- accounts ("userId", "provider") if a user has two accounts of one
-- provider: a concurrent build would fail on them and leave an INVALID
-- index. No release has linked a second account of a provider on purpose,
-- so this should find nothing. If it does, ask the user which account they
-- use, delete the other, and deploy again. Writes nothing.
DO $$
DECLARE
  duplicates TEXT;
BEGIN
  SELECT string_agg(format('%s/%s', "userId", "provider"), ', ')
    INTO duplicates
    FROM (
      SELECT "userId", "provider"
      FROM "accounts"
      GROUP BY "userId", "provider"
      HAVING count(*) > 1
    ) AS duplicated;
  IF duplicates IS NOT NULL THEN
    RAISE EXCEPTION 'Users with more than one account of a provider (userId/provider): %', duplicates;
  END IF;
END $$;
