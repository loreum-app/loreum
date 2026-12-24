import {
  Controller,
  ForbiddenException,
  Get,
  Query,
  UseGuards,
} from "@nestjs/common";
import { ApiCookieAuth, ApiOperation, ApiTags } from "@nestjs/swagger";
import { Throttle } from "@nestjs/throttler";
import type { WorldBible } from "@loreum/types";
import { ApiKeyAuthGuard } from "../auth/guards/api-key-auth.guard";
import { THROTTLE_TIERS } from "../throttle/throttle-tiers";
import { Viewer, WorldAccess } from "../world-access/world-access.decorator";
import { WorldAccessGuard } from "../world-access/world-access.guard";
import type { WorldViewer } from "../world-access/world-viewer";
import { WorldBibleQueryDto } from "./dto/world-bible.dto";
import { WorldBibleService } from "./world-bible.service";

@ApiTags("World bible")
@Controller("projects/:projectSlug/world-bible")
@UseGuards(ApiKeyAuthGuard, WorldAccessGuard)
@ApiCookieAuth("auth_token")
export class WorldBibleController {
  constructor(private worldBible: WorldBibleService) {}

  @WorldAccess("read")
  @Get()
  @Throttle(THROTTLE_TIERS.worldBible)
  @ApiOperation({
    summary:
      "The world as a document to print, in parts, as its players, the public, or its authors may read it",
  })
  async read(
    @Viewer() viewer: WorldViewer,
    @Query() query: WorldBibleQueryDto,
  ): Promise<WorldBible> {
    // An author who views the world as a player is one here as well.
    if (viewer.role === "PLAYER") {
      if (query.audience) {
        throw new ForbiddenException(
          "Only authors can choose who a world bible is for",
        );
      }
      return this.worldBible.build(viewer.project, {
        ...query,
        audience: null,
        reader: await viewer.visibility(),
      });
    }
    const audience = query.audience ?? "players";
    return this.worldBible.build(viewer.project, {
      ...query,
      audience,
      reader: await this.worldBible.readerFor(viewer.project.id, audience),
    });
  }
}
