import { Controller, Get, Put, Body, UseGuards } from "@nestjs/common";
import { ApiTags, ApiOperation, ApiCookieAuth } from "@nestjs/swagger";
import { ApiKeyAuthGuard } from "../auth/guards/api-key-auth.guard";
import { User } from "../auth/decorators/user.decorator";
import { AuthUser } from "../auth/types/jwt.types";
import { StyleGuideService } from "./style-guide.service";
import { auditContextFromUser } from "../audit/audit.types";
import { UpdateStyleGuideDto } from "./dto/update-style-guide.dto";
import { Viewer, WorldAccess } from "../world-access/world-access.decorator";
import { WorldAccessGuard } from "../world-access/world-access.guard";
import type { WorldViewer } from "../world-access/world-viewer";

@ApiTags("Style Guide")
@Controller("projects/:projectSlug/style-guide")
@UseGuards(ApiKeyAuthGuard, WorldAccessGuard)
@ApiCookieAuth("auth_token")
export class StyleGuideController {
  constructor(private styleGuideService: StyleGuideService) {}

  @WorldAccess("read-all")
  @Get()
  @ApiOperation({ summary: "Get the project style guide" })
  async findOne(@Viewer() viewer: WorldViewer) {
    const { project } = viewer;
    const guide = await this.styleGuideService.findByProject(project.id);
    return guide ?? {};
  }

  @WorldAccess("author")
  @Put()
  @ApiOperation({ summary: "Create or update the project style guide" })
  async upsert(
    @User() user: AuthUser,
    @Viewer() viewer: WorldViewer,
    @Body() dto: UpdateStyleGuideDto,
  ) {
    const { project } = viewer;
    return this.styleGuideService.upsert(
      project.id,
      dto,
      auditContextFromUser(user),
    );
  }
}
