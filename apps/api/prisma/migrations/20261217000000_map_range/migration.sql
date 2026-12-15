-- The range the relationship map's time slider opens at. Null for both
-- opens it at the whole timeline, as before.
ALTER TABLE "projects" ADD COLUMN "mapRangeStart" DOUBLE PRECISION;
ALTER TABLE "projects" ADD COLUMN "mapRangeEnd" DOUBLE PRECISION;
