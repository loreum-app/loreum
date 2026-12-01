import { Module } from "@nestjs/common";
import { SearchModule } from "../search/search.module";
import { ImageStorageModule } from "../images/image-storage.module";
import { ProjectsController } from "./projects.controller";
import { PublicWikiController } from "./public-wiki.controller";
import { PublicWorldsController } from "./public-worlds.controller";
import { PublicWikiService } from "./public-wiki.service";
import { ProjectsService } from "./projects.service";

@Module({
  imports: [SearchModule, ImageStorageModule],
  controllers: [
    ProjectsController,
    PublicWikiController,
    PublicWorldsController,
  ],
  providers: [ProjectsService, PublicWikiService],
  exports: [ProjectsService],
})
export class ProjectsModule {}
