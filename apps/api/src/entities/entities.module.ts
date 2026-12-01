import { Module } from "@nestjs/common";
import { ProjectsModule } from "../projects/projects.module";
import { ImageStorageModule } from "../images/image-storage.module";
import { EntitiesController } from "./entities.controller";
import { EntitiesService } from "./entities.service";

@Module({
  imports: [ProjectsModule, ImageStorageModule],
  controllers: [EntitiesController],
  providers: [EntitiesService],
  exports: [EntitiesService],
})
export class EntitiesModule {}
