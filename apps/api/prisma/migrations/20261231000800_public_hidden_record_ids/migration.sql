-- Expand: the records the public may not see as of the last committed change,
-- so the next change can purge the edge-cached pictures of what it hid.
-- Nullable; the running release ignores it.

-- AlterTable
ALTER TABLE "projects" ADD COLUMN "publicHiddenRecordIds" JSONB;
