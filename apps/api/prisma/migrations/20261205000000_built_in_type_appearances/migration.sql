-- CreateTable
CREATE TABLE "built_in_type_appearances" (
    "projectId" TEXT NOT NULL,
    "entityType" "EntityType" NOT NULL,
    "color" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "built_in_type_appearances_pkey" PRIMARY KEY ("projectId","entityType"),
    -- Items take their custom type's look; only the built-in types have a row.
    CONSTRAINT "built_in_type_appearances_entityType_check" CHECK ("entityType" IN ('CHARACTER', 'LOCATION', 'ORGANIZATION'))
);

-- AddForeignKey
ALTER TABLE "built_in_type_appearances" ADD CONSTRAINT "built_in_type_appearances_projectId_fkey" FOREIGN KEY ("projectId") REFERENCES "projects"("id") ON DELETE CASCADE ON UPDATE CASCADE;
