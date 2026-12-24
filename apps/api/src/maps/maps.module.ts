import { Module } from "@nestjs/common";
import { ProjectsModule } from "../projects/projects.module";
import { EntitiesModule } from "../entities/entities.module";
import { TimelineModule } from "../timeline/timeline.module";
import { MapsController } from "./maps.controller";
import { MapsService } from "./maps.service";
import { MapLayersService } from "./map-layers.service";
import { MapViewService } from "./map-view.service";
import { JourneysService } from "./journeys.service";
import { PublicMapsController } from "./public-maps.controller";

@Module({
  imports: [ProjectsModule, EntitiesModule, TimelineModule],
  controllers: [MapsController, PublicMapsController],
  providers: [MapsService, MapLayersService, MapViewService, JourneysService],
  exports: [MapsService, MapLayersService, MapViewService],
})
export class MapsModule {}
