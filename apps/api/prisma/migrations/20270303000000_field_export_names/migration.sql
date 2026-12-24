-- Expand: the names that custom fields have in the game data export, kept
-- apart from the fields because the previous release saves those as one list.
--
-- The foreign key locks projects. Without a limit, waiting for a long query
-- would make every later request on that table wait too. On a timeout nothing
-- is changed.

BEGIN;

SET LOCAL lock_timeout = '5s';

-- CreateTable
CREATE TABLE "field_export_names" (
    "id" TEXT NOT NULL,
    "projectId" TEXT NOT NULL,
    "typeKey" TEXT NOT NULL,
    "tableKey" TEXT NOT NULL DEFAULT '',
    "fieldKey" TEXT NOT NULL,
    "suffix" TEXT NOT NULL DEFAULT '',
    "name" TEXT NOT NULL,
    "nameKey" TEXT NOT NULL,

    CONSTRAINT "field_export_names_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "field_export_names_field_key" ON "field_export_names"("projectId", "typeKey", "tableKey", "fieldKey", "suffix");

-- CreateIndex
CREATE UNIQUE INDEX "field_export_names_name_key" ON "field_export_names"("projectId", "typeKey", "tableKey", "nameKey");

-- AddForeignKey
ALTER TABLE "field_export_names" ADD CONSTRAINT "field_export_names_projectId_fkey" FOREIGN KEY ("projectId") REFERENCES "projects"("id") ON DELETE CASCADE ON UPDATE CASCADE;

COMMIT;
