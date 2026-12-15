-- The date up to which the public wiki shows a world's story. Null shows
-- everything, as before.
ALTER TABLE "projects" ADD COLUMN "publicUntilDate" TEXT;
ALTER TABLE "projects" ADD COLUMN "publicUntilValue" DOUBLE PRECISION;
