-- Other names for entities: aliases, titles, and former names, each optionally
-- tied to a period bounded by timeline events or dates.
CREATE TABLE "entity_names" (
    "id" TEXT NOT NULL,
    "entityId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "position" INTEGER NOT NULL,
    "secret" BOOLEAN NOT NULL DEFAULT false,
    "startEventId" TEXT,
    "startDate" TEXT,
    "startDateValue" DOUBLE PRECISION,
    "endEventId" TEXT,
    "endDate" TEXT,
    "endDateValue" DOUBLE PRECISION,

    CONSTRAINT "entity_names_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "entity_names_position_check" CHECK ("position" >= 0)
);

CREATE UNIQUE INDEX "entity_names_entityId_position_key" ON "entity_names"("entityId", "position");
CREATE INDEX "entity_names_startEventId_idx" ON "entity_names"("startEventId");
CREATE INDEX "entity_names_endEventId_idx" ON "entity_names"("endEventId");

ALTER TABLE "entity_names" ADD CONSTRAINT "entity_names_entityId_fkey" FOREIGN KEY ("entityId") REFERENCES "entities"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "entity_names" ADD CONSTRAINT "entity_names_startEventId_fkey" FOREIGN KEY ("startEventId") REFERENCES "timeline_events"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "entity_names" ADD CONSTRAINT "entity_names_endEventId_fkey" FOREIGN KEY ("endEventId") REFERENCES "timeline_events"("id") ON DELETE SET NULL ON UPDATE CASCADE;
