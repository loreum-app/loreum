-- Additive only: the release before this one never reads these columns, and a
-- constant default makes ADD COLUMN a metadata change with no table rewrite.
ALTER TABLE "users" ADD COLUMN "operatorAlertsEnabled" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "users" ADD COLUMN "operatorAlertEmail" TEXT;
