import { Module } from "@nestjs/common";
import { CollaborationEnabledGuard } from "./collaboration.guard";
import { InvitesController, MembershipsController } from "./invites.controller";
import { InviteCodes } from "./invite-codes";
import { MembersController } from "./members.controller";
import { MembersService } from "./members.service";

@Module({
  controllers: [MembersController, InvitesController, MembershipsController],
  providers: [MembersService, InviteCodes, CollaborationEnabledGuard],
})
export class MembersModule {}
