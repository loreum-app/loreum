import { Controller, Get, Param, UseInterceptors } from "@nestjs/common";
import { ApiOperation, ApiTags } from "@nestjs/swagger";
import type { MapSummary, MapView } from "@loreum/types";
import { PublicVisibilityInterceptor } from "../projects/public-visibility.interceptor";
import { ProjectsService } from "../projects/projects.service";
import { MapViewService } from "./map-view.service";
import { WorldAccess } from "../world-access/world-access.decorator";
import { PrismaService } from "../prisma/prisma.service";
import { Visibility } from "../world-access/visibility";

/**
 * The wiki's maps. Registered here rather than with PublicWikiController
 * because MapsModule imports ProjectsModule, as GalaxyModule does.
 */
@ApiTags("Public Wiki")
@Controller("worlds/:slug/maps")
@WorldAccess("public")
@UseInterceptors(PublicVisibilityInterceptor)
export class PublicMapsController {
  constructor(
    private mapViews: MapViewService,
    private projectsService: ProjectsService,
    private prisma: PrismaService,
  ) {}

  // Only the global throttle applies, as for the relationship map: the wiki
  // server fetches these routes for every reader from one IP.
  @Get()
  @ApiOperation({ summary: "The maps of a public world" })
  async list(@Param("slug") slug: string): Promise<MapSummary[]> {
    const project = await this.projectsService.findPublicBySlug(slug);
    return this.mapViews.publicMaps(project);
  }

  @Get(":mapSlug")
  @ApiOperation({
    summary:
      "Everything a public map shows, within the story cutoff and without secret status changes",
  })
  async view(
    @Param("slug") slug: string,
    @Param("mapSlug") mapSlug: string,
  ): Promise<MapView> {
    const project = await this.projectsService.findPublicBySlug(slug);
    return this.mapViews.build(
      project,
      mapSlug,
      await Visibility.load(this.prisma, project.id, { audience: "public" }),
    );
  }
}
