import { Controller, Get, UseGuards } from "@nestjs/common";
import { ApiTags, ApiOperation, ApiCookieAuth } from "@nestjs/swagger";
import { ApiKeyAuthGuard } from "../auth/guards/api-key-auth.guard";
import { PrismaService } from "../prisma/prisma.service";
import { statusLabelSuggestions } from "./entity-statuses";
import { Viewer, WorldAccess } from "../world-access/world-access.decorator";
import { WorldAccessGuard } from "../world-access/world-access.guard";
import type { WorldViewer } from "../world-access/world-viewer";

@ApiTags("Entities")
@Controller("projects/:projectSlug/status-labels")
@UseGuards(ApiKeyAuthGuard, WorldAccessGuard)
@ApiCookieAuth("auth_token")
export class StatusLabelsController {
  constructor(private prisma: PrismaService) {}

  @WorldAccess("read-all")
  @Get()
  @ApiOperation({
    summary:
      "Status labels to suggest: the world's own, then defaults it hasn't used",
  })
  async findAll(@Viewer() viewer: WorldViewer): Promise<string[]> {
    const { project } = viewer;
    return statusLabelSuggestions(this.prisma, project.id);
  }
}
