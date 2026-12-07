import { Controller, Get, Param, Query } from "@nestjs/common";
import { ApiTags, ApiOperation } from "@nestjs/swagger";
import { ProjectsService } from "./projects.service";
import { PrismaService } from "../prisma/prisma.service";
import { PublicWikiService } from "./public-wiki.service";
import { EntityImageUrls } from "../images/entity-image-urls";
import { withDisplayNames } from "../entities/entity-names";
import { withTwoWayFlag } from "../relationships/relationship-view";
import { sortChronologically, timelineMode } from "../timeline/era-calendar";

const entityRef = {
  id: true,
  name: true,
  slug: true,
  type: true,
  summary: true,
  imageUrl: true,
} as const;

@ApiTags("Public Wiki")
@Controller("worlds/:slug")
export class PublicWikiController {
  constructor(
    private projectsService: ProjectsService,
    private prisma: PrismaService,
    private wiki: PublicWikiService,
    private imageUrls: EntityImageUrls,
  ) {}

  @Get()
  @ApiOperation({
    summary:
      "Public world overview: identity, entity types with counts, and section counts",
  })
  getProject(@Param("slug") slug: string) {
    return this.wiki.overview(slug);
  }

  @Get("search-index")
  @ApiOperation({
    summary:
      "Compact index of a public world's entities, lore, events, plotlines, and works",
  })
  searchIndex(@Param("slug") slug: string) {
    return this.wiki.searchIndex(slug);
  }

  @Get("entities")
  @ApiOperation({ summary: "List public entities" })
  listEntities(
    @Param("slug") slug: string,
    @Query("type") type?: string,
    @Query("itemType") itemType?: string,
  ) {
    return this.wiki.listEntities(slug, { type, itemType });
  }

  @Get("entities/:entitySlug")
  @ApiOperation({
    summary: "Get a public entity article with its linked context",
  })
  getEntity(
    @Param("slug") slug: string,
    @Param("entitySlug") entitySlug: string,
  ) {
    return this.wiki.entityArticle(slug, entitySlug);
  }

  @Get("relationships")
  @ApiOperation({ summary: "List public relationships" })
  async listRelationships(@Param("slug") slug: string) {
    const project = await this.projectsService.findPublicBySlug(slug);
    const relationships = await this.prisma.relationship.findMany({
      where: { projectId: project.id },
      orderBy: { label: "asc" },
      select: {
        id: true,
        label: true,
        description: true,
        targetLabel: true,
        sourceEntity: { select: entityRef },
        targetEntity: { select: entityRef },
      },
    });
    return this.imageUrls.resolve(relationships.map(withTwoWayFlag));
  }

  @Get("timeline")
  @ApiOperation({ summary: "List public timeline events in timeline order" })
  async listTimeline(@Param("slug") slug: string) {
    const project = await this.projectsService.findPublicBySlug(slug);
    const rows = await this.prisma.timelineEvent.findMany({
      where: { projectId: project.id },
      // Events tied in timeline order keep this order.
      orderBy: [{ sortOrder: "asc" }, { createdAt: "asc" }, { id: "asc" }],
      select: {
        id: true,
        name: true,
        description: true,
        date: true,
        dateValue: true,
        endDate: true,
        endDateValue: true,
        periodStart: true,
        periodEnd: true,
        significance: true,
        sortOrder: true,
        era: {
          select: { id: true, name: true, slug: true, color: true },
        },
        entities: { select: { entity: { select: entityRef } } },
        statusChanges: {
          where: { secret: false },
          orderBy: [{ entity: { name: "asc" } }, { position: "asc" }],
          select: {
            id: true,
            status: true,
            entity: {
              select: { id: true, name: true, slug: true, type: true },
            },
          },
        },
      },
    });
    const events = sortChronologically(
      rows,
      timelineMode(project.timelineMode),
    );
    // Secret names are left out, so one never becomes a display name here.
    return this.imageUrls.resolve(
      await withDisplayNames(this.prisma, project.id, events, {
        includeSecret: false,
      }),
    );
  }

  @Get("eras")
  @ApiOperation({ summary: "List public eras" })
  async listEras(@Param("slug") slug: string) {
    const project = await this.projectsService.findPublicBySlug(slug);
    return this.prisma.era.findMany({
      where: { projectId: project.id },
      orderBy: { sortOrder: "asc" },
      select: {
        id: true,
        name: true,
        slug: true,
        description: true,
        color: true,
        startDate: true,
        endDate: true,
        sortOrder: true,
      },
    });
  }

  @Get("lore")
  @ApiOperation({ summary: "List public lore articles" })
  listLore(@Param("slug") slug: string) {
    return this.wiki.listLore(slug);
  }

  // A path of its own: under lore/ it would collide with article slugs.
  @Get("lore-categories")
  @ApiOperation({ summary: "List a public world's lore categories in order" })
  listLoreCategories(@Param("slug") slug: string) {
    return this.wiki.listLoreCategories(slug);
  }

  @Get("lore/:loreSlug")
  @ApiOperation({ summary: "Get a public lore article" })
  getLoreArticle(
    @Param("slug") slug: string,
    @Param("loreSlug") loreSlug: string,
  ) {
    return this.wiki.loreArticle(slug, loreSlug);
  }

  @Get("storyboard")
  @ApiOperation({
    summary:
      "Public storyboard: plotlines with plot points, works with chapters and scene titles",
  })
  getStoryboard(@Param("slug") slug: string) {
    return this.wiki.storyboard(slug);
  }

  @Get("plotlines/:plotlineSlug")
  @ApiOperation({
    summary:
      "Public plotline: plot points in order with their entities, location, scene, and timeline event",
  })
  getPlotline(
    @Param("slug") slug: string,
    @Param("plotlineSlug") plotlineSlug: string,
  ) {
    return this.wiki.plotlineArticle(slug, plotlineSlug);
  }

  @Get("works/:workSlug")
  @ApiOperation({
    summary:
      "Public work: chapters and scenes in order, without private notes. Scene prose is included only when the work publishes its manuscript.",
  })
  getWork(@Param("slug") slug: string, @Param("workSlug") workSlug: string) {
    return this.wiki.workArticle(slug, workSlug);
  }
}
