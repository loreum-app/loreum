import { Module } from "@nestjs/common";
import { ProjectsModule } from "../projects/projects.module";
import { ImageStorageModule } from "../images/image-storage.module";
import { EntitiesController } from "./entities.controller";
import { EntitiesService } from "./entities.service";
import { StatusLabelsController } from "./status-labels.controller";

@Module({
  imports: [ProjectsModule, ImageStorageModule],
  controllers: [EntitiesController, StatusLabelsController],
  providers: [EntitiesService],
  exports: [EntitiesService],
})
export class EntitiesModule {}
