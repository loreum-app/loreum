-- Who knows what, the players' present, and secret sections of text. Expand
-- only: the running release never reads the new tables and columns, and the
-- columns are nullable or have a default. The new tables are empty, so their indexes and
-- foreign keys are built here. projects and content_references hold rows, so
-- their foreign keys are added NOT VALID and their indexes are built in the
-- migrations that follow.
--
-- "fromSet" and "playersNowSet" say that an author set a moment. The running
-- release deletes a timeline event without copying its date, and its foreign
-- key then clears the only column that named the moment. The flag stays, so
-- the moment reads as lost and hides what depends on it. The checks keep a
-- moment from being stored without its flag.

-- The ALTERs lock projects, content_references, and the tables the foreign
-- keys point at. Without a limit, waiting for a long query would make every
-- later request on those tables wait too. On a timeout nothing is changed.

BEGIN;

SET LOCAL lock_timeout = '5s';

CREATE TYPE "KnowledgeAudience" AS ENUM ('CHARACTER', 'MEMBER', 'ALL_PLAYERS');

ALTER TABLE "projects" ADD COLUMN     "playersNowDate" TEXT,
ADD COLUMN     "playersNowEventId" TEXT,
ADD COLUMN     "playersNowSet" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "playersNowValue" DOUBLE PRECISION;

ALTER TABLE "content_references" ADD COLUMN     "sectionId" TEXT;

CREATE TABLE "knowledge_grants" (
    "id" TEXT NOT NULL,
    "projectId" TEXT NOT NULL,
    "entityId" TEXT,
    "loreArticleId" TEXT,
    "timelineEventId" TEXT,
    "eraId" TEXT,
    "relationshipId" TEXT,
    "entityNameId" TEXT,
    "entityStatusId" TEXT,
    "questId" TEXT,
    "sectionId" TEXT,
    "audience" "KnowledgeAudience" NOT NULL,
    "characterId" TEXT,
    "memberId" TEXT,
    "fromSet" BOOLEAN NOT NULL DEFAULT false,
    "fromEventId" TEXT,
    "fromDate" TEXT,
    "fromDateValue" DOUBLE PRECISION,
    "fromDetachedEventId" TEXT,
    "note" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "knowledge_grants_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "knowledge_grants_one_target_check" CHECK (num_nonnulls("entityId", "loreArticleId", "timelineEventId", "eraId", "relationshipId", "entityNameId", "entityStatusId", "questId", "sectionId") = 1),
    CONSTRAINT "knowledge_grants_audience_check" CHECK (
        ("audience" = 'CHARACTER') = ("characterId" IS NOT NULL)
        AND ("audience" = 'MEMBER') = ("memberId" IS NOT NULL)
    ),
    CONSTRAINT "knowledge_grants_from_set_check" CHECK ("fromSet" OR num_nonnulls("fromEventId", "fromDate", "fromDateValue", "fromDetachedEventId") = 0)
);

CREATE TABLE "text_sections" (
    "id" TEXT NOT NULL,
    "projectId" TEXT NOT NULL,
    "entityId" TEXT,
    "loreArticleId" TEXT,
    "timelineEventId" TEXT,
    "field" TEXT NOT NULL,
    "body" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "text_sections_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "text_sections_one_source_check" CHECK (num_nonnulls("entityId", "loreArticleId", "timelineEventId") = 1)
);

CREATE INDEX "knowledge_grants_projectId_idx" ON "knowledge_grants"("projectId");

CREATE INDEX "knowledge_grants_entityId_idx" ON "knowledge_grants"("entityId");

CREATE INDEX "knowledge_grants_loreArticleId_idx" ON "knowledge_grants"("loreArticleId");

CREATE INDEX "knowledge_grants_timelineEventId_idx" ON "knowledge_grants"("timelineEventId");

CREATE INDEX "knowledge_grants_eraId_idx" ON "knowledge_grants"("eraId");

CREATE INDEX "knowledge_grants_relationshipId_idx" ON "knowledge_grants"("relationshipId");

CREATE INDEX "knowledge_grants_entityNameId_idx" ON "knowledge_grants"("entityNameId");

CREATE INDEX "knowledge_grants_entityStatusId_idx" ON "knowledge_grants"("entityStatusId");

CREATE INDEX "knowledge_grants_questId_idx" ON "knowledge_grants"("questId");

CREATE INDEX "knowledge_grants_sectionId_idx" ON "knowledge_grants"("sectionId");

CREATE INDEX "knowledge_grants_characterId_idx" ON "knowledge_grants"("characterId");

CREATE INDEX "knowledge_grants_memberId_idx" ON "knowledge_grants"("memberId");

CREATE INDEX "knowledge_grants_fromEventId_idx" ON "knowledge_grants"("fromEventId");

-- One grant per target and recipient. Exactly one target column is set (see
-- the check above), and at most one recipient column.
CREATE UNIQUE INDEX "knowledge_grants_recipient_key" ON "knowledge_grants" (
    (COALESCE("entityId", "loreArticleId", "timelineEventId", "eraId", "relationshipId", "entityNameId", "entityStatusId", "questId", "sectionId")),
    "audience",
    (COALESCE("characterId", "memberId", ''))
);

CREATE INDEX "text_sections_entityId_idx" ON "text_sections"("entityId");

CREATE INDEX "text_sections_loreArticleId_idx" ON "text_sections"("loreArticleId");

CREATE INDEX "text_sections_timelineEventId_idx" ON "text_sections"("timelineEventId");

CREATE UNIQUE INDEX "text_sections_projectId_id_key" ON "text_sections"("projectId", "id");

ALTER TABLE "projects" ADD CONSTRAINT "projects_players_now_set_check" CHECK ("playersNowSet" OR num_nonnulls("playersNowEventId", "playersNowDate", "playersNowValue") = 0) NOT VALID;

ALTER TABLE "projects" ADD CONSTRAINT "projects_playersNowEventId_fkey" FOREIGN KEY ("playersNowEventId") REFERENCES "timeline_events"("id") ON DELETE SET NULL ON UPDATE CASCADE NOT VALID;

ALTER TABLE "content_references" ADD CONSTRAINT "content_references_projectId_sectionId_fkey" FOREIGN KEY ("projectId", "sectionId") REFERENCES "text_sections"("projectId", "id") ON DELETE CASCADE ON UPDATE CASCADE NOT VALID;

ALTER TABLE "knowledge_grants" ADD CONSTRAINT "knowledge_grants_projectId_fkey" FOREIGN KEY ("projectId") REFERENCES "projects"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "knowledge_grants" ADD CONSTRAINT "knowledge_grants_projectId_entityId_fkey" FOREIGN KEY ("projectId", "entityId") REFERENCES "entities"("projectId", "id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "knowledge_grants" ADD CONSTRAINT "knowledge_grants_projectId_loreArticleId_fkey" FOREIGN KEY ("projectId", "loreArticleId") REFERENCES "lore_articles"("projectId", "id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "knowledge_grants" ADD CONSTRAINT "knowledge_grants_projectId_timelineEventId_fkey" FOREIGN KEY ("projectId", "timelineEventId") REFERENCES "timeline_events"("projectId", "id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "knowledge_grants" ADD CONSTRAINT "knowledge_grants_projectId_eraId_fkey" FOREIGN KEY ("projectId", "eraId") REFERENCES "eras"("projectId", "id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "knowledge_grants" ADD CONSTRAINT "knowledge_grants_projectId_relationshipId_fkey" FOREIGN KEY ("projectId", "relationshipId") REFERENCES "relationships"("projectId", "id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "knowledge_grants" ADD CONSTRAINT "knowledge_grants_entityNameId_fkey" FOREIGN KEY ("entityNameId") REFERENCES "entity_names"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "knowledge_grants" ADD CONSTRAINT "knowledge_grants_entityStatusId_fkey" FOREIGN KEY ("entityStatusId") REFERENCES "entity_statuses"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "knowledge_grants" ADD CONSTRAINT "knowledge_grants_projectId_questId_fkey" FOREIGN KEY ("projectId", "questId") REFERENCES "quests"("projectId", "id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "knowledge_grants" ADD CONSTRAINT "knowledge_grants_projectId_sectionId_fkey" FOREIGN KEY ("projectId", "sectionId") REFERENCES "text_sections"("projectId", "id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "knowledge_grants" ADD CONSTRAINT "knowledge_grants_projectId_characterId_fkey" FOREIGN KEY ("projectId", "characterId") REFERENCES "entities"("projectId", "id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "knowledge_grants" ADD CONSTRAINT "knowledge_grants_projectId_memberId_fkey" FOREIGN KEY ("projectId", "memberId") REFERENCES "world_members"("projectId", "id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "knowledge_grants" ADD CONSTRAINT "knowledge_grants_fromEventId_fkey" FOREIGN KEY ("fromEventId") REFERENCES "timeline_events"("id") ON DELETE SET NULL ON UPDATE CASCADE;

ALTER TABLE "text_sections" ADD CONSTRAINT "text_sections_projectId_fkey" FOREIGN KEY ("projectId") REFERENCES "projects"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "text_sections" ADD CONSTRAINT "text_sections_projectId_entityId_fkey" FOREIGN KEY ("projectId", "entityId") REFERENCES "entities"("projectId", "id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "text_sections" ADD CONSTRAINT "text_sections_projectId_loreArticleId_fkey" FOREIGN KEY ("projectId", "loreArticleId") REFERENCES "lore_articles"("projectId", "id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "text_sections" ADD CONSTRAINT "text_sections_projectId_timelineEventId_fkey" FOREIGN KEY ("projectId", "timelineEventId") REFERENCES "timeline_events"("projectId", "id") ON DELETE CASCADE ON UPDATE CASCADE;

COMMIT;
