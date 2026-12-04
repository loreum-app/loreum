-- Which side of zero a custom calendar labels the value 0 on ("0 BBY" or
-- "0 ABY"). The default keeps existing worlds' labels unchanged.
ALTER TABLE "projects" ADD COLUMN "timelineZeroSide" TEXT NOT NULL DEFAULT 'after';
ALTER TABLE "projects" ADD CONSTRAINT "projects_timelineZeroSide_check"
  CHECK ("timelineZeroSide" IN ('before', 'after'));
