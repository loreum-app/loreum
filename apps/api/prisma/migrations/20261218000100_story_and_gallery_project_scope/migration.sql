-- Keeps story links, galleries, former slugs, and reference rows inside one
-- world, as 20261218000000_join_table_project_scope does for tag, timeline,
-- lore, and relationship links.
--
-- Chapters, scenes, and plot points get a copy of their world's projectId.
-- Each copy is part of the foreign key to the parent it comes from
-- (scene -> chapter -> work, plot point -> plotline), so it always equals the
-- parent's. Scene casts, scene locations and plotlines, plot point entities,
-- and gallery images get projectId too, and both of their foreign keys
-- include it. Former slugs and reference rows already have projectId; their
-- record keys now include it.
--
-- A gallery image must be an image of the entity's own world: galleries only
-- ever add images uploaded to the world, and account images (avatars) have
-- no projectId, so no gallery can use one.
--
-- The check below runs first and refuses to migrate while any row joins two
-- worlds; docs/DEPLOYMENT.md has the query that lists them. The changes then
-- run in one transaction, because Prisma applies a migration one statement
-- at a time.

DO $$
DECLARE
  cross_world bigint;
BEGIN
  WITH
    scene_world AS (
      SELECT s."id", w."projectId"
        FROM "scenes" s
        JOIN "chapters" c ON c."id" = s."chapterId"
        JOIN "works" w ON w."id" = c."workId"
    ),
    plot_point_world AS (
      SELECT p."id", pl."projectId"
        FROM "plot_points" p
        JOIN "plotlines" pl ON pl."id" = p."plotlineId"
    )
  SELECT
    (SELECT count(*) FROM "scene_characters" l
       JOIN scene_world s ON s."id" = l."sceneId"
       JOIN "entities" e ON e."id" = l."entityId"
      WHERE s."projectId" <> e."projectId")
  + (SELECT count(*) FROM "scene_settings" l
       JOIN scene_world s ON s."id" = l."sceneId"
       JOIN "entities" e ON e."id" = l."entityId"
      WHERE s."projectId" <> e."projectId")
  + (SELECT count(*) FROM "scene_arcs" l
       JOIN scene_world s ON s."id" = l."sceneId"
       JOIN "plotlines" pl ON pl."id" = l."plotlineId"
      WHERE s."projectId" <> pl."projectId")
  + (SELECT count(*) FROM "plot_point_entities" l
       JOIN plot_point_world p ON p."id" = l."plotPointId"
       JOIN "entities" e ON e."id" = l."entityId"
      WHERE p."projectId" <> e."projectId")
  + (SELECT count(*) FROM "entity_images" l
       JOIN "entities" e ON e."id" = l."entityId"
       JOIN "images" i ON i."id" = l."imageId"
      WHERE i."projectId" IS DISTINCT FROM e."projectId")
  + (SELECT count(*) FROM "entity_former_slugs" f
       JOIN "entities" e ON e."id" = f."entityId"
      WHERE f."projectId" <> e."projectId")
  + (SELECT count(*) FROM "content_references" r
       LEFT JOIN "entities" e ON e."id" = r."entityId"
       LEFT JOIN "lore_articles" a ON a."id" = r."loreArticleId"
       LEFT JOIN "timeline_events" ev ON ev."id" = r."timelineEventId"
       LEFT JOIN "plotlines" pl ON pl."id" = r."plotlineId"
       LEFT JOIN plot_point_world p ON p."id" = r."plotPointId"
       LEFT JOIN "works" w ON w."id" = r."workId"
       LEFT JOIN "chapters" c ON c."id" = r."chapterId"
       LEFT JOIN "works" cw ON cw."id" = c."workId"
       LEFT JOIN scene_world s ON s."id" = r."sceneId"
      WHERE e."projectId" <> r."projectId"
         OR a."projectId" <> r."projectId"
         OR ev."projectId" <> r."projectId"
         OR pl."projectId" <> r."projectId"
         OR p."projectId" <> r."projectId"
         OR w."projectId" <> r."projectId"
         OR cw."projectId" <> r."projectId"
         OR s."projectId" <> r."projectId")
  INTO cross_world;
  IF cross_world > 0 THEN
    RAISE EXCEPTION '% rows join records of different worlds. Nothing was changed. Run the cross-world link check in docs/DEPLOYMENT.md, fix or delete those rows, then run prisma migrate resolve --rolled-back 20261218000100_story_and_gallery_project_scope and migrate again.', cross_world;
  END IF;
END $$;

BEGIN;

-- Targets of the composite foreign keys.
CREATE UNIQUE INDEX "works_projectId_id_key" ON "works"("projectId", "id");
CREATE UNIQUE INDEX "plotlines_projectId_id_key" ON "plotlines"("projectId", "id");
CREATE UNIQUE INDEX "images_projectId_id_key" ON "images"("projectId", "id");

-- Chapters, scenes, and plot points take the world of their parent, top down.
ALTER TABLE "chapters" ADD COLUMN "projectId" TEXT;
UPDATE "chapters" c SET "projectId" = w."projectId"
  FROM "works" w WHERE w."id" = c."workId";
ALTER TABLE "chapters" ALTER COLUMN "projectId" SET NOT NULL;
CREATE UNIQUE INDEX "chapters_projectId_id_key" ON "chapters"("projectId", "id");

ALTER TABLE "scenes" ADD COLUMN "projectId" TEXT;
UPDATE "scenes" s SET "projectId" = c."projectId"
  FROM "chapters" c WHERE c."id" = s."chapterId";
ALTER TABLE "scenes" ALTER COLUMN "projectId" SET NOT NULL;
CREATE UNIQUE INDEX "scenes_projectId_id_key" ON "scenes"("projectId", "id");

ALTER TABLE "plot_points" ADD COLUMN "projectId" TEXT;
UPDATE "plot_points" p SET "projectId" = pl."projectId"
  FROM "plotlines" pl WHERE pl."id" = p."plotlineId";
ALTER TABLE "plot_points" ALTER COLUMN "projectId" SET NOT NULL;
CREATE UNIQUE INDEX "plot_points_projectId_id_key" ON "plot_points"("projectId", "id");

-- Each link row takes the world of the record that owns it.
ALTER TABLE "scene_characters" ADD COLUMN "projectId" TEXT;
UPDATE "scene_characters" l SET "projectId" = s."projectId"
  FROM "scenes" s WHERE s."id" = l."sceneId";
ALTER TABLE "scene_characters" ALTER COLUMN "projectId" SET NOT NULL;

ALTER TABLE "scene_settings" ADD COLUMN "projectId" TEXT;
UPDATE "scene_settings" l SET "projectId" = s."projectId"
  FROM "scenes" s WHERE s."id" = l."sceneId";
ALTER TABLE "scene_settings" ALTER COLUMN "projectId" SET NOT NULL;

ALTER TABLE "scene_arcs" ADD COLUMN "projectId" TEXT;
UPDATE "scene_arcs" l SET "projectId" = s."projectId"
  FROM "scenes" s WHERE s."id" = l."sceneId";
ALTER TABLE "scene_arcs" ALTER COLUMN "projectId" SET NOT NULL;

ALTER TABLE "plot_point_entities" ADD COLUMN "projectId" TEXT;
UPDATE "plot_point_entities" l SET "projectId" = p."projectId"
  FROM "plot_points" p WHERE p."id" = l."plotPointId";
ALTER TABLE "plot_point_entities" ALTER COLUMN "projectId" SET NOT NULL;

ALTER TABLE "entity_images" ADD COLUMN "projectId" TEXT;
UPDATE "entity_images" l SET "projectId" = e."projectId"
  FROM "entities" e WHERE e."id" = l."entityId";
ALTER TABLE "entity_images" ALTER COLUMN "projectId" SET NOT NULL;

-- Replace the single-column foreign keys with ones that include projectId.
ALTER TABLE "chapters" DROP CONSTRAINT "chapters_workId_fkey";
ALTER TABLE "scenes" DROP CONSTRAINT "scenes_chapterId_fkey";
ALTER TABLE "plot_points" DROP CONSTRAINT "plot_points_plotlineId_fkey";
ALTER TABLE "scene_characters" DROP CONSTRAINT "scene_characters_sceneId_fkey";
ALTER TABLE "scene_characters" DROP CONSTRAINT "scene_characters_entityId_fkey";
ALTER TABLE "scene_settings" DROP CONSTRAINT "scene_settings_sceneId_fkey";
ALTER TABLE "scene_settings" DROP CONSTRAINT "scene_settings_entityId_fkey";
ALTER TABLE "scene_arcs" DROP CONSTRAINT "scene_arcs_sceneId_fkey";
ALTER TABLE "scene_arcs" DROP CONSTRAINT "scene_arcs_plotlineId_fkey";
ALTER TABLE "plot_point_entities" DROP CONSTRAINT "plot_point_entities_plotPointId_fkey";
ALTER TABLE "plot_point_entities" DROP CONSTRAINT "plot_point_entities_entityId_fkey";
ALTER TABLE "entity_images" DROP CONSTRAINT "entity_images_entityId_fkey";
ALTER TABLE "entity_images" DROP CONSTRAINT "entity_images_imageId_fkey";
ALTER TABLE "entity_former_slugs" DROP CONSTRAINT "entity_former_slugs_entityId_fkey";
ALTER TABLE "content_references" DROP CONSTRAINT "content_references_entityId_fkey";
ALTER TABLE "content_references" DROP CONSTRAINT "content_references_loreArticleId_fkey";
ALTER TABLE "content_references" DROP CONSTRAINT "content_references_timelineEventId_fkey";
ALTER TABLE "content_references" DROP CONSTRAINT "content_references_plotlineId_fkey";
ALTER TABLE "content_references" DROP CONSTRAINT "content_references_plotPointId_fkey";
ALTER TABLE "content_references" DROP CONSTRAINT "content_references_workId_fkey";
ALTER TABLE "content_references" DROP CONSTRAINT "content_references_chapterId_fkey";
ALTER TABLE "content_references" DROP CONSTRAINT "content_references_sceneId_fkey";

ALTER TABLE "chapters" ADD CONSTRAINT "chapters_projectId_workId_fkey" FOREIGN KEY ("projectId", "workId") REFERENCES "works"("projectId", "id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "scenes" ADD CONSTRAINT "scenes_projectId_chapterId_fkey" FOREIGN KEY ("projectId", "chapterId") REFERENCES "chapters"("projectId", "id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "plot_points" ADD CONSTRAINT "plot_points_projectId_plotlineId_fkey" FOREIGN KEY ("projectId", "plotlineId") REFERENCES "plotlines"("projectId", "id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "scene_characters" ADD CONSTRAINT "scene_characters_projectId_sceneId_fkey" FOREIGN KEY ("projectId", "sceneId") REFERENCES "scenes"("projectId", "id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "scene_characters" ADD CONSTRAINT "scene_characters_projectId_entityId_fkey" FOREIGN KEY ("projectId", "entityId") REFERENCES "entities"("projectId", "id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "scene_settings" ADD CONSTRAINT "scene_settings_projectId_sceneId_fkey" FOREIGN KEY ("projectId", "sceneId") REFERENCES "scenes"("projectId", "id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "scene_settings" ADD CONSTRAINT "scene_settings_projectId_entityId_fkey" FOREIGN KEY ("projectId", "entityId") REFERENCES "entities"("projectId", "id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "scene_arcs" ADD CONSTRAINT "scene_arcs_projectId_sceneId_fkey" FOREIGN KEY ("projectId", "sceneId") REFERENCES "scenes"("projectId", "id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "scene_arcs" ADD CONSTRAINT "scene_arcs_projectId_plotlineId_fkey" FOREIGN KEY ("projectId", "plotlineId") REFERENCES "plotlines"("projectId", "id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "plot_point_entities" ADD CONSTRAINT "plot_point_entities_projectId_plotPointId_fkey" FOREIGN KEY ("projectId", "plotPointId") REFERENCES "plot_points"("projectId", "id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "plot_point_entities" ADD CONSTRAINT "plot_point_entities_projectId_entityId_fkey" FOREIGN KEY ("projectId", "entityId") REFERENCES "entities"("projectId", "id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "entity_images" ADD CONSTRAINT "entity_images_projectId_entityId_fkey" FOREIGN KEY ("projectId", "entityId") REFERENCES "entities"("projectId", "id") ON DELETE CASCADE ON UPDATE CASCADE;
-- NO ACTION, as before: the image sweep deletes an image only once no
-- gallery uses it, and the check waits for the end of the statement, so
-- deleting a project (which cascades to both tables) is not refused.
ALTER TABLE "entity_images" ADD CONSTRAINT "entity_images_projectId_imageId_fkey" FOREIGN KEY ("projectId", "imageId") REFERENCES "images"("projectId", "id") ON DELETE NO ACTION ON UPDATE CASCADE;
ALTER TABLE "entity_former_slugs" ADD CONSTRAINT "entity_former_slugs_projectId_entityId_fkey" FOREIGN KEY ("projectId", "entityId") REFERENCES "entities"("projectId", "id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "content_references" ADD CONSTRAINT "content_references_projectId_entityId_fkey" FOREIGN KEY ("projectId", "entityId") REFERENCES "entities"("projectId", "id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "content_references" ADD CONSTRAINT "content_references_projectId_loreArticleId_fkey" FOREIGN KEY ("projectId", "loreArticleId") REFERENCES "lore_articles"("projectId", "id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "content_references" ADD CONSTRAINT "content_references_projectId_timelineEventId_fkey" FOREIGN KEY ("projectId", "timelineEventId") REFERENCES "timeline_events"("projectId", "id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "content_references" ADD CONSTRAINT "content_references_projectId_plotlineId_fkey" FOREIGN KEY ("projectId", "plotlineId") REFERENCES "plotlines"("projectId", "id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "content_references" ADD CONSTRAINT "content_references_projectId_plotPointId_fkey" FOREIGN KEY ("projectId", "plotPointId") REFERENCES "plot_points"("projectId", "id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "content_references" ADD CONSTRAINT "content_references_projectId_workId_fkey" FOREIGN KEY ("projectId", "workId") REFERENCES "works"("projectId", "id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "content_references" ADD CONSTRAINT "content_references_projectId_chapterId_fkey" FOREIGN KEY ("projectId", "chapterId") REFERENCES "chapters"("projectId", "id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "content_references" ADD CONSTRAINT "content_references_projectId_sceneId_fkey" FOREIGN KEY ("projectId", "sceneId") REFERENCES "scenes"("projectId", "id") ON DELETE CASCADE ON UPDATE CASCADE;

COMMIT;
