import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  Post,
  UseGuards,
} from "@nestjs/common";
import { ApiCookieAuth, ApiOperation, ApiTags } from "@nestjs/swagger";
import { User } from "../auth/decorators/user.decorator";
import {
  JwtAuthGuard,
  OptionalJwtAuthGuard,
} from "../auth/guards/jwt-auth.guard";
import type { AuthUser } from "../auth/types/jwt.types";
import { CollaborationEnabledGuard } from "./collaboration.guard";
import { AcceptInviteDto } from "./dto/accept-invite.dto";
import { MembersService } from "./members.service";

/**
 * The invite page: anyone holding a link can see which world it is for, and
 * a signed-in account can accept it. The token is the secret; it names no
 * world in the path.
 */
@ApiTags("Members")
@Controller("invites/:token")
@UseGuards(CollaborationEnabledGuard)
export class InvitesController {
  constructor(private members: MembersService) {}

  @Get()
  @UseGuards(OptionalJwtAuthGuard)
  @ApiOperation({ summary: "Describe an invite link" })
  preview(@Param("token") token: string, @User() user: AuthUser | null) {
    return this.members.preview(token, user ?? null);
  }

  @Post("code")
  @UseGuards(JwtAuthGuard)
  @ApiCookieAuth("auth_token")
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiOperation({
    summary:
      "Email a code to the invited address, for an account with another address",
  })
  async sendCode(
    @Param("token") token: string,
    @User() user: AuthUser,
  ): Promise<void> {
    await this.members.sendInviteCode(token, user.id);
  }

  @Post("accept")
  @UseGuards(JwtAuthGuard)
  @ApiCookieAuth("auth_token")
  @ApiOperation({ summary: "Join the world an invite link is for" })
  accept(
    @Param("token") token: string,
    @User() user: AuthUser,
    // Undefined when the request has no body.
    @Body() dto?: AcceptInviteDto,
  ) {
    return this.members.accept(token, user.id, dto?.code);
  }
}

/** Worlds the signed-in user belongs to without owning them. */
@ApiTags("Members")
@Controller("memberships")
@UseGuards(CollaborationEnabledGuard, JwtAuthGuard)
@ApiCookieAuth("auth_token")
export class MembershipsController {
  constructor(private members: MembersService) {}

  @Get()
  @ApiOperation({ summary: "Worlds shared with the signed-in user" })
  list(@User() user: AuthUser) {
    return this.members.sharedWorlds(user.id);
  }
}
