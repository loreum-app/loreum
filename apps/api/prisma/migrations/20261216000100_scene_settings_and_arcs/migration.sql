-- A scene can take place in more than one location and advance more than one
-- plotline. The main location and plotline stay in scenes.locationId and
-- scenes.plotlineId; these tables hold the others, in order. Existing scenes
-- have none, so no data moves.
CREATE TABLE "scene_settings" (
    "sceneId" TEXT NOT NULL,
    "entityId" TEXT NOT NULL,
    "position" INTEGER NOT NULL,

    CONSTRAINT "scene_settings_pkey" PRIMARY KEY ("sceneId","entityId")
);

CREATE TABLE "scene_arcs" (
    "sceneId" TEXT NOT NULL,
    "plotlineId" TEXT NOT NULL,
    "position" INTEGER NOT NULL,

    CONSTRAINT "scene_arcs_pkey" PRIMARY KEY ("sceneId","plotlineId")
);

CREATE INDEX "scene_settings_entityId_idx" ON "scene_settings"("entityId");
CREATE INDEX "scene_arcs_plotlineId_idx" ON "scene_arcs"("plotlineId");

ALTER TABLE "scene_settings" ADD CONSTRAINT "scene_settings_sceneId_fkey" FOREIGN KEY ("sceneId") REFERENCES "scenes"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "scene_settings" ADD CONSTRAINT "scene_settings_entityId_fkey" FOREIGN KEY ("entityId") REFERENCES "entities"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "scene_arcs" ADD CONSTRAINT "scene_arcs_sceneId_fkey" FOREIGN KEY ("sceneId") REFERENCES "scenes"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "scene_arcs" ADD CONSTRAINT "scene_arcs_plotlineId_fkey" FOREIGN KEY ("plotlineId") REFERENCES "plotlines"("id") ON DELETE CASCADE ON UPDATE CASCADE;
