-- Whether Google verified the account's email address. Only that proves
-- ownership; an account without it can be moved off its address when
-- someone signs up with Google and proves it. A constant default, so adding
-- the column rewrites nothing, and the previous release ignores it.
ALTER TABLE "users" ADD COLUMN "emailVerified" BOOLEAN NOT NULL DEFAULT false;

-- Before 0.12.0 every account was created by a Google sign-in with that
-- Google account's address. Those releases did not read Google's verified
-- flag, but Google accounts without a verified address are rare, and the
-- address's owner already signs in with that Google account. Accounts that
-- 0.11.2 creates while it still serves during the cutover keep false.
UPDATE "users" SET "emailVerified" = true
WHERE EXISTS (
  SELECT 1 FROM "accounts"
  WHERE "accounts"."userId" = "users"."id" AND "accounts"."provider" = 'google'
);
