import {
  Controller,
  Get,
  Post,
  Put,
  Patch,
  Delete,
  Body,
  Param,
  Query,
  Req,
  Res,
  UseGuards,
  HttpCode,
  HttpStatus,
} from "@nestjs/common";
import { ApiTags, ApiOperation, ApiCookieAuth } from "@nestjs/swagger";
import { Throttle } from "@nestjs/throttler";
import type { Request, Response } from "express";
import { ApiKeyAuthGuard } from "../auth/guards/api-key-auth.guard";
import { User } from "../auth/decorators/user.decorator";
import { ReadRoute } from "../auth/decorators/read-route.decorator";
import { SessionOnly } from "../auth/decorators/session-only.decorator";
import { AuthUser } from "../auth/types/jwt.types";
import { ProjectsService } from "./projects.service";
import { ProjectExportService } from "./project-export.service";
import { AbuseMonitor } from "../observability/abuse-monitor";
import { MetricsService } from "../observability/metrics.service";
import { THROTTLE_TIERS } from "../throttle/throttle-tiers";
import { trackerOf } from "../common/utils/tracker";
import {
  SEARCH_KINDS,
  SearchKind,
  SearchService,
} from "../search/search.service";
import { auditContextFromUser } from "../audit/audit.types";
import { CreateProjectDto } from "./dto/create-project.dto";
import { UpdateProjectDto } from "./dto/update-project.dto";
import { UpdateWorldCreditDto } from "./dto/update-world-credit.dto";
import { SearchQueryDto } from "./dto/search-query.dto";
import { ExportImageLinksDto } from "./dto/export-image-links.dto";

@ApiTags("Projects")
@Controller("projects")
@UseGuards(ApiKeyAuthGuard)
@ApiCookieAuth("auth_token")
export class ProjectsController {
  constructor(
    private projectsService: ProjectsService,
    private searchService: SearchService,
    private exportService: ProjectExportService,
    private metrics: MetricsService,
    private abuse: AbuseMonitor,
  ) {}

  @Post()
  @ApiOperation({ summary: "Create a new project" })
  create(@User() user: AuthUser, @Body() dto: CreateProjectDto) {
    return this.projectsService.create(
      user.id,
      dto,
      auditContextFromUser(user),
    );
  }

  @Get()
  @ApiOperation({ summary: "List all projects for the current user" })
  findAll(@User() user: AuthUser) {
    return this.projectsService.findAllByUser(user.id);
  }

  @Get(":slug/export")
  @Throttle(THROTTLE_TIERS.export)
  @ApiOperation({
    summary:
      "Export everything in a project as JSON, with a list of its images. Send If-None-Match with the previous ETag to get 304 when nothing changed, and since with the previous export's cursor to get only what changed.",
  })
  async exportProject(
    @User() user: AuthUser,
    @Param("slug") slug: string,
    @Query("since") since: string | undefined,
    @Req() req: Request,
    @Res() res: Response,
  ) {
    const project = await this.projectsService.findBySlug(slug, user.id);
    this.metrics.exports.inc();
    void this.abuse.record("export", trackerOf(req));

    await this.exportService.write(
      project.id,
      { caller: user.id, since, ifNoneMatch: req.headers["if-none-match"] },
      res,
    );
  }

  @Post(":slug/export/image-links")
  // A POST only because the id list is too long for a query string.
  @ReadRoute()
  @HttpCode(200)
  @Throttle(THROTTLE_TIERS.export)
  @ApiOperation({
    summary:
      "Fresh signed download links for images of a project, for a backup whose export links expired",
  })
  async exportImageLinks(
    @User() user: AuthUser,
    @Param("slug") slug: string,
    @Body() dto: ExportImageLinksDto,
  ) {
    const project = await this.projectsService.findBySlug(slug, user.id);
    return this.exportService.imageLinks(project.id, dto.imageIds);
  }

  @Get(":slug/search")
  @ApiOperation({
    summary: "Search entities, lore, timeline events, and scenes in a project",
  })
  async search(
    @Param("slug") slug: string,
    @User() user: AuthUser,
    @Query() query: SearchQueryDto,
  ) {
    const project = await this.projectsService.findBySlug(slug, user.id);
    const kinds = (query.types ?? "")
      .split(",")
      .map((t) => t.trim())
      .filter((t): t is SearchKind =>
        (SEARCH_KINDS as readonly string[]).includes(t),
      );
    const q = query.q ?? "";
    const result = await this.searchService.search(project.id, {
      q,
      types: kinds,
      entityType: query.entityType,
      itemType: query.itemType,
      limit: query.limit,
    });
    return { ...result, query: q };
  }

  @Get(":slug/timeline-config")
  @ApiOperation({ summary: "Get timeline config for a project" })
  async getTimelineConfig(@Param("slug") slug: string, @User() user: AuthUser) {
    const project = await this.projectsService.findBySlug(slug, user.id);
    return {
      timelineMode: project.timelineMode,
      timelineStart: project.timelineStart,
      timelineEnd: project.timelineEnd,
      timelineLabelPrefix: project.timelineLabelPrefix,
      timelineLabelSuffix: project.timelineLabelSuffix,
      timelineBeforeZeroPrefix: project.timelineBeforeZeroPrefix,
      timelineBeforeZeroSuffix: project.timelineBeforeZeroSuffix,
      timelineZeroSide: project.timelineZeroSide,
      publicUntilDate: project.publicUntilDate,
      publicUntilValue: project.publicUntilValue,
      mapRangeStart: project.mapRangeStart,
      mapRangeEnd: project.mapRangeEnd,
    };
  }

  @Put(":slug/timeline-config")
  @ApiOperation({ summary: "Save timeline config for a project" })
  async saveTimelineConfig(
    @Param("slug") slug: string,
    @User() user: AuthUser,
    @Body()
    config: {
      timelineMode?: string;
      timelineStart?: number;
      timelineEnd?: number;
      timelineLabelPrefix?: string;
      timelineLabelSuffix?: string;
      timelineBeforeZeroPrefix?: string;
      timelineBeforeZeroSuffix?: string;
      timelineZeroSide?: string;
      publicUntil?: { date?: string | null; dateValue?: number | null } | null;
      mapRange?: { start: number; end: number } | null;
    },
  ) {
    return this.projectsService.saveTimelineConfig(
      slug,
      user.id,
      config,
      auditContextFromUser(user),
    );
  }

  @Get(":slug/credit")
  @ApiOperation({ summary: "Get who this world credits on its public pages" })
  async getCredit(@Param("slug") slug: string, @User() user: AuthUser) {
    const project = await this.projectsService.findBySlug(slug, user.id);
    return {
      kind: project.creditKind,
      name: project.creditName,
      url: project.creditUrl,
    };
  }

  @Put(":slug/credit")
  @ApiOperation({ summary: "Set who this world credits on its public pages" })
  saveCredit(
    @Param("slug") slug: string,
    @User() user: AuthUser,
    @Body() dto: UpdateWorldCreditDto,
  ) {
    return this.projectsService.saveCredit(
      slug,
      user.id,
      dto,
      auditContextFromUser(user),
    );
  }

  @Get(":slug/summary")
  @ApiOperation({ summary: "Content counts and settings for a project" })
  async summary(@Param("slug") slug: string, @User() user: AuthUser) {
    const project = await this.projectsService.findBySlug(slug, user.id);
    return this.projectsService.getSummary(project.id);
  }

  @Get(":slug")
  @ApiOperation({ summary: "Get a project by slug" })
  findOne(@Param("slug") slug: string, @User() user: AuthUser) {
    return this.projectsService.findBySlug(slug, user.id);
  }

  @Patch(":slug")
  @ApiOperation({ summary: "Update a project" })
  update(
    @Param("slug") slug: string,
    @User() user: AuthUser,
    @Body() dto: UpdateProjectDto,
  ) {
    return this.projectsService.update(
      slug,
      user.id,
      dto,
      auditContextFromUser(user),
    );
  }

  @Delete(":slug")
  // Deleting a project is outside the history and cannot be undone, so a
  // leaked API key must not be able to do it.
  @SessionOnly()
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiOperation({
    summary:
      "Delete a project. Needs a signed-in session; API keys are refused.",
  })
  remove(@Param("slug") slug: string, @User() user: AuthUser) {
    return this.projectsService.delete(slug, user.id);
  }
}
