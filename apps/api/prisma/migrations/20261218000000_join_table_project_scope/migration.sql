-- Keeps tag, timeline, lore, and relationship links inside one world: each
-- link row carries its world's projectId, and both of its foreign keys
-- include it, so a row can only join two records of the same world.
--
-- Rows that already link two worlds can't be given one projectId, and
-- deleting them would lose data silently. The check below refuses to migrate
-- while any exist; docs/DEPLOYMENT.md has the query that lists them.
--
-- Prisma applies a migration one statement at a time, so a failure part way
-- through would leave the earlier statements applied. The check runs first,
-- before anything is changed, so its message reaches the operator; the
-- changes then run in one transaction and are applied completely or not at all.

DO $$
DECLARE
  cross_world bigint;
BEGIN
  SELECT
    (SELECT count(*) FROM "entity_tags" l
       JOIN "entities" e ON e."id" = l."entityId"
       JOIN "tags" t ON t."id" = l."tagId"
      WHERE e."projectId" <> t."projectId")
  + (SELECT count(*) FROM "lore_article_tags" l
       JOIN "lore_articles" a ON a."id" = l."loreArticleId"
       JOIN "tags" t ON t."id" = l."tagId"
      WHERE a."projectId" <> t."projectId")
  + (SELECT count(*) FROM "timeline_event_entities" l
       JOIN "timeline_events" ev ON ev."id" = l."timelineEventId"
       JOIN "entities" e ON e."id" = l."entityId"
      WHERE ev."projectId" <> e."projectId")
  + (SELECT count(*) FROM "lore_article_entities" l
       JOIN "lore_articles" a ON a."id" = l."loreArticleId"
       JOIN "entities" e ON e."id" = l."entityId"
      WHERE a."projectId" <> e."projectId")
  + (SELECT count(*) FROM "relationships" r
       JOIN "entities" s ON s."id" = r."sourceEntityId"
       JOIN "entities" t ON t."id" = r."targetEntityId"
      WHERE s."projectId" <> r."projectId" OR t."projectId" <> r."projectId")
  INTO cross_world;
  IF cross_world > 0 THEN
    RAISE EXCEPTION '% link rows join records of different worlds. Nothing was changed. Run the cross-world link check in docs/DEPLOYMENT.md, fix or delete those rows, then run prisma migrate resolve --rolled-back 20261218000000_join_table_project_scope and migrate again.', cross_world;
  END IF;
END $$;

BEGIN;

-- Targets of the composite foreign keys.
CREATE UNIQUE INDEX "entities_projectId_id_key" ON "entities"("projectId", "id");
CREATE UNIQUE INDEX "tags_projectId_id_key" ON "tags"("projectId", "id");
CREATE UNIQUE INDEX "lore_articles_projectId_id_key" ON "lore_articles"("projectId", "id");
CREATE UNIQUE INDEX "timeline_events_projectId_id_key" ON "timeline_events"("projectId", "id");

-- Each link row takes the world of the record that owns it.
ALTER TABLE "entity_tags" ADD COLUMN "projectId" TEXT;
UPDATE "entity_tags" l SET "projectId" = e."projectId"
  FROM "entities" e WHERE e."id" = l."entityId";
ALTER TABLE "entity_tags" ALTER COLUMN "projectId" SET NOT NULL;

ALTER TABLE "lore_article_tags" ADD COLUMN "projectId" TEXT;
UPDATE "lore_article_tags" l SET "projectId" = a."projectId"
  FROM "lore_articles" a WHERE a."id" = l."loreArticleId";
ALTER TABLE "lore_article_tags" ALTER COLUMN "projectId" SET NOT NULL;

ALTER TABLE "timeline_event_entities" ADD COLUMN "projectId" TEXT;
UPDATE "timeline_event_entities" l SET "projectId" = ev."projectId"
  FROM "timeline_events" ev WHERE ev."id" = l."timelineEventId";
ALTER TABLE "timeline_event_entities" ALTER COLUMN "projectId" SET NOT NULL;

ALTER TABLE "lore_article_entities" ADD COLUMN "projectId" TEXT;
UPDATE "lore_article_entities" l SET "projectId" = a."projectId"
  FROM "lore_articles" a WHERE a."id" = l."loreArticleId";
ALTER TABLE "lore_article_entities" ALTER COLUMN "projectId" SET NOT NULL;

-- Replace the single-column foreign keys with ones that include projectId.
ALTER TABLE "entity_tags" DROP CONSTRAINT "entity_tags_entityId_fkey";
ALTER TABLE "entity_tags" DROP CONSTRAINT "entity_tags_tagId_fkey";
ALTER TABLE "lore_article_tags" DROP CONSTRAINT "lore_article_tags_loreArticleId_fkey";
ALTER TABLE "lore_article_tags" DROP CONSTRAINT "lore_article_tags_tagId_fkey";
ALTER TABLE "timeline_event_entities" DROP CONSTRAINT "timeline_event_entities_timelineEventId_fkey";
ALTER TABLE "timeline_event_entities" DROP CONSTRAINT "timeline_event_entities_entityId_fkey";
ALTER TABLE "lore_article_entities" DROP CONSTRAINT "lore_article_entities_loreArticleId_fkey";
ALTER TABLE "lore_article_entities" DROP CONSTRAINT "lore_article_entities_entityId_fkey";
ALTER TABLE "relationships" DROP CONSTRAINT "relationships_sourceEntityId_fkey";
ALTER TABLE "relationships" DROP CONSTRAINT "relationships_targetEntityId_fkey";

ALTER TABLE "entity_tags" ADD CONSTRAINT "entity_tags_projectId_entityId_fkey" FOREIGN KEY ("projectId", "entityId") REFERENCES "entities"("projectId", "id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "entity_tags" ADD CONSTRAINT "entity_tags_projectId_tagId_fkey" FOREIGN KEY ("projectId", "tagId") REFERENCES "tags"("projectId", "id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "lore_article_tags" ADD CONSTRAINT "lore_article_tags_projectId_loreArticleId_fkey" FOREIGN KEY ("projectId", "loreArticleId") REFERENCES "lore_articles"("projectId", "id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "lore_article_tags" ADD CONSTRAINT "lore_article_tags_projectId_tagId_fkey" FOREIGN KEY ("projectId", "tagId") REFERENCES "tags"("projectId", "id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "timeline_event_entities" ADD CONSTRAINT "timeline_event_entities_projectId_timelineEventId_fkey" FOREIGN KEY ("projectId", "timelineEventId") REFERENCES "timeline_events"("projectId", "id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "timeline_event_entities" ADD CONSTRAINT "timeline_event_entities_projectId_entityId_fkey" FOREIGN KEY ("projectId", "entityId") REFERENCES "entities"("projectId", "id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "lore_article_entities" ADD CONSTRAINT "lore_article_entities_projectId_loreArticleId_fkey" FOREIGN KEY ("projectId", "loreArticleId") REFERENCES "lore_articles"("projectId", "id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "lore_article_entities" ADD CONSTRAINT "lore_article_entities_projectId_entityId_fkey" FOREIGN KEY ("projectId", "entityId") REFERENCES "entities"("projectId", "id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "relationships" ADD CONSTRAINT "relationships_projectId_sourceEntityId_fkey" FOREIGN KEY ("projectId", "sourceEntityId") REFERENCES "entities"("projectId", "id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "relationships" ADD CONSTRAINT "relationships_projectId_targetEntityId_fkey" FOREIGN KEY ("projectId", "targetEntityId") REFERENCES "entities"("projectId", "id") ON DELETE CASCADE ON UPDATE CASCADE;

-- Reverse lookups: the records linked to a tag or an entity (tag and entity
-- deletes, their undo snapshots, and the per-entity lists).
CREATE INDEX "entity_tags_tagId_idx" ON "entity_tags"("tagId");
CREATE INDEX "lore_article_tags_tagId_idx" ON "lore_article_tags"("tagId");
CREATE INDEX "timeline_event_entities_entityId_idx" ON "timeline_event_entities"("entityId");
CREATE INDEX "lore_article_entities_entityId_idx" ON "lore_article_entities"("entityId");
CREATE INDEX "plot_point_entities_entityId_idx" ON "plot_point_entities"("entityId");
CREATE INDEX "scene_characters_entityId_idx" ON "scene_characters"("entityId");

COMMIT;
