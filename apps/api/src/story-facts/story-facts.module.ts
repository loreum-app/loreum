import { Module } from "@nestjs/common";
import { ProjectsModule } from "../projects/projects.module";
import { StoryCheckService } from "./story-check.service";
import { StoryFactsController } from "./story-facts.controller";
import { StoryFactsService } from "./story-facts.service";

@Module({
  imports: [ProjectsModule],
  controllers: [StoryFactsController],
  providers: [StoryFactsService, StoryCheckService],
  exports: [StoryFactsService, StoryCheckService],
})
export class StoryFactsModule {}
