import { Module } from "@nestjs/common";
import { ProjectsModule } from "../projects/projects.module";
import { MapsController } from "./maps.controller";
import { MapsService } from "./maps.service";
import { MapViewService } from "./map-view.service";
import { PublicMapsController } from "./public-maps.controller";

@Module({
  imports: [ProjectsModule],
  controllers: [MapsController, PublicMapsController],
  providers: [MapsService, MapViewService],
  exports: [MapsService, MapViewService],
})
export class MapsModule {}
