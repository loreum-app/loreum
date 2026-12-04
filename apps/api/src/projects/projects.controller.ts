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
  UseGuards,
  HttpCode,
  HttpStatus,
  UsePipes,
  ValidationPipe,
} from "@nestjs/common";
import { ApiTags, ApiOperation, ApiCookieAuth } from "@nestjs/swagger";
import { ApiKeyAuthGuard } from "../auth/guards/api-key-auth.guard";
import { User } from "../auth/decorators/user.decorator";
import { AuthUser } from "../auth/types/jwt.types";
import { ProjectsService } from "./projects.service";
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

@ApiTags("Projects")
@Controller("projects")
@UseGuards(ApiKeyAuthGuard)
@ApiCookieAuth("auth_token")
export class ProjectsController {
  constructor(
    private projectsService: ProjectsService,
    private searchService: SearchService,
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

  @Get(":slug/graph-layout")
  @ApiOperation({ summary: "Get graph layout for a project" })
  async getGraphLayout(@Param("slug") slug: string, @User() user: AuthUser) {
    const project = await this.projectsService.findBySlug(slug, user.id);
    return project.graphLayout ?? {};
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

  @Patch(":slug/graph-layout")
  @ApiOperation({ summary: "Patch graph layout positions" })
  @UsePipes(new ValidationPipe({ transform: false, whitelist: false }))
  async patchGraphLayout(
    @Param("slug") slug: string,
    @User() user: AuthUser,
    @Body() patch: Record<string, { x: number; y: number }>,
  ) {
    return this.projectsService.patchGraphLayout(slug, user.id, patch);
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
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiOperation({ summary: "Delete a project" })
  remove(@Param("slug") slug: string, @User() user: AuthUser) {
    return this.projectsService.delete(slug, user.id);
  }
}
