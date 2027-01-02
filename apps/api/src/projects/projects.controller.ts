import {
  Controller,
  Get,
  Post,
  Put,
  Patch,
  Delete,
  Body,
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
import type { CalendarReview } from "@loreum/types";
import { calendarVersion } from "../timeline/calendar-version";
import { TimelineConfigDto } from "./dto/timeline-config.dto";
import { OwnSiteGuard } from "./own-site.guard";
import { ProjectsService } from "./projects.service";
import {
  isArchiveLimitRefusal,
  ProjectExportService,
} from "./project-export.service";
import { AbuseMonitor } from "../observability/abuse-monitor";
import { MetricsService } from "../observability/metrics.service";
import { THROTTLE_TIERS } from "../throttle/throttle-tiers";
import { trackerOf } from "../common/utils/tracker";
import { untilClientLeaves } from "../common/utils/until-client-leaves";
import { SEARCH_KINDS, type SearchKind } from "@loreum/types";
import { SearchService } from "../search/search.service";
import { auditContextFromUser } from "../audit/audit.types";
import { CreateProjectDto } from "./dto/create-project.dto";
import { UpdateProjectDto } from "./dto/update-project.dto";
import { UpdateWorldCreditDto } from "./dto/update-world-credit.dto";
import { SearchQueryDto } from "./dto/search-query.dto";
import { ExportImageLinksDto } from "./dto/export-image-links.dto";
import { GameDataExportQueryDto } from "./dto/game-data-export-query.dto";
import { ManuscriptDownloadDto } from "./dto/manuscript-download.dto";
import { Viewer, WorldAccess } from "../world-access/world-access.decorator";
import { WorldAccessGuard } from "../world-access/world-access.guard";
import type { WorldViewer } from "../world-access/world-viewer";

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

  @WorldAccess("admin")
  @UseGuards(OwnSiteGuard, WorldAccessGuard)
  @Get(":slug/export")
  @Throttle(THROTTLE_TIERS.export)
  @ApiOperation({
    summary:
      "Export everything in a project as JSON, with a list of its images. Send If-None-Match with the previous ETag to get 304 when nothing changed, and since with the previous export's cursor to get only what changed.",
  })
  async exportProject(
    @User() user: AuthUser,
    @Viewer() viewer: WorldViewer,
    @Query("since") since: string | undefined,
    @Req() req: Request,
    @Res() res: Response,
  ) {
    const { project } = viewer;
    this.metrics.exports.inc();
    void this.abuse.record("export", trackerOf(req));

    await this.exportService.write(
      project.id,
      { caller: user.id, since, ifNoneMatch: req.headers["if-none-match"] },
      res,
    );
  }

  /**
   * Archives have a daily limit of their own, so only a request past it
   * counts as possible abuse: using what a project is allowed never does.
   */
  private async sendLimited(req: Request, send: () => Promise<void>) {
    this.metrics.exports.inc();
    try {
      await send();
    } catch (error) {
      if (isArchiveLimitRefusal(error)) {
        void this.abuse.record("export", trackerOf(req));
      }
      throw error;
    }
  }

  @WorldAccess("admin")
  @UseGuards(OwnSiteGuard, WorldAccessGuard)
  @Get(":slug/export/markdown")
  @Throttle(THROTTLE_TIERS.export)
  @ApiOperation({
    summary:
      "Download a project as Markdown files in a ZIP archive, secrets included",
  })
  async exportMarkdown(
    @User() user: AuthUser,
    @Viewer() viewer: WorldViewer,
    @Req() req: Request,
    @Res() res: Response,
  ) {
    await this.sendLimited(req, () =>
      this.exportService.writeArchive(
        viewer.project.id,
        { format: "markdown", secrets: true, caller: user.id },
        res,
      ),
    );
  }

  @WorldAccess("admin")
  @UseGuards(OwnSiteGuard, WorldAccessGuard)
  @Get(":slug/export/game-data")
  @Throttle(THROTTLE_TIERS.export)
  @ApiOperation({
    summary:
      "Download a project's quests, conversations, and sheets as JSON tables for a game engine, in a ZIP archive",
  })
  async exportGameData(
    @User() user: AuthUser,
    @Viewer() viewer: WorldViewer,
    @Query() query: GameDataExportQueryDto,
    @Req() req: Request,
    @Res() res: Response,
  ) {
    await this.sendLimited(req, () =>
      this.exportService.writeArchive(
        viewer.project.id,
        {
          format: "game-data",
          secrets: query.secrets !== "omit",
          caller: user.id,
        },
        res,
      ),
    );
  }

  @WorldAccess("author")
  @UseGuards(WorldAccessGuard)
  @Post(":slug/export/manuscript")
  // A POST so the author name and the chapters stay out of access logs.
  @ReadRoute()
  @HttpCode(200)
  @Throttle(THROTTLE_TIERS.export)
  @ApiOperation({
    summary:
      "Download a work's text, or chosen chapters of it, as a Word document or an EPUB",
  })
  async exportManuscript(
    @User() user: AuthUser,
    @Viewer() viewer: WorldViewer,
    @Body() dto: ManuscriptDownloadDto,
    @Req() req: Request,
    @Res() res: Response,
  ) {
    const reader = await viewer.visibility();
    await this.sendLimited(req, () =>
      this.exportService.writeManuscript(
        viewer.project.id,
        dto,
        { caller: user.id, reader },
        res,
      ),
    );
  }

  @WorldAccess("admin")
  @UseGuards(WorldAccessGuard)
  @Get(":slug/export/allowance")
  @ApiOperation({
    summary:
      "Whether the project may have a full export now, when the next is allowed, and the full export starts used and left in the last 24 hours. Reading it uses nothing.",
  })
  exportAllowance(@Viewer() viewer: WorldViewer) {
    return this.exportService.fullExportAllowance(viewer.project.id);
  }

  @WorldAccess("admin")
  @UseGuards(WorldAccessGuard)
  @Post(":slug/export/image-links")
  // A POST only because the id list is too long for a query string.
  @ReadRoute()
  @HttpCode(200)
  @Throttle(THROTTLE_TIERS.export)
  @ApiOperation({
    summary:
      "Fresh signed download links for images of a project, for a backup whose export links expired",
  })
  exportImageLinks(
    @Viewer() viewer: WorldViewer,
    @Body() dto: ExportImageLinksDto,
  ) {
    const { project } = viewer;
    return this.exportService.imageLinks(project.id, dto.imageIds);
  }

  @WorldAccess("read")
  @UseGuards(WorldAccessGuard)
  @Throttle(THROTTLE_TIERS.search)
  @Get(":slug/search")
  @ApiOperation({
    summary: "Search the names and texts of a project's records",
  })
  async search(
    @Viewer() viewer: WorldViewer,
    @Query() query: SearchQueryDto,
    @Res({ passthrough: true }) res: Response,
  ) {
    const { project } = viewer;
    const kinds = (query.types ?? "")
      .split(",")
      .map((t) => t.trim())
      .filter((t): t is SearchKind =>
        (SEARCH_KINDS as readonly string[]).includes(t),
      );
    const q = query.q ?? "";
    const result = await this.searchService.search(
      project.id,
      {
        q,
        types: kinds,
        entityType: query.entityType,
        itemType: query.itemType,
        limit: query.limit,
        offset: query.offset,
        signal: untilClientLeaves(res),
      },
      await viewer.visibility(),
      viewer,
    );
    return { ...result, query: q };
  }

  @WorldAccess("read")
  @UseGuards(WorldAccessGuard)
  @Get(":slug/timeline-config")
  @ApiOperation({ summary: "Get timeline config for a project" })
  getTimelineConfig(@Viewer() viewer: WorldViewer) {
    const { project } = viewer;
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
      publicUntilWritten: project.publicUntilWritten,
      timelineCalendar: project.timelineCalendar,
      calendarVersion: calendarVersion(project),
      mapRangeStart: project.mapRangeStart,
      mapRangeEnd: project.mapRangeEnd,
    };
  }

  @WorldAccess("author")
  @UseGuards(WorldAccessGuard)
  @Put(":slug/timeline-config")
  @ApiOperation({ summary: "Save timeline config for a project" })
  async saveTimelineConfig(
    @User() user: AuthUser,
    @Viewer() viewer: WorldViewer,
    @Body() config: TimelineConfigDto,
  ) {
    return this.projectsService.saveTimelineConfig(
      viewer,
      config,
      auditContextFromUser(user),
    );
  }

  @WorldAccess("author")
  @UseGuards(WorldAccessGuard)
  @Post(":slug/timeline-config/calendar-preview")
  @Throttle(THROTTLE_TIERS.calendarPreview)
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary:
      "What saving these timeline settings would do to the world's dates and to what readers see. Nothing is saved",
  })
  previewCalendar(
    @Viewer() viewer: WorldViewer,
    @Body() config: TimelineConfigDto,
  ): Promise<CalendarReview> {
    return this.projectsService.previewCalendar(viewer, config);
  }

  @WorldAccess("read")
  @UseGuards(WorldAccessGuard)
  @Get(":slug/credit")
  @ApiOperation({ summary: "Get who this world credits on its public pages" })
  getCredit(@Viewer() viewer: WorldViewer) {
    const { project } = viewer;
    return {
      kind: project.creditKind,
      name: project.creditName,
      url: project.creditUrl,
    };
  }

  @WorldAccess("admin")
  @UseGuards(WorldAccessGuard)
  @Put(":slug/credit")
  @ApiOperation({ summary: "Set who this world credits on its public pages" })
  saveCredit(
    @User() user: AuthUser,
    @Viewer() viewer: WorldViewer,
    @Body() dto: UpdateWorldCreditDto,
  ) {
    return this.projectsService.saveCredit(
      viewer,
      dto,
      auditContextFromUser(user),
    );
  }

  @WorldAccess("read")
  @UseGuards(WorldAccessGuard)
  @Get(":slug/summary")
  @ApiOperation({ summary: "Content counts and settings for a project" })
  async summary(@Viewer() viewer: WorldViewer) {
    return this.projectsService.getSummary(
      viewer.project.id,
      await viewer.visibility(),
    );
  }

  @WorldAccess("read")
  @UseGuards(WorldAccessGuard)
  @Get(":slug")
  @ApiOperation({ summary: "Get a project by slug" })
  findOne(@Viewer() viewer: WorldViewer) {
    return this.projectsService.view(viewer, viewer.project);
  }

  @WorldAccess("admin")
  @UseGuards(WorldAccessGuard)
  @Patch(":slug")
  @ApiOperation({ summary: "Update a project" })
  async update(
    @User() user: AuthUser,
    @Viewer() viewer: WorldViewer,
    @Body() dto: UpdateProjectDto,
  ) {
    return this.projectsService.view(
      viewer,
      await this.projectsService.update(
        viewer,
        dto,
        auditContextFromUser(user),
      ),
    );
  }

  @WorldAccess("owner")
  @UseGuards(WorldAccessGuard)
  @Delete(":slug")
  // Deleting a project is outside the history and cannot be undone, so a
  // leaked API key must not be able to do it.
  @SessionOnly()
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiOperation({
    summary:
      "Delete a project. Needs a signed-in session; API keys are refused.",
  })
  remove(@Viewer() viewer: WorldViewer) {
    return this.projectsService.delete(viewer);
  }
}
