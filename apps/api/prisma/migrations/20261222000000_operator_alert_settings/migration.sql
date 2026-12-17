-- The ALTERs take an ACCESS EXCLUSIVE lock on "users", which the previous
-- release keeps querying during the deploy. Waiting behind a long
-- transaction would queue every query on the table behind this one, so give
-- up after 5 seconds instead. The migration runs as one transaction, so it
-- then fails with nothing changed: mark it rolled back with
-- `prisma migrate resolve --rolled-back`, and deploy again.
-- Reset at the end so later migrations in the same session keep the default.
SET lock_timeout = '5s';

-- Additive only: the release before this one never reads these columns, and a
-- constant default makes ADD COLUMN a metadata change with no table rewrite.
ALTER TABLE "users" ADD COLUMN "operatorAlertsEnabled" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "users" ADD COLUMN "operatorAlertEmail" TEXT;

RESET lock_timeout;
