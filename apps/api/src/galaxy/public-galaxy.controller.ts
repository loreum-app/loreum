import { Controller, Get, Param } from "@nestjs/common";
import { ApiTags, ApiOperation } from "@nestjs/swagger";
import { Throttle } from "@nestjs/throttler";
import type { GalaxyPayload } from "@loreum/types";
import { ProjectsService } from "../projects/projects.service";
import { GalaxyService } from "./galaxy.service";

/**
 * The wiki's relationship map. It is registered in GalaxyModule because
 * GalaxyModule imports ProjectsModule, where PublicWikiController is
 * registered, so the route can't join that controller without a module cycle.
 */
@ApiTags("Public Wiki")
@Controller("worlds/:slug/galaxy")
export class PublicGalaxyController {
  constructor(
    private galaxyService: GalaxyService,
    private projectsService: ProjectsService,
  ) {}

  @Get()
  // The costliest public read: four queries over a whole world. Half the API
  // default is plenty for one reader, since the wiki page fetches it once per
  // render. The wiki server renders for every reader from one address, so this
  // bucket also caps map pages rendered per minute across all worlds; page
  // caching keeps that to one render per world per minute.
  @Throttle({
    short: { limit: 5, ttl: 1000 },
    medium: { limit: 20, ttl: 10_000 },
    long: { limit: 60, ttl: 60_000 },
  })
  @ApiOperation({
    summary:
      "Everything the relationship map shows for a public world, without secret names or secret status changes",
  })
  async get(@Param("slug") slug: string): Promise<GalaxyPayload> {
    const project = await this.projectsService.findPublicBySlug(slug);
    return this.galaxyService.build(project, "public");
  }
}
