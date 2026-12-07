import { Module } from "@nestjs/common";
import { ProjectsModule } from "../projects/projects.module";
import { ImageStorageModule } from "../images/image-storage.module";
import { GalaxyController } from "./galaxy.controller";
import { GalaxyService } from "./galaxy.service";

@Module({
  imports: [ProjectsModule, ImageStorageModule],
  controllers: [GalaxyController],
  providers: [GalaxyService],
})
export class GalaxyModule {}
