-- Stripe billing. Expand only: the release running during the deploy reads
-- none of these columns or tables.

-- Every world that exists now predates billing and stays exempt from plan
-- limits. Adding the column with DEFAULT true marks the existing rows
-- without rewriting the table; the default then becomes false, so a world
-- inserted by a path that does not choose is counted toward its owner's
-- plan. ProjectsService.create sets it explicitly while billing is off.
ALTER TABLE "projects" ADD COLUMN "grandfathered" BOOLEAN NOT NULL DEFAULT true;
ALTER TABLE "projects" ALTER COLUMN "grandfathered" SET DEFAULT false;
ALTER TABLE "projects" ADD COLUMN "readOnlySince" TIMESTAMP(3);

ALTER TABLE "subscriptions" ADD COLUMN "cancelAtPeriodEnd" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN "billingInterval" TEXT,
ADD COLUMN "overLimitSince" TIMESTAMP(3),
ADD COLUMN "readOnlyAfter" TIMESTAMP(3),
ADD COLUMN "keptProjectId" TEXT;

-- The column is new and empty, so validating right away scans nothing of
-- note; NOT VALID first keeps the ALTER from holding its lock for a scan.
ALTER TABLE "subscriptions" ADD CONSTRAINT "subscriptions_keptProjectId_fkey" FOREIGN KEY ("keptProjectId") REFERENCES "projects"("id") ON DELETE SET NULL ON UPDATE CASCADE NOT VALID;
ALTER TABLE "subscriptions" VALIDATE CONSTRAINT "subscriptions_keptProjectId_fkey";

CREATE TABLE "stripe_events" (
    "id" TEXT NOT NULL,
    "type" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "stripe_events_pkey" PRIMARY KEY ("id")
);
