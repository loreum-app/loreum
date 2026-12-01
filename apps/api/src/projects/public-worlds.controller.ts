import { Controller, Get, Query } from "@nestjs/common";
import { ApiTags, ApiOperation } from "@nestjs/swagger";
import type { PublicWorldListItem } from "@loreum/types";
import { PrismaService } from "../prisma/prisma.service";
import { worldCredit, worldCreditSelect } from "../profiles/profile-rules";
import { EntityImageUrls } from "../images/entity-image-urls";

@ApiTags("Public Wiki")
@Controller("worlds")
export class PublicWorldsController {
  constructor(
    private prisma: PrismaService,
    private imageUrls: EntityImageUrls,
  ) {}

  @Get()
  @ApiOperation({ summary: "List public worlds" })
  async listPublicWorlds(
    @Query("q") q?: string,
  ): Promise<PublicWorldListItem[]> {
    // The directory lists PUBLIC worlds only. UNLISTED worlds are reachable by
    // direct link (GET /worlds/:slug) but must never be discoverable here.
    const where: Record<string, unknown> = { visibility: "PUBLIC" };

    if (q) {
      where.OR = [
        { name: { contains: q, mode: "insensitive" } },
        { description: { contains: q, mode: "insensitive" } },
      ];
    }

    const worlds = await this.prisma.project.findMany({
      where,
      orderBy: { updatedAt: "desc" },
      select: {
        id: true,
        name: true,
        slug: true,
        description: true,
        ...worldCreditSelect,
      },
    });
    return worlds.map(({ id, name, slug, description, ...credit }) => ({
      id,
      name,
      slug,
      description,
      credit: worldCredit(credit, (imageId) => this.imageUrls.urlFor(imageId)),
    }));
  }
}
