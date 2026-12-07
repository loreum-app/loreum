import { Controller, Get, Param, UseGuards } from "@nestjs/common";
import { ApiTags, ApiOperation, ApiCookieAuth } from "@nestjs/swagger";
import type { GalaxyPayload } from "@loreum/types";
import { ApiKeyAuthGuard } from "../auth/guards/api-key-auth.guard";
import { User } from "../auth/decorators/user.decorator";
import { AuthUser } from "../auth/types/jwt.types";
import { ProjectsService } from "../projects/projects.service";
import { GalaxyService } from "./galaxy.service";

@ApiTags("Galaxy")
@Controller("projects/:projectSlug/galaxy")
@UseGuards(ApiKeyAuthGuard)
@ApiCookieAuth("auth_token")
export class GalaxyController {
  constructor(
    private galaxyService: GalaxyService,
    private projectsService: ProjectsService,
  ) {}

  @Get()
  @ApiOperation({
    summary:
      "Everything the relationship map shows for a world, secret status changes included",
  })
  async get(
    @Param("projectSlug") projectSlug: string,
    @User() user: AuthUser,
  ): Promise<GalaxyPayload> {
    const project = await this.projectsService.findBySlug(projectSlug, user.id);
    return this.galaxyService.build(project, "workspace");
  }
}
