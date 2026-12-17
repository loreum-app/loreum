-- The ALTER takes an ACCESS EXCLUSIVE lock on "sessions", which the previous
-- release keeps querying during the deploy. Waiting behind a long
-- transaction would queue every query on the table behind this one, so give
-- up after 5 seconds instead. The migration runs as one transaction, so it
-- then fails with nothing changed: mark it rolled back with
-- `prisma migrate resolve --rolled-back`, and deploy again.
-- Reset at the end so later migrations in the same session keep the default.
SET lock_timeout = '5s';

-- Issued-at of the token a session's last rotation replaced, so only that
-- token is answered with the newest one during the grace period. Nullable,
-- so adding it rewrites nothing and the previous release ignores it.
ALTER TABLE "sessions" ADD COLUMN "previousTokenIat" INTEGER;

RESET lock_timeout;
