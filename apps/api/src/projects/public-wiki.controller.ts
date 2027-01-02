import { Controller, Get, Param, Query, UseInterceptors } from "@nestjs/common";
import { PublicVisibilityInterceptor } from "./public-visibility.interceptor";
import { hides, openEraEnd, openEventEnd } from "./story-cutoff";
import { ApiTags, ApiOperation } from "@nestjs/swagger";
import { ProjectsService } from "./projects.service";
import { loadHiddenForReader, PUBLIC_READER } from "../world-access/visibility";
import { PrismaService } from "../prisma/prisma.service";
import { PublicWikiService } from "./public-wiki.service";
import { withShortSummaries } from "./linked-summaries";
import { EntityImageUrls } from "../images/entity-image-urls";
import type { EntityType } from "../../generated/prisma/client";
import { withNamesAndAges } from "../entities/entity-moments";
import { EntityTypeFilterPipe } from "../entities/entity-type-filter.pipe";
import {
  eventDatesSelect,
  sortChronologically,
  statusCalendarOf,
  withShownBounds,
} from "../timeline/era-calendar";
import { offsetOf } from "../common/utils/offset";
import { WorldAccess } from "../world-access/world-access.decorator";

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
@WorldAccess("public")
@UseInterceptors(PublicVisibilityInterceptor)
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
    @Query("type", EntityTypeFilterPipe) type?: EntityType,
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

  @Get("entities/:entitySlug/species-characters")
  @ApiOperation({
    summary: "List the public characters whose species is this entity",
  })
  speciesCharacters(
    @Param("slug") slug: string,
    @Param("entitySlug") entitySlug: string,
    @Query("offset") offset?: string,
  ) {
    return this.wiki.speciesCharacters(slug, entitySlug, offsetOf(offset));
  }

  @Get("relationships")
  @ApiOperation({ summary: "List public relationships" })
  listRelationships(@Param("slug") slug: string) {
    return this.wiki.listRelationships(slug);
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
        ...eventDatesSelect,
        periodStart: true,
        periodEnd: true,
        significance: true,
        sortOrder: true,
        era: {
          select: { id: true, name: true, slug: true, color: true },
        },
        entities: { select: { entity: { select: entityRef } } },
        loreArticles: {
          orderBy: { title: "asc" as const },
          select: { id: true, title: true, slug: true },
        },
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
    const cutoff = await loadHiddenForReader(
      this.prisma,
      project.id,
      PUBLIC_READER,
    );
    const events = sortChronologically(
      rows
        .filter((event) => !hides(cutoff, "events", event.id))
        .map((event) => ({
          ...openEventEnd(event, cutoff),
          loreArticles: event.loreArticles.filter(
            (a) => !hides(cutoff, "lore", a.id),
          ),
        })),
      statusCalendarOf(project),
    );
    // Secret names are left out, so one never becomes a display name here,
    // and so are names and statuses after the cutoff.
    return withShortSummaries(
      await this.imageUrls.resolve(
        await withNamesAndAges(this.prisma, project.id, events, {
          includeSecret: false,
          cutoff,
        }),
      ),
    );
  }

  @Get("eras")
  @ApiOperation({ summary: "List public eras" })
  async listEras(@Param("slug") slug: string) {
    const project = await this.projectsService.findPublicBySlug(slug);
    const cutoff = await loadHiddenForReader(
      this.prisma,
      project.id,
      PUBLIC_READER,
    );
    const eras = await this.prisma.era.findMany({
      where: { projectId: project.id },
      orderBy: { sortOrder: "asc" },
      select: {
        id: true,
        name: true,
        slug: true,
        description: true,
        color: true,
        startDate: true,
        startWritten: true,
        endDate: true,
        endWritten: true,
        sortOrder: true,
        loreArticles: {
          orderBy: { title: "asc" as const },
          select: { id: true, title: true, slug: true },
        },
      },
    });
    const calendar = statusCalendarOf(project);
    return eras
      .filter((era) => !hides(cutoff, "eras", era.id))
      .map((era) => ({
        ...openEraEnd(withShownBounds(era, calendar), cutoff),
        loreArticles: era.loreArticles.filter(
          (a) => !hides(cutoff, "lore", a.id),
        ),
      }));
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
