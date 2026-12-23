import { Controller, Get, UseGuards } from "@nestjs/common";
import { ApiTags, ApiOperation, ApiCookieAuth } from "@nestjs/swagger";
import type { GalaxyPayload } from "@loreum/types";
import { ApiKeyAuthGuard } from "../auth/guards/api-key-auth.guard";
import { GalaxyService } from "./galaxy.service";
import { Viewer, WorldAccess } from "../world-access/world-access.decorator";
import { WorldAccessGuard } from "../world-access/world-access.guard";
import type { WorldViewer } from "../world-access/world-viewer";

@ApiTags("Galaxy")
@Controller("projects/:projectSlug/galaxy")
@UseGuards(ApiKeyAuthGuard, WorldAccessGuard)
@ApiCookieAuth("auth_token")
export class GalaxyController {
  constructor(private galaxyService: GalaxyService) {}

  @WorldAccess("read")
  @Get()
  @ApiOperation({
    summary:
      "Everything the relationship map shows for a world, as the viewer may see it",
  })
  async get(@Viewer() viewer: WorldViewer): Promise<GalaxyPayload> {
    const { project } = viewer;
    return this.galaxyService.build(project, await viewer.visibility());
  }
}
