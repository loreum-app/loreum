import { Module } from "@nestjs/common";
import { ProjectsModule } from "../projects/projects.module";
import { ImageStorageModule } from "../images/image-storage.module";
import {
  PublicReferencesController,
  ReferencesController,
} from "./references.controller";
import { ReferencesService } from "./references.service";

@Module({
  imports: [ProjectsModule, ImageStorageModule],
  controllers: [ReferencesController, PublicReferencesController],
  providers: [ReferencesService],
  exports: [ReferencesService],
})
export class ReferencesModule {}
