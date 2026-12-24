import { Module } from "@nestjs/common";
import { ProjectsModule } from "../projects/projects.module";
import { ImageStorageModule } from "../images/image-storage.module";
import { GalaxyController } from "./galaxy.controller";
import { GalaxyService } from "./galaxy.service";
import { PublicGalaxyController } from "./public-galaxy.controller";

@Module({
  imports: [ProjectsModule, ImageStorageModule],
  controllers: [GalaxyController, PublicGalaxyController],
  providers: [GalaxyService],
  exports: [GalaxyService],
})
export class GalaxyModule {}
