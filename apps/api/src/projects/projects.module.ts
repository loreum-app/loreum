import { Module } from "@nestjs/common";
import { SearchModule } from "../search/search.module";
import { ImageStorageModule } from "../images/image-storage.module";
import { ProjectsController } from "./projects.controller";
import { PublicWikiController } from "./public-wiki.controller";
import { PublicWorldsController } from "./public-worlds.controller";
import { PublicWikiService } from "./public-wiki.service";
import { PublicWorldsService } from "./public-worlds.service";
import { ProjectsService } from "./projects.service";
import { ProjectExportService } from "./project-export.service";

@Module({
  imports: [SearchModule, ImageStorageModule],
  controllers: [
    ProjectsController,
    PublicWikiController,
    PublicWorldsController,
  ],
  providers: [
    ProjectsService,
    ProjectExportService,
    PublicWikiService,
    PublicWorldsService,
  ],
  exports: [ProjectsService, PublicWikiService],
})
export class ProjectsModule {}
