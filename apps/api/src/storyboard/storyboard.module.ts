import { Module } from "@nestjs/common";
import { ProjectsModule } from "../projects/projects.module";
import { StoryboardController } from "./storyboard.controller";
import { StoryboardService } from "./storyboard.service";
import { PlotStructuresService } from "./plot-structures.service";

@Module({
  imports: [ProjectsModule],
  controllers: [StoryboardController],
  providers: [StoryboardService, PlotStructuresService],
  exports: [StoryboardService, PlotStructuresService],
})
export class StoryboardModule {}
