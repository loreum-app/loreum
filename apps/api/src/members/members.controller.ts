import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  Patch,
  Post,
  Put,
  UseGuards,
} from "@nestjs/common";
import { ApiCookieAuth, ApiOperation, ApiTags } from "@nestjs/swagger";
import { JwtAuthGuard } from "../auth/guards/jwt-auth.guard";
import { Viewer, WorldAccess } from "../world-access/world-access.decorator";
import { WorldAccessGuard } from "../world-access/world-access.guard";
import type { WorldViewer } from "../world-access/world-viewer";
import { CollaborationEnabledGuard } from "./collaboration.guard";
import { CreateInviteDto } from "./dto/create-invite.dto";
import {
  KeepMemberDto,
  SetMemberCharactersDto,
  UpdateMemberAbilitiesDto,
  UpdateMemberDto,
} from "./dto/update-member.dto";
import { MembersService } from "./members.service";

/**
 * A world's members and invite links. Signed-in sessions only: API keys and
 * AI connections can't manage who belongs to a world.
 */
@ApiTags("Members")
@Controller("projects/:projectSlug/members")
@UseGuards(CollaborationEnabledGuard, JwtAuthGuard, WorldAccessGuard)
@ApiCookieAuth("auth_token")
export class MembersController {
  constructor(private members: MembersService) {}

  @WorldAccess("read")
  @Get()
  @ApiOperation({ summary: "List the world's members and invite links" })
  list(@Viewer() viewer: WorldViewer) {
    return this.members.list(viewer);
  }

  @WorldAccess("member")
  @Get("me")
  @ApiOperation({ summary: "The caller's own role and characters" })
  me(@Viewer() viewer: WorldViewer) {
    return this.members.me(viewer);
  }

  @WorldAccess("admin")
  @Post("invites")
  @ApiOperation({ summary: "Make an invite link, shown once" })
  createInvite(@Viewer() viewer: WorldViewer, @Body() dto: CreateInviteDto) {
    return this.members.createInvite(viewer, dto);
  }

  @WorldAccess("admin")
  @Delete("invites/:inviteId")
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiOperation({ summary: "Revoke an invite link" })
  revokeInvite(
    @Viewer() viewer: WorldViewer,
    @Param("inviteId") inviteId: string,
  ) {
    return this.members.revokeInvite(viewer, inviteId);
  }

  @WorldAccess("owner")
  @Patch(":memberId")
  @ApiOperation({ summary: "Change a member's role or admin rights" })
  update(
    @Viewer() viewer: WorldViewer,
    @Param("memberId") memberId: string,
    @Body() dto: UpdateMemberDto,
  ) {
    return this.members.update(viewer, memberId, dto);
  }

  @WorldAccess("owner")
  @Put(":memberId/kept")
  @ApiOperation({
    summary:
      "Choose whether a member stays active while the plan doesn't cover everyone",
  })
  keep(
    @Viewer() viewer: WorldViewer,
    @Param("memberId") memberId: string,
    @Body() dto: KeepMemberDto,
  ) {
    return this.members.keep(viewer, memberId, dto.kept);
  }

  @WorldAccess("admin")
  @Patch(":memberId/abilities")
  @ApiOperation({
    summary: "Turn a player's commenting and party notes on or off",
  })
  updateAbilities(
    @Viewer() viewer: WorldViewer,
    @Param("memberId") memberId: string,
    @Body() dto: UpdateMemberAbilitiesDto,
  ) {
    return this.members.updateAbilities(viewer, memberId, dto);
  }

  @WorldAccess("admin")
  @Put(":memberId/characters")
  @ApiOperation({ summary: "Set the characters a player plays" })
  setCharacters(
    @Viewer() viewer: WorldViewer,
    @Param("memberId") memberId: string,
    @Body() dto: SetMemberCharactersDto,
  ) {
    return this.members.setCharacters(viewer, memberId, dto.entityIds);
  }

  @WorldAccess("admin")
  @Delete(":memberId")
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiOperation({ summary: "Remove a member from the world" })
  remove(@Viewer() viewer: WorldViewer, @Param("memberId") memberId: string) {
    return this.members.remove(viewer, memberId);
  }
}
