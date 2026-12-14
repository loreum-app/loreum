-- How many entities a world's story cutoff hides, so the worlds directory
-- counts and sorts by the public number. No world has a cutoff yet.
ALTER TABLE "projects" ADD COLUMN "hiddenRecordCount" INTEGER NOT NULL DEFAULT 0;
