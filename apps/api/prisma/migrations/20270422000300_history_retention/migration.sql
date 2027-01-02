-- Expand only: a new table the release running during the deploy never uses.
CREATE TABLE "history_retention" (
    "userId" TEXT NOT NULL,
    "plan" "Plan" NOT NULL,
    "nextPlan" "Plan",
    "until" TIMESTAMP(3),
    "announcedUntil" TIMESTAMP(3),
    "lastUntil" TIMESTAMP(3),
    "endedAt" TIMESTAMP(3),

    CONSTRAINT "history_retention_pkey" PRIMARY KEY ("userId")
);

ALTER TABLE "history_retention" ADD CONSTRAINT "history_retention_userId_fkey" FOREIGN KEY ("userId") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;
