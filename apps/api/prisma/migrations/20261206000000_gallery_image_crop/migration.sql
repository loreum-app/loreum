-- Where cropping frames position each gallery image. Existing entries keep
-- the centered crop they have always had.
ALTER TABLE "entity_images"
  ADD COLUMN "cropX" DOUBLE PRECISION NOT NULL DEFAULT 50,
  ADD COLUMN "cropY" DOUBLE PRECISION NOT NULL DEFAULT 50;

ALTER TABLE "entity_images"
  ADD CONSTRAINT "entity_images_crop_range"
  CHECK ("cropX" BETWEEN 0 AND 100 AND "cropY" BETWEEN 0 AND 100);
