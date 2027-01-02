-- Expand only: a new table that the release running during the deploy never
-- reads or writes.
CREATE TABLE "email_code_limits" (
    "key" TEXT NOT NULL,
    "count" INTEGER NOT NULL,
    "windowStartedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "email_code_limits_pkey" PRIMARY KEY ("key")
);

CREATE INDEX "email_code_limits_windowStartedAt_idx" ON "email_code_limits"("windowStartedAt");
