import { Controller, Get, Param, UseInterceptors } from "@nestjs/common";
import { PublicVisibilityInterceptor } from "../projects/public-visibility.interceptor";
import { ApiTags, ApiOperation } from "@nestjs/swagger";
import type { GalaxyPayload } from "@loreum/types";
import { ProjectsService } from "../projects/projects.service";
import { GalaxyService } from "./galaxy.service";
import { WorldAccess } from "../world-access/world-access.decorator";
import { PrismaService } from "../prisma/prisma.service";
import { Visibility } from "../world-access/visibility";

/**
 * The wiki's relationship map. It is registered in GalaxyModule because
 * GalaxyModule imports ProjectsModule, where PublicWikiController is
 * registered, so the route can't join that controller without a module cycle.
 */
@ApiTags("Public Wiki")
@Controller("worlds/:slug/galaxy")
@WorldAccess("public")
@UseInterceptors(PublicVisibilityInterceptor)
export class PublicGalaxyController {
  constructor(
    private galaxyService: GalaxyService,
    private projectsService: ProjectsService,
    private prisma: PrismaService,
  ) {}

  @Get()
  // Only the global throttle applies: the wiki server fetches this route for every reader from one IP, so a tighter per-IP limit would throttle readers across all worlds. The wiki's page cache renders each world about once a minute.
  @ApiOperation({
    summary:
      "Everything the relationship map shows for a public world, without secret records, names, or status changes",
  })
  async get(@Param("slug") slug: string): Promise<GalaxyPayload> {
    const project = await this.projectsService.findPublicBySlug(slug);
    return this.galaxyService.build(
      project,
      await Visibility.load(this.prisma, project.id, { audience: "public" }),
    );
  }
}
