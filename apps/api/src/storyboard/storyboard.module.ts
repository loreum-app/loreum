import { Module } from "@nestjs/common";
import { ProjectsModule } from "../projects/projects.module";
import { ReaderStoryController } from "./reader-story.controller";
import { ReaderStoryService } from "./reader-story.service";
import { StoryboardController } from "./storyboard.controller";
import { StoryboardService } from "./storyboard.service";
import { PlotStructuresService } from "./plot-structures.service";

@Module({
  imports: [ProjectsModule],
  controllers: [StoryboardController, ReaderStoryController],
  providers: [StoryboardService, PlotStructuresService, ReaderStoryService],
  exports: [StoryboardService, PlotStructuresService, ReaderStoryService],
})
export class StoryboardModule {}
