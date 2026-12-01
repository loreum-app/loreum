-- CreateTable
CREATE TABLE "images" (
    "id" TEXT NOT NULL,
    "projectId" TEXT NOT NULL,
    "storageKey" TEXT NOT NULL,
    "contentType" TEXT NOT NULL,
    "byteSize" INTEGER NOT NULL,
    "width" INTEGER NOT NULL,
    "height" INTEGER NOT NULL,
    "uploadedById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "images_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "entity_images" (
    "entityId" TEXT NOT NULL,
    "imageId" TEXT NOT NULL,
    "label" TEXT,
    "caption" TEXT,
    "position" INTEGER NOT NULL,
    "isProfile" BOOLEAN NOT NULL DEFAULT false,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "entity_images_pkey" PRIMARY KEY ("entityId","imageId")
);

-- CreateIndex
CREATE UNIQUE INDEX "images_storageKey_key" ON "images"("storageKey");

-- CreateIndex
CREATE INDEX "images_projectId_createdAt_idx" ON "images"("projectId", "createdAt");

-- CreateIndex
CREATE INDEX "images_uploadedById_idx" ON "images"("uploadedById");

-- CreateIndex
CREATE INDEX "entity_images_imageId_idx" ON "entity_images"("imageId");

-- AddForeignKey
ALTER TABLE "images" ADD CONSTRAINT "images_projectId_fkey" FOREIGN KEY ("projectId") REFERENCES "projects"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "images" ADD CONSTRAINT "images_uploadedById_fkey" FOREIGN KEY ("uploadedById") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "entity_images" ADD CONSTRAINT "entity_images_entityId_fkey" FOREIGN KEY ("entityId") REFERENCES "entities"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "entity_images" ADD CONSTRAINT "entity_images_imageId_fkey" FOREIGN KEY ("imageId") REFERENCES "images"("id") ON DELETE NO ACTION ON UPDATE CASCADE;

-- At most one profile image per entity. Prisma cannot express partial
-- indexes, so this one is maintained here only.
CREATE UNIQUE INDEX "entity_images_one_profile_per_entity" ON "entity_images"("entityId") WHERE "isProfile";
