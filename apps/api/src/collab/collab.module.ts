import { Module } from "@nestjs/common";
import { CoEditingEnabledGuard } from "./co-editing.guard";
import { CollabAccess } from "./collab-access";
import { CollabController } from "./collab.controller";
import { CollabGateway } from "./collab-gateway";
import { CollabLimits } from "./collab-limits";
import { CollabRooms } from "./collab-rooms";
import { CollabTickets } from "./collab-tickets.service";
import { TextDocuments } from "./documents/text-documents";
import { TextDocumentsModule } from "./documents/text-documents.module";
import { RoomDocuments } from "./room-documents";

/**
 * Writing together: tickets, the socket, and its rooms. AccessChanges and
 * CollabBus are in the global AccessChangesModule, because sign-in and
 * billing, which this module depends on, use them.
 */
@Module({
  imports: [TextDocumentsModule],
  controllers: [CollabController],
  providers: [
    CoEditingEnabledGuard,
    CollabAccess,
    CollabGateway,
    CollabLimits,
    CollabRooms,
    CollabTickets,
    { provide: RoomDocuments, useExisting: TextDocuments },
  ],
  exports: [CollabGateway],
})
export class CollabModule {}
