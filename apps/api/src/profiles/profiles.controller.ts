import { Body, Controller, Get, Param, Put, UseGuards } from "@nestjs/common";
import { ApiCookieAuth, ApiOperation, ApiTags } from "@nestjs/swagger";
import { JwtAuthGuard } from "../auth/guards/jwt-auth.guard";
import { User } from "../auth/decorators/user.decorator";
import { AuthUser } from "../auth/types/jwt.types";
import { ProfilesService } from "./profiles.service";
import { UpdateProfileDto } from "./dto/update-profile.dto";

/**
 * The signed-in user's public profile. Session auth only: a project API key
 * must not be able to change how its owner appears across the site.
 */
@ApiTags("Profiles")
@Controller("me/profile")
@UseGuards(JwtAuthGuard)
@ApiCookieAuth("auth_token")
export class MyProfileController {
  constructor(private profiles: ProfilesService) {}

  @Get()
  @ApiOperation({ summary: "Get your public profile" })
  get(@User() user: AuthUser) {
    return this.profiles.getMine(user.id);
  }

  @Put()
  @ApiOperation({ summary: "Replace your public profile" })
  update(@User() user: AuthUser, @Body() dto: UpdateProfileDto) {
    return this.profiles.updateMine(user.id, dto);
  }
}

@ApiTags("Profiles")
@Controller("creators")
export class PublicProfilesController {
  constructor(private profiles: ProfilesService) {}

  @Get(":handle")
  @ApiOperation({
    summary: "A published profile and the public worlds that credit it",
  })
  get(@Param("handle") handle: string) {
    return this.profiles.getPublic(handle);
  }
}
