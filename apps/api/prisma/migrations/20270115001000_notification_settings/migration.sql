-- Expand: what each person wants emailed about each world, and when each
-- person last opened each world. New tables; the running release ignores
-- them. The foreign keys lock users and projects for a moment; on a lock
-- timeout nothing is changed.

BEGIN;

SET LOCAL lock_timeout = '5s';

-- CreateEnum
CREATE TYPE "NotificationLevel" AS ENUM ('ALL', 'REPLIES', 'NONE');

-- CreateTable
CREATE TABLE "notification_settings" (
    "userId" TEXT NOT NULL,
    "projectId" TEXT NOT NULL,
    "level" "NotificationLevel",
    "lastEmailedAt" TIMESTAMP(3),

    CONSTRAINT "notification_settings_pkey" PRIMARY KEY ("userId","projectId")
);

-- CreateTable
CREATE TABLE "world_visits" (
    "userId" TEXT NOT NULL,
    "projectId" TEXT NOT NULL,
    "openedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "world_visits_pkey" PRIMARY KEY ("userId","projectId")
);

-- CreateIndex
CREATE INDEX "notification_settings_projectId_idx" ON "notification_settings"("projectId");

-- CreateIndex
CREATE INDEX "world_visits_projectId_idx" ON "world_visits"("projectId");

-- AddForeignKey
ALTER TABLE "notification_settings" ADD CONSTRAINT "notification_settings_userId_fkey" FOREIGN KEY ("userId") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "notification_settings" ADD CONSTRAINT "notification_settings_projectId_fkey" FOREIGN KEY ("projectId") REFERENCES "projects"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "world_visits" ADD CONSTRAINT "world_visits_userId_fkey" FOREIGN KEY ("userId") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "world_visits" ADD CONSTRAINT "world_visits_projectId_fkey" FOREIGN KEY ("projectId") REFERENCES "projects"("id") ON DELETE CASCADE ON UPDATE CASCADE;

COMMIT;
