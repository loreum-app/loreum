import { Controller, Get, Param, UseGuards } from "@nestjs/common";
import { ApiTags, ApiOperation, ApiCookieAuth } from "@nestjs/swagger";
import { ApiKeyAuthGuard } from "../auth/guards/api-key-auth.guard";
import { User } from "../auth/decorators/user.decorator";
import { AuthUser } from "../auth/types/jwt.types";
import { ProjectsService } from "../projects/projects.service";
import { PrismaService } from "../prisma/prisma.service";
import { statusLabelSuggestions } from "./entity-statuses";

@ApiTags("Entities")
@Controller("projects/:projectSlug/status-labels")
@UseGuards(ApiKeyAuthGuard)
@ApiCookieAuth("auth_token")
export class StatusLabelsController {
  constructor(
    private prisma: PrismaService,
    private projectsService: ProjectsService,
  ) {}

  @Get()
  @ApiOperation({
    summary:
      "Status labels to suggest: the world's own, then defaults it hasn't used",
  })
  async findAll(
    @Param("projectSlug") projectSlug: string,
    @User() user: AuthUser,
  ): Promise<string[]> {
    const project = await this.projectsService.findBySlug(projectSlug, user.id);
    return statusLabelSuggestions(this.prisma, project.id);
  }
}
