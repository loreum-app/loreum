import { Module } from "@nestjs/common";
import { ProjectsModule } from "../projects/projects.module";
import { ImageStorageModule } from "../images/image-storage.module";
import {
  PublicReferencesController,
  ReferencesController,
  UnlinkedNamesController,
} from "./references.controller";
import { ReferencesService } from "./references.service";
import { UnlinkedNamesService } from "./unlinked-names.service";

@Module({
  imports: [ProjectsModule, ImageStorageModule],
  controllers: [
    ReferencesController,
    UnlinkedNamesController,
    PublicReferencesController,
  ],
  providers: [ReferencesService, UnlinkedNamesService],
  exports: [ReferencesService, UnlinkedNamesService],
})
export class ReferencesModule {}
