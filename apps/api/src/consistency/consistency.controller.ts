import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  Post,
  Res,
  UseGuards,
} from "@nestjs/common";
import { ApiCookieAuth, ApiOperation, ApiTags } from "@nestjs/swagger";
import { Throttle } from "@nestjs/throttler";
import type { Response } from "express";
import type { WorldCheckResult } from "@loreum/types";
import { User } from "../auth/decorators/user.decorator";
import { ApiKeyAuthGuard } from "../auth/guards/api-key-auth.guard";
import type { AuthUser } from "../auth/types/jwt.types";
import { untilClientLeaves } from "../common/utils/until-client-leaves";
import { THROTTLE_TIERS } from "../throttle/throttle-tiers";
import { Viewer, WorldAccess } from "../world-access/world-access.decorator";
import { WorldAccessGuard } from "../world-access/world-access.guard";
import type { WorldViewer } from "../world-access/world-viewer";
import { DismissalsService } from "./dismissals.service";
import { DismissProblemDto } from "./dto";
import { WorldCheckService } from "./world-check.service";

/** Problems can tell a world's secrets, so only authors reach these routes. */
@ApiTags("Consistency")
@Controller("projects/:projectSlug/consistency")
@UseGuards(ApiKeyAuthGuard, WorldAccessGuard)
@ApiCookieAuth("auth_token")
export class ConsistencyController {
  constructor(
    private readonly worldCheck: WorldCheckService,
    private readonly dismissals: DismissalsService,
  ) {}

  @WorldAccess("read-all")
  @Throttle(THROTTLE_TIERS.worldCheck)
  @Get()
  @ApiOperation({
    summary: "Look for mistakes in the world's dates, names, and links",
  })
  check(
    @User() user: AuthUser,
    @Viewer() { project }: WorldViewer,
    @Res({ passthrough: true }) res: Response,
  ): Promise<WorldCheckResult> {
    return this.worldCheck.check(project.id, {
      userId: user.id,
      signal: untilClientLeaves(res),
    });
  }

  @WorldAccess("author")
  @Post("dismissals")
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiOperation({ summary: "Leave a problem as it is" })
  dismiss(
    @Viewer() { project }: WorldViewer,
    @Body() { key }: DismissProblemDto,
  ): Promise<void> {
    return this.dismissals.dismiss(project.id, key);
  }

  @WorldAccess("author")
  @Delete("dismissals/:key")
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiOperation({ summary: "Show a dismissed problem again" })
  restore(
    @Viewer() { project }: WorldViewer,
    @Param("key") key: string,
  ): Promise<void> {
    return this.dismissals.restore(project.id, key);
  }
}
