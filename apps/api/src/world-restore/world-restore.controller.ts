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
  Query,
  UseGuards,
} from "@nestjs/common";
import { ApiCookieAuth, ApiOperation, ApiTags } from "@nestjs/swagger";
import { Throttle } from "@nestjs/throttler";
import { JwtAuthGuard } from "../auth/guards/jwt-auth.guard";
import { THROTTLE_TIERS } from "../throttle/throttle-tiers";
import { Viewer, WorldAccess } from "../world-access/world-access.decorator";
import { WorldAccessGuard } from "../world-access/world-access.guard";
import type { WorldViewer } from "../world-access/world-viewer";
import {
  ApplyRestoreDto,
  CreateRestoreDto,
  RestoreChoicesDto,
  RestoreRecordsDto,
} from "./dto";
import { WorldRestoreEnabledGuard } from "./world-restore.guard";
import { WorldRestoreService } from "./world-restore.service";

/**
 * Restoring a world to an earlier moment. For signed-in admins only: an API
 * key or an AI app can't take back the work of everyone in a world.
 */
@ApiTags("History")
@Controller("projects/:projectSlug")
@UseGuards(WorldRestoreEnabledGuard, JwtAuthGuard, WorldAccessGuard)
@WorldAccess("admin")
@ApiCookieAuth("auth_token")
export class WorldRestoreController {
  constructor(private restores: WorldRestoreService) {}

  @Get("restore/reach")
  @ApiOperation({ summary: "How far back the world can be restored" })
  reach(@Viewer() { project }: WorldViewer) {
    return this.restores.reach(project.id);
  }

  @Post("restores")
  @Throttle(THROTTLE_TIERS.worldRestore)
  @ApiOperation({ summary: "Preview a restore to an earlier moment" })
  create(@Viewer() viewer: WorldViewer, @Body() moment: CreateRestoreDto) {
    return this.restores.create(viewer, moment);
  }

  @Get("restores/:id")
  @ApiOperation({ summary: "A restore, with its preview while it is open" })
  get(@Viewer() { project }: WorldViewer, @Param("id") id: string) {
    return this.restores.get(project.id, id);
  }

  @Get("restores/:id/records")
  @ApiOperation({ summary: "What the restore does to each record" })
  records(
    @Viewer() { project }: WorldViewer,
    @Param("id") id: string,
    @Query() filter: RestoreRecordsDto,
  ) {
    return this.restores.records(project.id, id, filter);
  }

  @Patch("restores/:id")
  @ApiOperation({ summary: "Decide which versions of texts come back" })
  choose(
    @Viewer() { project }: WorldViewer,
    @Param("id") id: string,
    @Body() choices: RestoreChoicesDto,
  ) {
    return this.restores.choose(project.id, id, choices);
  }

  @Post("restores/:id/apply")
  @HttpCode(HttpStatus.OK)
  @Throttle(THROTTLE_TIERS.worldRestore)
  @ApiOperation({ summary: "Restore the world as the preview says" })
  apply(
    @Viewer() viewer: WorldViewer,
    @Param("id") id: string,
    @Body() { seen }: ApplyRestoreDto,
  ) {
    return this.restores.apply(viewer, id, seen);
  }

  @Delete("restores/:id")
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiOperation({ summary: "Cancel a preview" })
  cancel(@Viewer() { project }: WorldViewer, @Param("id") id: string) {
    return this.restores.cancel(project.id, id);
  }
}
