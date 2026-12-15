-- The ALTER takes an ACCESS EXCLUSIVE lock on "users", which the previous
-- release keeps querying during the deploy. Waiting behind a long
-- transaction would queue every query on the table behind this one, so give
-- up after 5 seconds instead. The migration runs as one transaction, so it
-- then fails with nothing changed: mark it rolled back with
-- `prisma migrate resolve --rolled-back`, and deploy again.
-- Reset at the end so later migrations in the same session keep the default.
SET lock_timeout = '5s';

-- Whether Google verified the account's email address, the only provider
-- statement taken as proof of ownership. A constant default, so adding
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

RESET lock_timeout;
