import { Module } from "@nestjs/common";
import { EntitiesModule } from "../entities/entities.module";
import { FamilyTreeModule } from "../family-tree/family-tree.module";
import { GalaxyModule } from "../galaxy/galaxy.module";
import { LoreModule } from "../lore/lore.module";
import { RelationshipsModule } from "../relationships/relationships.module";
import { StoryboardModule } from "../storyboard/storyboard.module";
import { TimelineModule } from "../timeline/timeline.module";
import { CoEditingEnabledGuard } from "./co-editing.guard";
import { CollabAccess } from "./collab-access";
import { CollabController } from "./collab.controller";
import { CollabGateway } from "./collab-gateway";
import { CollabLimits } from "./collab-limits";
import { CollabRooms } from "./collab-rooms";
import { CollabTickets } from "./collab-tickets.service";
import { TextDocuments } from "./documents/text-documents";
import { TextDocumentsModule } from "./documents/text-documents.module";
import { PageUpdates } from "./page-updates";
import { PageViews } from "./page-views";
import { RoomDocuments } from "./room-documents";

/**
 * Writing together: tickets, the socket, and its rooms. AccessChanges and
 * CollabBus are in the global AccessChangesModule, because sign-in and
 * billing, which this module depends on, use them.
 */
@Module({
  imports: [
    EntitiesModule,
    FamilyTreeModule,
    GalaxyModule,
    LoreModule,
    RelationshipsModule,
    StoryboardModule,
    TextDocumentsModule,
    TimelineModule,
  ],
  controllers: [CollabController],
  providers: [
    CoEditingEnabledGuard,
    CollabAccess,
    CollabGateway,
    CollabLimits,
    CollabRooms,
    CollabTickets,
    PageUpdates,
    PageViews,
    { provide: RoomDocuments, useExisting: TextDocuments },
  ],
  exports: [CollabGateway],
})
export class CollabModule {}
