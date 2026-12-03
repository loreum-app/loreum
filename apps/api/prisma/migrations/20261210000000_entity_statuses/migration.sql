-- Status changes for entities: a status label that takes effect at a timeline
-- event and holds until the entity's next change. Additive only; the old
-- characters.status and organizations.status columns stay for now.
CREATE TABLE "entity_statuses" (
    "id" TEXT NOT NULL,
    "entityId" TEXT NOT NULL,
    "status" TEXT NOT NULL,
    "position" INTEGER NOT NULL,
    "secret" BOOLEAN NOT NULL DEFAULT false,
    "eventId" TEXT,
    "date" TEXT,
    "dateValue" DOUBLE PRECISION,

    CONSTRAINT "entity_statuses_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "entity_statuses_position_check" CHECK ("position" >= 0)
);

CREATE UNIQUE INDEX "entity_statuses_entityId_position_key" ON "entity_statuses"("entityId", "position");
CREATE INDEX "entity_statuses_eventId_idx" ON "entity_statuses"("eventId");

ALTER TABLE "entity_statuses" ADD CONSTRAINT "entity_statuses_entityId_fkey" FOREIGN KEY ("entityId") REFERENCES "entities"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "entity_statuses" ADD CONSTRAINT "entity_statuses_eventId_fkey" FOREIGN KEY ("eventId") REFERENCES "timeline_events"("id") ON DELETE SET NULL ON UPDATE CASCADE;
