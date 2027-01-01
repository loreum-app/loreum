import { Controller, Get, Param, UseInterceptors } from "@nestjs/common";
import { ApiTags, ApiOperation } from "@nestjs/swagger";
import type { FamilyTreePayload } from "@loreum/types";
import { PrismaService } from "../prisma/prisma.service";
import { ProjectsService } from "../projects/projects.service";
import { PublicVisibilityInterceptor } from "../projects/public-visibility.interceptor";
import { PUBLIC_READER, Visibility } from "../world-access/visibility";
import { WorldAccess } from "../world-access/world-access.decorator";
import { FamilyTreeService } from "./family-tree.service";

/** The wiki's family tree. Like the relationship map, only the global throttle applies. */
@ApiTags("Public Wiki")
@Controller("worlds/:slug/family-tree")
@WorldAccess("public")
@UseInterceptors(PublicVisibilityInterceptor)
export class PublicFamilyTreeController {
  constructor(
    private familyTree: FamilyTreeService,
    private projects: ProjectsService,
    private prisma: PrismaService,
  ) {}

  @Get()
  @ApiOperation({
    summary:
      "A public world's family relationships and the characters they connect",
  })
  async get(@Param("slug") slug: string): Promise<FamilyTreePayload> {
    const project = await this.projects.findPublicBySlug(slug);
    return this.familyTree.build(
      project,
      await Visibility.load(this.prisma, project.id, PUBLIC_READER),
    );
  }
}
