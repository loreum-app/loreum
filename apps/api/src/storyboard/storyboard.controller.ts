import {
  Controller,
  Get,
  Post,
  Patch,
  Put,
  Delete,
  Body,
  Param,
  Query,
  UseGuards,
  HttpCode,
  HttpStatus,
  BadRequestException,
} from "@nestjs/common";
import { ApiTags, ApiOperation, ApiCookieAuth } from "@nestjs/swagger";
import { ApiKeyAuthGuard } from "../auth/guards/api-key-auth.guard";
import { User } from "../auth/decorators/user.decorator";
import { AuthUser } from "../auth/types/jwt.types";
import { ProjectsService } from "../projects/projects.service";
import { StoryboardService } from "./storyboard.service";
import { auditContextFromUser } from "../audit/audit.types";
import { CreatePlotlineDto } from "./dto/create-plotline.dto";
import { CreatePlotPointDto } from "./dto/create-plot-point.dto";
import { CreateWorkDto } from "./dto/create-work.dto";
import { CreateChapterDto } from "./dto/create-chapter.dto";
import { CreateSceneDto } from "./dto/create-scene.dto";
import { UpdatePlotlineDto } from "./dto/update-plotline.dto";
import { UpdatePlotPointDto } from "./dto/update-plot-point.dto";
import { UpdateWorkDto } from "./dto/update-work.dto";
import { UpdateChapterDto } from "./dto/update-chapter.dto";
import { UpdateSceneDto } from "./dto/update-scene.dto";
import {
  ReorderChaptersDto,
  ReorderPlotPointsDto,
  ReorderScenesDto,
} from "./dto/reorder.dto";

@ApiTags("Storyboard")
@Controller("projects/:projectSlug/storyboard")
@UseGuards(ApiKeyAuthGuard)
@ApiCookieAuth("auth_token")
export class StoryboardController {
  constructor(
    private storyboardService: StoryboardService,
    private projectsService: ProjectsService,
  ) {}

  // ── Overview ──

  @Get()
  @ApiOperation({ summary: "Get storyboard overview (plotlines + works)" })
  async getOverview(
    @Param("projectSlug") projectSlug: string,
    @User() user: AuthUser,
  ) {
    const project = await this.projectsService.findBySlug(projectSlug, user.id);
    return this.storyboardService.getOverview(project.id);
  }

  // ── Plotlines ──

  @Post("plotlines")
  @ApiOperation({ summary: "Create a plotline" })
  async createPlotline(
    @Param("projectSlug") projectSlug: string,
    @User() user: AuthUser,
    @Body() dto: CreatePlotlineDto,
  ) {
    const project = await this.projectsService.findBySlug(projectSlug, user.id);
    return this.storyboardService.createPlotline(
      project.id,
      dto,
      auditContextFromUser(user),
    );
  }

  @Get("plotlines")
  @ApiOperation({ summary: "List plotlines" })
  async findAllPlotlines(
    @Param("projectSlug") projectSlug: string,
    @User() user: AuthUser,
  ) {
    const project = await this.projectsService.findBySlug(projectSlug, user.id);
    return this.storyboardService.findAllPlotlines(project.id);
  }

  @Get("plotlines/:slug")
  @ApiOperation({ summary: "Get a plotline by slug" })
  async findPlotline(
    @Param("projectSlug") projectSlug: string,
    @User() user: AuthUser,
    @Param("slug") slug: string,
  ) {
    const project = await this.projectsService.findBySlug(projectSlug, user.id);
    return this.storyboardService.findPlotlineBySlug(project.id, slug);
  }

  @Patch("plotlines/:slug")
  @ApiOperation({ summary: "Update a plotline" })
  async updatePlotline(
    @Param("projectSlug") projectSlug: string,
    @User() user: AuthUser,
    @Param("slug") slug: string,
    @Body() dto: UpdatePlotlineDto,
  ) {
    const project = await this.projectsService.findBySlug(projectSlug, user.id);
    return this.storyboardService.updatePlotline(
      project.id,
      slug,
      dto,
      auditContextFromUser(user),
    );
  }

  @Delete("plotlines/:slug")
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiOperation({ summary: "Delete a plotline" })
  async removePlotline(
    @Param("projectSlug") projectSlug: string,
    @User() user: AuthUser,
    @Param("slug") slug: string,
  ) {
    const project = await this.projectsService.findBySlug(projectSlug, user.id);
    return this.storyboardService.deletePlotline(
      project.id,
      slug,
      auditContextFromUser(user),
    );
  }

  // ── Plot Points ──

  @Post("plotlines/:plotlineSlug/points")
  @ApiOperation({ summary: "Create a plot point in a plotline" })
  async createPlotPoint(
    @Param("projectSlug") projectSlug: string,
    @User() user: AuthUser,
    @Param("plotlineSlug") plotlineSlug: string,
    @Body() dto: CreatePlotPointDto,
  ) {
    const project = await this.projectsService.findBySlug(projectSlug, user.id);
    return this.storyboardService.createPlotPoint(
      project.id,
      plotlineSlug,
      dto,
      auditContextFromUser(user),
    );
  }

  @Put("plotlines/:plotlineSlug/points/order")
  @ApiOperation({
    summary:
      "Reorder a plotline's plot points (the complete new order; one undoable change)",
  })
  async reorderPlotPoints(
    @Param("projectSlug") projectSlug: string,
    @User() user: AuthUser,
    @Param("plotlineSlug") plotlineSlug: string,
    @Body() dto: ReorderPlotPointsDto,
  ) {
    const project = await this.projectsService.findBySlug(projectSlug, user.id);
    return this.storyboardService.reorderPlotPoints(
      project.id,
      plotlineSlug,
      dto.plotPointIds,
      auditContextFromUser(user),
    );
  }

  @Patch("points/:id")
  @ApiOperation({ summary: "Update a plot point" })
  async updatePlotPoint(
    @Param("projectSlug") projectSlug: string,
    @User() user: AuthUser,
    @Param("id") id: string,
    @Body() dto: UpdatePlotPointDto,
  ) {
    const project = await this.projectsService.findBySlug(projectSlug, user.id);
    return this.storyboardService.updatePlotPoint(
      project.id,
      id,
      dto,
      auditContextFromUser(user),
    );
  }

  @Delete("points/:id")
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiOperation({ summary: "Delete a plot point" })
  async removePlotPoint(
    @Param("projectSlug") projectSlug: string,
    @User() user: AuthUser,
    @Param("id") id: string,
  ) {
    const project = await this.projectsService.findBySlug(projectSlug, user.id);
    return this.storyboardService.deletePlotPoint(
      project.id,
      id,
      auditContextFromUser(user),
    );
  }

  // ── Works ──

  @Post("works")
  @ApiOperation({ summary: "Create a work" })
  async createWork(
    @Param("projectSlug") projectSlug: string,
    @User() user: AuthUser,
    @Body() dto: CreateWorkDto,
  ) {
    const project = await this.projectsService.findBySlug(projectSlug, user.id);
    return this.storyboardService.createWork(
      project.id,
      dto,
      auditContextFromUser(user),
    );
  }

  @Get("works")
  @ApiOperation({ summary: "List works" })
  async findAllWorks(
    @Param("projectSlug") projectSlug: string,
    @User() user: AuthUser,
  ) {
    const project = await this.projectsService.findBySlug(projectSlug, user.id);
    return this.storyboardService.findAllWorks(project.id);
  }

  @Get("works/:slug")
  @ApiOperation({ summary: "Get a work by slug with chapters" })
  async findWork(
    @Param("projectSlug") projectSlug: string,
    @User() user: AuthUser,
    @Param("slug") slug: string,
  ) {
    const project = await this.projectsService.findBySlug(projectSlug, user.id);
    return this.storyboardService.findWorkBySlug(project.id, slug);
  }

  @Get("works/:slug/manuscript")
  @ApiOperation({
    summary:
      "A work's manuscript in reading order with word counts, or one chapter's with ?chapterId=",
  })
  async getManuscript(
    @Param("projectSlug") projectSlug: string,
    @User() user: AuthUser,
    @Param("slug") slug: string,
    @Query("chapterId") chapterId?: string,
  ) {
    const project = await this.projectsService.findBySlug(projectSlug, user.id);
    return this.storyboardService.getManuscript(project.id, slug, chapterId);
  }

  @Put("works/:slug/chapters/order")
  @ApiOperation({
    summary:
      "Reorder a work's chapters (the complete new order; one undoable change)",
  })
  async reorderChapters(
    @Param("projectSlug") projectSlug: string,
    @User() user: AuthUser,
    @Param("slug") slug: string,
    @Body() dto: ReorderChaptersDto,
  ) {
    const project = await this.projectsService.findBySlug(projectSlug, user.id);
    return this.storyboardService.reorderChapters(
      project.id,
      slug,
      dto.chapterIds,
      auditContextFromUser(user),
    );
  }

  @Patch("works/:slug")
  @ApiOperation({ summary: "Update a work" })
  async updateWork(
    @Param("projectSlug") projectSlug: string,
    @User() user: AuthUser,
    @Param("slug") slug: string,
    @Body() dto: UpdateWorkDto,
  ) {
    const project = await this.projectsService.findBySlug(projectSlug, user.id);
    return this.storyboardService.updateWork(
      project.id,
      slug,
      dto,
      auditContextFromUser(user),
    );
  }

  @Delete("works/:slug")
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiOperation({ summary: "Delete a work" })
  async removeWork(
    @Param("projectSlug") projectSlug: string,
    @User() user: AuthUser,
    @Param("slug") slug: string,
  ) {
    const project = await this.projectsService.findBySlug(projectSlug, user.id);
    return this.storyboardService.deleteWork(
      project.id,
      slug,
      auditContextFromUser(user),
    );
  }

  // ── Chapters ──

  @Post("works/:workSlug/chapters")
  @ApiOperation({ summary: "Create a chapter in a work" })
  async createChapter(
    @Param("projectSlug") projectSlug: string,
    @User() user: AuthUser,
    @Param("workSlug") workSlug: string,
    @Body() dto: CreateChapterDto,
  ) {
    const project = await this.projectsService.findBySlug(projectSlug, user.id);
    return this.storyboardService.createChapter(
      project.id,
      workSlug,
      dto,
      auditContextFromUser(user),
    );
  }

  @Patch("chapters/:id")
  @ApiOperation({ summary: "Update a chapter" })
  async updateChapter(
    @Param("projectSlug") projectSlug: string,
    @User() user: AuthUser,
    @Param("id") id: string,
    @Body() dto: UpdateChapterDto,
  ) {
    const project = await this.projectsService.findBySlug(projectSlug, user.id);
    return this.storyboardService.updateChapter(
      project.id,
      id,
      dto,
      auditContextFromUser(user),
    );
  }

  @Put("chapters/:id/scenes/order")
  @ApiOperation({
    summary:
      "Reorder a chapter's scenes, moving in scenes from other chapters of the work (one undoable change)",
  })
  async reorderScenes(
    @Param("projectSlug") projectSlug: string,
    @User() user: AuthUser,
    @Param("id") id: string,
    @Body() dto: ReorderScenesDto,
  ) {
    const project = await this.projectsService.findBySlug(projectSlug, user.id);
    return this.storyboardService.reorderScenes(
      project.id,
      id,
      dto.sceneIds,
      auditContextFromUser(user),
    );
  }

  @Delete("chapters/:id")
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiOperation({ summary: "Delete a chapter" })
  async removeChapter(
    @Param("projectSlug") projectSlug: string,
    @User() user: AuthUser,
    @Param("id") id: string,
  ) {
    const project = await this.projectsService.findBySlug(projectSlug, user.id);
    return this.storyboardService.deleteChapter(
      project.id,
      id,
      auditContextFromUser(user),
    );
  }

  // ── Scenes ──

  @Post("scenes")
  @ApiOperation({ summary: "Create a scene" })
  async createScene(
    @Param("projectSlug") projectSlug: string,
    @User() user: AuthUser,
    @Body() dto: CreateSceneDto,
  ) {
    const project = await this.projectsService.findBySlug(projectSlug, user.id);
    return this.storyboardService.createScene(
      project.id,
      dto,
      auditContextFromUser(user),
    );
  }

  @Get("scenes")
  @ApiOperation({
    summary:
      "List scenes of a chapter (?chapterId=) or of a whole work (?workId=), without their prose",
  })
  async findScenes(
    @Param("projectSlug") projectSlug: string,
    @User() user: AuthUser,
    @Query("chapterId") chapterId?: string,
    @Query("workId") workId?: string,
  ) {
    const project = await this.projectsService.findBySlug(projectSlug, user.id);
    if (workId && !chapterId) {
      return this.storyboardService.findScenesByWork(project.id, workId);
    }
    if (!chapterId) {
      throw new BadRequestException("Pass chapterId or workId.");
    }
    return this.storyboardService.findScenesByChapter(project.id, chapterId);
  }

  @Get("scenes/:id")
  @ApiOperation({
    summary:
      "Get a scene with its manuscript and the previous and next scenes in the work",
  })
  async findScene(
    @Param("projectSlug") projectSlug: string,
    @User() user: AuthUser,
    @Param("id") id: string,
  ) {
    const project = await this.projectsService.findBySlug(projectSlug, user.id);
    return this.storyboardService.findSceneById(project.id, id);
  }

  @Patch("scenes/:id")
  @ApiOperation({ summary: "Update a scene" })
  async updateScene(
    @Param("projectSlug") projectSlug: string,
    @User() user: AuthUser,
    @Param("id") id: string,
    @Body() dto: UpdateSceneDto,
  ) {
    const project = await this.projectsService.findBySlug(projectSlug, user.id);
    return this.storyboardService.updateScene(
      project.id,
      id,
      dto,
      auditContextFromUser(user),
    );
  }

  @Delete("scenes/:id")
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiOperation({ summary: "Delete a scene" })
  async removeScene(
    @Param("projectSlug") projectSlug: string,
    @User() user: AuthUser,
    @Param("id") id: string,
  ) {
    const project = await this.projectsService.findBySlug(projectSlug, user.id);
    return this.storyboardService.deleteScene(
      project.id,
      id,
      auditContextFromUser(user),
    );
  }
}
