import { Module } from "@nestjs/common";
import { CollaborationEnabledGuard } from "../members/collaboration.guard";
import { CommentsController } from "./comments.controller";
import { CommentsService } from "./comments.service";

@Module({
  controllers: [CommentsController],
  providers: [CommentsService, CollaborationEnabledGuard],
  exports: [CommentsService],
})
export class CommentsModule {}
