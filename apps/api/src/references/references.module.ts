import { Module } from "@nestjs/common";
import { ProjectsModule } from "../projects/projects.module";
import {
  PublicReferencesController,
  ReferencesController,
} from "./references.controller";
import { ReferencesService } from "./references.service";

@Module({
  imports: [ProjectsModule],
  controllers: [ReferencesController, PublicReferencesController],
  providers: [ReferencesService],
  exports: [ReferencesService],
})
export class ReferencesModule {}
