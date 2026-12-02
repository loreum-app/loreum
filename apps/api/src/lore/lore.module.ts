import { Module } from "@nestjs/common";
import { ProjectsModule } from "../projects/projects.module";
import { LoreController } from "./lore.controller";
import { LoreService } from "./lore.service";
import { LoreCategoriesController } from "./lore-categories.controller";
import { LoreCategoriesService } from "./lore-categories.service";

@Module({
  imports: [ProjectsModule],
  controllers: [LoreController, LoreCategoriesController],
  providers: [LoreService, LoreCategoriesService],
  exports: [LoreService, LoreCategoriesService],
})
export class LoreModule {}
