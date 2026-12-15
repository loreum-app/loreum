-- Expand only: a new table that the release running during the deploy never
-- reads. The API inserts its one row the first time it starts with
-- BILLING_ENABLED=true (see PlanLimitsService.recordBillingStart).
CREATE TABLE "billing_start" (
    "id" INTEGER NOT NULL DEFAULT 1,
    "startedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "billing_start_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "billing_start_single_row" CHECK ("id" = 1)
);
