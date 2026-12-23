import { Module } from "@nestjs/common";
import { LoreModule } from "../lore/lore.module";
import { CollaborationEnabledGuard } from "../members/collaboration.guard";
import { TimelineModule } from "../timeline/timeline.module";
import { NotesController } from "./notes.controller";
import { NotesService } from "./notes.service";

@Module({
  imports: [TimelineModule, LoreModule],
  controllers: [NotesController],
  providers: [NotesService, CollaborationEnabledGuard],
  exports: [NotesService],
})
export class NotesModule {}
