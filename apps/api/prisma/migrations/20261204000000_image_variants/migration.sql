-- AlterTable
ALTER TABLE "images" ADD COLUMN     "variantsGeneratedAt" TIMESTAMP(3);

-- CreateTable
CREATE TABLE "image_variants" (
    "imageId" TEXT NOT NULL,
    "width" INTEGER NOT NULL,
    "storageKey" TEXT NOT NULL,
    "byteSize" INTEGER NOT NULL,

    CONSTRAINT "image_variants_pkey" PRIMARY KEY ("imageId","width")
);

-- CreateIndex
CREATE UNIQUE INDEX "image_variants_storageKey_key" ON "image_variants"("storageKey");

-- AddForeignKey
ALTER TABLE "image_variants" ADD CONSTRAINT "image_variants_imageId_fkey" FOREIGN KEY ("imageId") REFERENCES "images"("id") ON DELETE CASCADE ON UPDATE CASCADE;
