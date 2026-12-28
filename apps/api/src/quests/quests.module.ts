import { Module } from "@nestjs/common";
import { EntityTypesModule } from "../entity-types/entity-types.module";
import { ImageStorageModule } from "../images/image-storage.module";
import { ProjectsModule } from "../projects/projects.module";
import { StoryFactsModule } from "../story-facts/story-facts.module";
import { ConversationsController } from "./conversations.controller";
import { ConversationsService } from "./conversations.service";
import { QuestImportService } from "./quest-import.service";
import { QuestsController } from "./quests.controller";
import { QuestsService } from "./quests.service";

@Module({
  imports: [
    EntityTypesModule,
    ImageStorageModule,
    ProjectsModule,
    StoryFactsModule,
  ],
  controllers: [QuestsController, ConversationsController],
  providers: [QuestsService, ConversationsService, QuestImportService],
  exports: [QuestsService, ConversationsService],
})
export class QuestsModule {}
