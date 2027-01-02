-- Expand only: a nullable column the release running during the deploy never
-- reads or writes. The images it stores keep null, and the
-- images:remove-metadata script reaches them.
ALTER TABLE "images" ADD COLUMN "metadataRemovedAt" TIMESTAMP(3);
