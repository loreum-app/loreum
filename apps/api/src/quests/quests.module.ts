import { Module } from "@nestjs/common";
import { ImageStorageModule } from "../images/image-storage.module";
import { ProjectsModule } from "../projects/projects.module";
import { ConversationsController } from "./conversations.controller";
import { ConversationsService } from "./conversations.service";
import { QuestsController } from "./quests.controller";
import { QuestsService } from "./quests.service";

@Module({
  imports: [ImageStorageModule, ProjectsModule],
  controllers: [QuestsController, ConversationsController],
  providers: [QuestsService, ConversationsService],
  exports: [QuestsService, ConversationsService],
})
export class QuestsModule {}
