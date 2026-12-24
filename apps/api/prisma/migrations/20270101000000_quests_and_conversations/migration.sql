-- Quests, conversations, and work formats. Expand only: the running release
-- never reads the new tables and columns, and works.format has a default, so
-- it can still create works. The tables are new and empty, so their indexes
-- and foreign keys are built here. content_references is large, so its
-- foreign keys are added NOT VALID and its indexes are built in the
-- migrations that follow.

BEGIN;

CREATE TYPE "WorkFormat" AS ENUM ('NOVEL', 'FILM', 'TV_SEASON', 'GAME', 'CAMPAIGN');

CREATE TYPE "QuestStatus" AS ENUM ('PLANNED', 'ACTIVE', 'COMPLETED', 'FAILED', 'ABANDONED');

CREATE TYPE "QuestNodeKind" AS ENUM ('STEP', 'CHOICE', 'CONVERSATION', 'ENDING');

CREATE TYPE "ConversationLineKind" AS ENUM ('LINE', 'REPLY', 'ENDING', 'JUMP');

ALTER TABLE "works" ADD COLUMN     "format" "WorkFormat" NOT NULL DEFAULT 'NOVEL';

ALTER TABLE "content_references" ADD COLUMN     "conversationId" TEXT,
ADD COLUMN     "questId" TEXT;

CREATE TABLE "quests" (
    "id" TEXT NOT NULL,
    "projectId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "slug" TEXT NOT NULL,
    "summary" TEXT,
    "notes" TEXT,
    "status" "QuestStatus" NOT NULL DEFAULT 'PLANNED',
    "giverId" TEXT,
    "locationId" TEXT,
    "reward" TEXT,
    "recommendedLevel" TEXT,
    "chapterId" TEXT,
    "shownToPlayers" BOOLEAN NOT NULL DEFAULT false,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "quests_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "quest_nodes" (
    "id" TEXT NOT NULL,
    "projectId" TEXT NOT NULL,
    "questId" TEXT NOT NULL,
    "kind" "QuestNodeKind" NOT NULL,
    "title" TEXT NOT NULL DEFAULT '',
    "description" TEXT,
    "x" INTEGER NOT NULL,
    "y" INTEGER NOT NULL,
    "locationId" TEXT,
    "timelineEventId" TEXT,
    "conversationId" TEXT,
    "makesTrue" TEXT[] DEFAULT ARRAY[]::TEXT[],

    CONSTRAINT "quest_nodes_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "quest_nodes_conversation_check" CHECK (("kind" = 'CONVERSATION') = ("conversationId" IS NOT NULL))
);

CREATE TABLE "quest_node_characters" (
    "projectId" TEXT NOT NULL,
    "nodeId" TEXT NOT NULL,
    "entityId" TEXT NOT NULL,

    CONSTRAINT "quest_node_characters_pkey" PRIMARY KEY ("nodeId","entityId")
);

CREATE TABLE "quest_paths" (
    "id" TEXT NOT NULL,
    "projectId" TEXT NOT NULL,
    "questId" TEXT NOT NULL,
    "fromNodeId" TEXT NOT NULL,
    "toNodeId" TEXT,
    "label" TEXT NOT NULL DEFAULT '',
    "onlyIf" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "makesTrue" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "sortOrder" INTEGER NOT NULL DEFAULT 0,
    "endingLineId" TEXT,

    CONSTRAINT "quest_paths_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "conversations" (
    "id" TEXT NOT NULL,
    "projectId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "slug" TEXT NOT NULL,
    "notes" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "conversations_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "conversation_lines" (
    "id" TEXT NOT NULL,
    "projectId" TEXT NOT NULL,
    "conversationId" TEXT NOT NULL,
    "parentId" TEXT,
    "sortOrder" INTEGER NOT NULL DEFAULT 0,
    "kind" "ConversationLineKind" NOT NULL,
    "text" TEXT NOT NULL DEFAULT '',
    "speakerId" TEXT,
    "direction" TEXT,
    "onlyIf" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "makesTrue" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "goesToId" TEXT,

    CONSTRAINT "conversation_lines_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "conversation_lines_jump_check" CHECK (("kind" = 'JUMP') = ("goesToId" IS NOT NULL)),
    CONSTRAINT "conversation_lines_speaker_check" CHECK ("kind" = 'LINE' OR "speakerId" IS NULL)
);

CREATE INDEX "quests_giverId_idx" ON "quests"("giverId");

CREATE INDEX "quests_locationId_idx" ON "quests"("locationId");

CREATE INDEX "quests_chapterId_idx" ON "quests"("chapterId");

CREATE UNIQUE INDEX "quests_projectId_slug_key" ON "quests"("projectId", "slug");

CREATE UNIQUE INDEX "quests_projectId_id_key" ON "quests"("projectId", "id");

CREATE INDEX "quest_nodes_locationId_idx" ON "quest_nodes"("locationId");

CREATE INDEX "quest_nodes_timelineEventId_idx" ON "quest_nodes"("timelineEventId");

CREATE INDEX "quest_nodes_conversationId_idx" ON "quest_nodes"("conversationId");

CREATE UNIQUE INDEX "quest_nodes_projectId_id_key" ON "quest_nodes"("projectId", "id");

CREATE UNIQUE INDEX "quest_nodes_questId_id_key" ON "quest_nodes"("questId", "id");

CREATE INDEX "quest_node_characters_entityId_idx" ON "quest_node_characters"("entityId");

CREATE INDEX "quest_paths_questId_fromNodeId_idx" ON "quest_paths"("questId", "fromNodeId");

CREATE INDEX "quest_paths_questId_toNodeId_idx" ON "quest_paths"("questId", "toNodeId");

CREATE UNIQUE INDEX "quest_paths_fromNodeId_endingLineId_key" ON "quest_paths"("fromNodeId", "endingLineId");

CREATE UNIQUE INDEX "conversations_projectId_slug_key" ON "conversations"("projectId", "slug");

CREATE UNIQUE INDEX "conversations_projectId_id_key" ON "conversations"("projectId", "id");

CREATE INDEX "conversation_lines_conversationId_parentId_sortOrder_idx" ON "conversation_lines"("conversationId", "parentId", "sortOrder");

CREATE INDEX "conversation_lines_conversationId_goesToId_idx" ON "conversation_lines"("conversationId", "goesToId");

CREATE INDEX "conversation_lines_speakerId_idx" ON "conversation_lines"("speakerId");

CREATE UNIQUE INDEX "conversation_lines_conversationId_id_key" ON "conversation_lines"("conversationId", "id");

ALTER TABLE "quests" ADD CONSTRAINT "quests_projectId_fkey" FOREIGN KEY ("projectId") REFERENCES "projects"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "quests" ADD CONSTRAINT "quests_giverId_fkey" FOREIGN KEY ("giverId") REFERENCES "entities"("id") ON DELETE SET NULL ON UPDATE CASCADE;

ALTER TABLE "quests" ADD CONSTRAINT "quests_locationId_fkey" FOREIGN KEY ("locationId") REFERENCES "entities"("id") ON DELETE SET NULL ON UPDATE CASCADE;

ALTER TABLE "quests" ADD CONSTRAINT "quests_chapterId_fkey" FOREIGN KEY ("chapterId") REFERENCES "chapters"("id") ON DELETE SET NULL ON UPDATE CASCADE;

ALTER TABLE "quest_nodes" ADD CONSTRAINT "quest_nodes_projectId_questId_fkey" FOREIGN KEY ("projectId", "questId") REFERENCES "quests"("projectId", "id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "quest_nodes" ADD CONSTRAINT "quest_nodes_locationId_fkey" FOREIGN KEY ("locationId") REFERENCES "entities"("id") ON DELETE SET NULL ON UPDATE CASCADE;

ALTER TABLE "quest_nodes" ADD CONSTRAINT "quest_nodes_timelineEventId_fkey" FOREIGN KEY ("timelineEventId") REFERENCES "timeline_events"("id") ON DELETE SET NULL ON UPDATE CASCADE;

ALTER TABLE "quest_nodes" ADD CONSTRAINT "quest_nodes_projectId_conversationId_fkey" FOREIGN KEY ("projectId", "conversationId") REFERENCES "conversations"("projectId", "id") ON DELETE NO ACTION ON UPDATE CASCADE;

ALTER TABLE "quest_node_characters" ADD CONSTRAINT "quest_node_characters_projectId_nodeId_fkey" FOREIGN KEY ("projectId", "nodeId") REFERENCES "quest_nodes"("projectId", "id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "quest_node_characters" ADD CONSTRAINT "quest_node_characters_projectId_entityId_fkey" FOREIGN KEY ("projectId", "entityId") REFERENCES "entities"("projectId", "id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "quest_paths" ADD CONSTRAINT "quest_paths_projectId_questId_fkey" FOREIGN KEY ("projectId", "questId") REFERENCES "quests"("projectId", "id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "quest_paths" ADD CONSTRAINT "quest_paths_questId_fromNodeId_fkey" FOREIGN KEY ("questId", "fromNodeId") REFERENCES "quest_nodes"("questId", "id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "quest_paths" ADD CONSTRAINT "quest_paths_questId_toNodeId_fkey" FOREIGN KEY ("questId", "toNodeId") REFERENCES "quest_nodes"("questId", "id") ON DELETE NO ACTION ON UPDATE CASCADE;

ALTER TABLE "conversations" ADD CONSTRAINT "conversations_projectId_fkey" FOREIGN KEY ("projectId") REFERENCES "projects"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "conversation_lines" ADD CONSTRAINT "conversation_lines_projectId_conversationId_fkey" FOREIGN KEY ("projectId", "conversationId") REFERENCES "conversations"("projectId", "id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "conversation_lines" ADD CONSTRAINT "conversation_lines_conversationId_parentId_fkey" FOREIGN KEY ("conversationId", "parentId") REFERENCES "conversation_lines"("conversationId", "id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "conversation_lines" ADD CONSTRAINT "conversation_lines_speakerId_fkey" FOREIGN KEY ("speakerId") REFERENCES "entities"("id") ON DELETE SET NULL ON UPDATE CASCADE;

ALTER TABLE "conversation_lines" ADD CONSTRAINT "conversation_lines_conversationId_goesToId_fkey" FOREIGN KEY ("conversationId", "goesToId") REFERENCES "conversation_lines"("conversationId", "id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "content_references" ADD CONSTRAINT "content_references_projectId_questId_fkey" FOREIGN KEY ("projectId", "questId") REFERENCES "quests"("projectId", "id") ON DELETE CASCADE ON UPDATE CASCADE NOT VALID;

ALTER TABLE "content_references" ADD CONSTRAINT "content_references_projectId_conversationId_fkey" FOREIGN KEY ("projectId", "conversationId") REFERENCES "conversations"("projectId", "id") ON DELETE CASCADE ON UPDATE CASCADE NOT VALID;

COMMIT;
