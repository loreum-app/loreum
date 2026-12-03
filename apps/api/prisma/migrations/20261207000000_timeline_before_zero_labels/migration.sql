-- Labels for custom-calendar values below zero, e.g. "BBY". Additive and
-- nullable: existing worlds keep their current labels.
ALTER TABLE "projects" ADD COLUMN "timelineBeforeZeroPrefix" TEXT;
ALTER TABLE "projects" ADD COLUMN "timelineBeforeZeroSuffix" TEXT;
