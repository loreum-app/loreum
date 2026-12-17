import { Controller, Get, Param, UseInterceptors } from "@nestjs/common";
import { StoryCutoffInterceptor } from "../projects/story-cutoff.interceptor";
import { ApiTags, ApiOperation } from "@nestjs/swagger";
import type { GalaxyPayload } from "@loreum/types";
import { ProjectsService } from "../projects/projects.service";
import { GalaxyService } from "./galaxy.service";
import { WorldAccess } from "../world-access/world-access.decorator";

/**
 * The wiki's relationship map. It is registered in GalaxyModule because
 * GalaxyModule imports ProjectsModule, where PublicWikiController is
 * registered, so the route can't join that controller without a module cycle.
 */
@ApiTags("Public Wiki")
@Controller("worlds/:slug/galaxy")
@WorldAccess("public")
@UseInterceptors(StoryCutoffInterceptor)
export class PublicGalaxyController {
  constructor(
    private galaxyService: GalaxyService,
    private projectsService: ProjectsService,
  ) {}

  @Get()
  // Only the global throttle applies: the wiki server fetches this route for every reader from one IP, so a tighter per-IP limit would throttle readers across all worlds. The wiki's page cache renders each world about once a minute.
  @ApiOperation({
    summary:
      "Everything the relationship map shows for a public world, without secret names or secret status changes",
  })
  async get(@Param("slug") slug: string): Promise<GalaxyPayload> {
    const project = await this.projectsService.findPublicBySlug(slug);
    return this.galaxyService.build(project, "public");
  }
}
