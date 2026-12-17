-- Expand only: two new tables that the release running during the deploy
-- never reads.
-- CreateTable
CREATE TABLE "complimentary_plans" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "plan" "Plan" NOT NULL,
    "seats" INTEGER NOT NULL DEFAULT 1,
    "endsAt" TIMESTAMP(3),
    "note" TEXT,
    "grantedById" TEXT,
    "endedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "complimentary_plans_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "admin_actions" (
    "id" TEXT NOT NULL,
    "actorId" TEXT,
    "action" TEXT NOT NULL,
    "subjectUserId" TEXT NOT NULL,
    "details" JSONB NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "admin_actions_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "complimentary_plans_userId_idx" ON "complimentary_plans"("userId");

-- CreateIndex
CREATE INDEX "complimentary_plans_endsAt_idx" ON "complimentary_plans"("endsAt");

-- CreateIndex
CREATE INDEX "admin_actions_subjectUserId_createdAt_idx" ON "admin_actions"("subjectUserId", "createdAt");

-- CreateIndex
CREATE INDEX "admin_actions_actorId_idx" ON "admin_actions"("actorId");

-- AddForeignKey
ALTER TABLE "complimentary_plans" ADD CONSTRAINT "complimentary_plans_userId_fkey" FOREIGN KEY ("userId") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "complimentary_plans" ADD CONSTRAINT "complimentary_plans_grantedById_fkey" FOREIGN KEY ("grantedById") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "admin_actions" ADD CONSTRAINT "admin_actions_actorId_fkey" FOREIGN KEY ("actorId") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "admin_actions" ADD CONSTRAINT "admin_actions_subjectUserId_fkey" FOREIGN KEY ("subjectUserId") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;


-- An account has at most one open complimentary plan; ended ones are kept.
CREATE UNIQUE INDEX "complimentary_plans_one_open_per_user" ON "complimentary_plans"("userId") WHERE "endedAt" IS NULL;

ALTER TABLE "complimentary_plans" ADD CONSTRAINT "complimentary_plans_paid_plan" CHECK ("plan" <> 'FREE');
ALTER TABLE "complimentary_plans" ADD CONSTRAINT "complimentary_plans_positive_seats" CHECK ("seats" >= 1);
