-- Plot structures: the writer's own structures, and what a plotline and its
-- plot points copy from the structure they started from. Expand only: the
-- running release never reads the new table, and the new columns are nullable.
-- The new table is empty, so its index and foreign key are built here.
-- plot_points holds rows, so its check is added NOT VALID and validated in the
-- next migration.

-- The ALTERs lock plotlines, plot_points, and projects. Without a limit,
-- waiting for a long query would make every later request on those tables wait
-- too. On a timeout nothing is changed.

BEGIN;

SET LOCAL lock_timeout = '5s';

ALTER TABLE "plotlines" ADD COLUMN "structureName" TEXT;

ALTER TABLE "plot_points" ADD COLUMN "guidance" TEXT,
ADD COLUMN "targetPosition" DOUBLE PRECISION;

ALTER TABLE "plot_points" ADD CONSTRAINT "plot_points_target_position_check" CHECK ("targetPosition" BETWEEN 0 AND 1) NOT VALID;

CREATE TABLE "plot_structures" (
    "id" TEXT NOT NULL,
    "projectId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "description" TEXT,
    "beats" JSONB NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "plot_structures_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "plot_structures_beats_check" CHECK (
        CASE WHEN jsonb_typeof("beats") = 'array'
             THEN jsonb_array_length("beats") BETWEEN 1 AND 60
             ELSE false END
    )
);

CREATE UNIQUE INDEX "plot_structures_projectId_name_key" ON "plot_structures"("projectId", "name");

ALTER TABLE "plot_structures" ADD CONSTRAINT "plot_structures_projectId_fkey" FOREIGN KEY ("projectId") REFERENCES "projects"("id") ON DELETE CASCADE ON UPDATE CASCADE;

COMMIT;
