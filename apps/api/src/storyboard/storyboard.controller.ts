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
  Res,
  UseGuards,
  HttpCode,
  HttpStatus,
  BadRequestException,
} from "@nestjs/common";
import { ApiTags, ApiOperation, ApiCookieAuth } from "@nestjs/swagger";
import type { Response } from "express";
import { ApiKeyAuthGuard } from "../auth/guards/api-key-auth.guard";
import { User } from "../auth/decorators/user.decorator";
import { AuthUser } from "../auth/types/jwt.types";
import { StoryboardService } from "./storyboard.service";
import { PlotStructuresService } from "./plot-structures.service";
import { auditContextFromUser } from "../audit/audit.types";
import { setHistoryEntryHeader } from "../audit/history-entry-header";
import { CreatePlotlineDto } from "./dto/create-plotline.dto";
import { CreatePlotPointDto } from "./dto/create-plot-point.dto";
import { CreateWorkDto } from "./dto/create-work.dto";
import { CreateChapterDto } from "./dto/create-chapter.dto";
import { CreateSceneDto } from "./dto/create-scene.dto";
import { UpdatePlotlineDto } from "./dto/update-plotline.dto";
import {
  CreatePlotStructureDto,
  UpdatePlotStructureDto,
} from "./dto/plot-structure.dto";
import { UpdatePlotPointDto } from "./dto/update-plot-point.dto";
import { UpdateWorkDto } from "./dto/update-work.dto";
import { UpdateChapterDto } from "./dto/update-chapter.dto";
import { UpdateSceneDto } from "./dto/update-scene.dto";
import {
  ReorderChaptersDto,
  ReorderPlotPointsDto,
  ReorderScenesDto,
} from "./dto/reorder.dto";
import { Viewer, WorldAccess } from "../world-access/world-access.decorator";
import { WorldAccessGuard } from "../world-access/world-access.guard";
import type { WorldViewer } from "../world-access/world-viewer";

@ApiTags("Storyboard")
@Controller("projects/:projectSlug/storyboard")
@UseGuards(ApiKeyAuthGuard, WorldAccessGuard)
@ApiCookieAuth("auth_token")
export class StoryboardController {
  constructor(
    private storyboardService: StoryboardService,
    private plotStructures: PlotStructuresService,
  ) {}

  // ── Overview ──

  @WorldAccess("read-all")
  @Get()
  @ApiOperation({ summary: "Get storyboard overview (plotlines + works)" })
  async getOverview(@Viewer() viewer: WorldViewer) {
    const { project } = viewer;
    return this.storyboardService.getOverview(project.id);
  }

  // ── Plotlines ──

  @WorldAccess("author")
  @Post("plotlines")
  @ApiOperation({
    summary:
      "Create a plotline, blank or with a plot point for each beat of a structure",
  })
  async createPlotline(
    @User() user: AuthUser,
    @Viewer() viewer: WorldViewer,
    @Body() dto: CreatePlotlineDto,
    @Res({ passthrough: true }) res: Response,
  ) {
    const { project } = viewer;
    const { plotline, historyEntryId } =
      await this.storyboardService.createPlotline(
        project.id,
        dto,
        auditContextFromUser(user),
      );
    setHistoryEntryHeader(res, historyEntryId);
    return plotline;
  }

  @WorldAccess("read-all")
  @Get("plotlines")
  @ApiOperation({ summary: "List plotlines" })
  async findAllPlotlines(@Viewer() viewer: WorldViewer) {
    const { project } = viewer;
    return this.storyboardService.findAllPlotlines(project.id);
  }

  @WorldAccess("read-all")
  @Get("plotlines/:slug")
  @ApiOperation({ summary: "Get a plotline by slug" })
  async findPlotline(
    @Viewer() viewer: WorldViewer,
    @Param("slug") slug: string,
  ) {
    const { project } = viewer;
    return this.storyboardService.findPlotlineBySlug(project.id, slug);
  }

  @WorldAccess("author")
  @Patch("plotlines/:slug")
  @ApiOperation({ summary: "Update a plotline" })
  async updatePlotline(
    @User() user: AuthUser,
    @Viewer() viewer: WorldViewer,
    @Param("slug") slug: string,
    @Body() dto: UpdatePlotlineDto,
    @Res({ passthrough: true }) res: Response,
  ) {
    const { project } = viewer;
    const { plotline, historyEntryId } =
      await this.storyboardService.updatePlotline(
        project.id,
        slug,
        dto,
        auditContextFromUser(user),
      );
    setHistoryEntryHeader(res, historyEntryId);
    return plotline;
  }

  @WorldAccess("author")
  @Delete("plotlines/:slug")
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiOperation({ summary: "Delete a plotline" })
  async removePlotline(
    @User() user: AuthUser,
    @Viewer() viewer: WorldViewer,
    @Param("slug") slug: string,
    @Res({ passthrough: true }) res: Response,
  ) {
    const { project } = viewer;
    const { historyEntryId } = await this.storyboardService.deletePlotline(
      project.id,
      slug,
      auditContextFromUser(user),
    );
    setHistoryEntryHeader(res, historyEntryId);
  }

  // ── Plot structures ──

  @WorldAccess("read-all")
  @Get("structures")
  @ApiOperation({ summary: "List built-in and own plot structures" })
  async findPlotStructures(@Viewer() viewer: WorldViewer) {
    return this.plotStructures.list(viewer.project.id);
  }

  @WorldAccess("author")
  @Post("structures")
  @ApiOperation({ summary: "Save a plotline as a plot structure" })
  async createPlotStructure(
    @User() user: AuthUser,
    @Viewer() viewer: WorldViewer,
    @Body() dto: CreatePlotStructureDto,
    @Res({ passthrough: true }) res: Response,
  ) {
    const { structure, historyEntryId } = await this.plotStructures.create(
      viewer.project.id,
      dto,
      auditContextFromUser(user),
    );
    setHistoryEntryHeader(res, historyEntryId);
    return structure;
  }

  @WorldAccess("read-all")
  @Get("structures/:id")
  @ApiOperation({ summary: "Get one of the world's own plot structures" })
  async findPlotStructure(
    @Viewer() viewer: WorldViewer,
    @Param("id") id: string,
  ) {
    return this.plotStructures.findOne(viewer.project.id, id);
  }

  @WorldAccess("author")
  @Patch("structures/:id")
  @ApiOperation({
    summary: "Update a plot structure; plotlines made from it don't change",
  })
  async updatePlotStructure(
    @User() user: AuthUser,
    @Viewer() viewer: WorldViewer,
    @Param("id") id: string,
    @Body() dto: UpdatePlotStructureDto,
    @Res({ passthrough: true }) res: Response,
  ) {
    const { structure, historyEntryId } = await this.plotStructures.update(
      viewer.project.id,
      id,
      dto,
      auditContextFromUser(user),
    );
    setHistoryEntryHeader(res, historyEntryId);
    return structure;
  }

  @WorldAccess("author")
  @Delete("structures/:id")
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiOperation({
    summary: "Delete a plot structure; plotlines made from it don't change",
  })
  async removePlotStructure(
    @User() user: AuthUser,
    @Viewer() viewer: WorldViewer,
    @Param("id") id: string,
    @Res({ passthrough: true }) res: Response,
  ) {
    const { historyEntryId } = await this.plotStructures.delete(
      viewer.project.id,
      id,
      auditContextFromUser(user),
    );
    setHistoryEntryHeader(res, historyEntryId);
  }

  // ── Plot Points ──

  @WorldAccess("author")
  @Post("plotlines/:plotlineSlug/points")
  @ApiOperation({ summary: "Create a plot point in a plotline" })
  async createPlotPoint(
    @User() user: AuthUser,
    @Viewer() viewer: WorldViewer,
    @Param("plotlineSlug") plotlineSlug: string,
    @Body() dto: CreatePlotPointDto,
    @Res({ passthrough: true }) res: Response,
  ) {
    const { project } = viewer;
    const { plotPoint, historyEntryId } =
      await this.storyboardService.createPlotPoint(
        project.id,
        plotlineSlug,
        dto,
        auditContextFromUser(user),
      );
    setHistoryEntryHeader(res, historyEntryId);
    return plotPoint;
  }

  @WorldAccess("author")
  @Put("plotlines/:plotlineSlug/points/order")
  @ApiOperation({
    summary:
      "Reorder a plotline's plot points (the complete new order; one undoable change)",
  })
  async reorderPlotPoints(
    @User() user: AuthUser,
    @Viewer() viewer: WorldViewer,
    @Param("plotlineSlug") plotlineSlug: string,
    @Body() dto: ReorderPlotPointsDto,
    @Res({ passthrough: true }) res: Response,
  ) {
    const { project } = viewer;
    const { plotline, historyEntryId } =
      await this.storyboardService.reorderPlotPoints(
        project.id,
        plotlineSlug,
        dto.plotPointIds,
        auditContextFromUser(user),
      );
    setHistoryEntryHeader(res, historyEntryId);
    return plotline;
  }

  @WorldAccess("author")
  @Patch("points/:id")
  @ApiOperation({ summary: "Update a plot point" })
  async updatePlotPoint(
    @User() user: AuthUser,
    @Viewer() viewer: WorldViewer,
    @Param("id") id: string,
    @Body() dto: UpdatePlotPointDto,
    @Res({ passthrough: true }) res: Response,
  ) {
    const { project } = viewer;
    const { plotPoint, historyEntryId } =
      await this.storyboardService.updatePlotPoint(
        project.id,
        id,
        dto,
        auditContextFromUser(user),
      );
    setHistoryEntryHeader(res, historyEntryId);
    return plotPoint;
  }

  @WorldAccess("author")
  @Delete("points/:id")
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiOperation({ summary: "Delete a plot point" })
  async removePlotPoint(
    @User() user: AuthUser,
    @Viewer() viewer: WorldViewer,
    @Param("id") id: string,
    @Res({ passthrough: true }) res: Response,
  ) {
    const { project } = viewer;
    const { historyEntryId } = await this.storyboardService.deletePlotPoint(
      project.id,
      id,
      auditContextFromUser(user),
    );
    setHistoryEntryHeader(res, historyEntryId);
  }

  // ── Works ──

  @WorldAccess("author")
  @Post("works")
  @ApiOperation({ summary: "Create a work" })
  async createWork(
    @User() user: AuthUser,
    @Viewer() viewer: WorldViewer,
    @Body() dto: CreateWorkDto,
  ) {
    const { project } = viewer;
    return this.storyboardService.createWork(
      project.id,
      dto,
      auditContextFromUser(user),
    );
  }

  @WorldAccess("read-all")
  @Get("works")
  @ApiOperation({ summary: "List works" })
  async findAllWorks(@Viewer() viewer: WorldViewer) {
    const { project } = viewer;
    return this.storyboardService.findAllWorks(project.id);
  }

  @WorldAccess("read-all")
  @Get("works/:slug")
  @ApiOperation({ summary: "Get a work by slug with chapters" })
  async findWork(@Viewer() viewer: WorldViewer, @Param("slug") slug: string) {
    const { project } = viewer;
    return this.storyboardService.findWorkBySlug(project.id, slug);
  }

  @WorldAccess("read-all")
  @Get("works/:slug/grid")
  @ApiOperation({
    summary:
      "Get a work's scenes in reading order with their characters, plotlines, and places, for the story grid",
  })
  async getStoryGrid(
    @Viewer() viewer: WorldViewer,
    @Param("slug") slug: string,
  ) {
    return this.storyboardService.getStoryGrid(viewer.project.id, slug);
  }

  @WorldAccess("read-all")
  @Get("works/:slug/manuscript")
  @ApiOperation({
    summary:
      "A work's manuscript in reading order with word counts, or one chapter's with ?chapterId=",
  })
  async getManuscript(
    @Viewer() viewer: WorldViewer,
    @Param("slug") slug: string,
    @Query("chapterId") chapterId?: string,
  ) {
    const { project } = viewer;
    return this.storyboardService.getManuscript(project.id, slug, chapterId);
  }

  @WorldAccess("author")
  @Put("works/:slug/chapters/order")
  @ApiOperation({
    summary:
      "Reorder a work's chapters (the complete new order; one undoable change)",
  })
  async reorderChapters(
    @User() user: AuthUser,
    @Viewer() viewer: WorldViewer,
    @Param("slug") slug: string,
    @Body() dto: ReorderChaptersDto,
  ) {
    const { project } = viewer;
    return this.storyboardService.reorderChapters(
      project.id,
      slug,
      dto.chapterIds,
      auditContextFromUser(user),
    );
  }

  @WorldAccess("author")
  @Patch("works/:slug")
  @ApiOperation({ summary: "Update a work" })
  async updateWork(
    @User() user: AuthUser,
    @Viewer() viewer: WorldViewer,
    @Param("slug") slug: string,
    @Body() dto: UpdateWorkDto,
  ) {
    const { project } = viewer;
    return this.storyboardService.updateWork(
      project.id,
      slug,
      dto,
      auditContextFromUser(user),
    );
  }

  @WorldAccess("author")
  @Delete("works/:slug")
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiOperation({ summary: "Delete a work" })
  async removeWork(
    @User() user: AuthUser,
    @Viewer() viewer: WorldViewer,
    @Param("slug") slug: string,
  ) {
    const { project } = viewer;
    return this.storyboardService.deleteWork(
      project.id,
      slug,
      auditContextFromUser(user),
    );
  }

  // ── Chapters ──

  @WorldAccess("author")
  @Post("works/:workSlug/chapters")
  @ApiOperation({ summary: "Create a chapter in a work" })
  async createChapter(
    @User() user: AuthUser,
    @Viewer() viewer: WorldViewer,
    @Param("workSlug") workSlug: string,
    @Body() dto: CreateChapterDto,
  ) {
    const { project } = viewer;
    return this.storyboardService.createChapter(
      project.id,
      workSlug,
      dto,
      auditContextFromUser(user),
    );
  }

  @WorldAccess("author")
  @Patch("chapters/:id")
  @ApiOperation({ summary: "Update a chapter" })
  async updateChapter(
    @User() user: AuthUser,
    @Viewer() viewer: WorldViewer,
    @Param("id") id: string,
    @Body() dto: UpdateChapterDto,
  ) {
    const { project } = viewer;
    return this.storyboardService.updateChapter(
      project.id,
      id,
      dto,
      auditContextFromUser(user),
    );
  }

  @WorldAccess("author")
  @Put("chapters/:id/scenes/order")
  @ApiOperation({
    summary:
      "Reorder a chapter's scenes, moving in scenes from other chapters of the work (one undoable change)",
  })
  async reorderScenes(
    @User() user: AuthUser,
    @Viewer() viewer: WorldViewer,
    @Param("id") id: string,
    @Body() dto: ReorderScenesDto,
  ) {
    const { project } = viewer;
    return this.storyboardService.reorderScenes(
      project.id,
      id,
      dto.sceneIds,
      auditContextFromUser(user),
    );
  }

  @WorldAccess("author")
  @Delete("chapters/:id")
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiOperation({ summary: "Delete a chapter" })
  async removeChapter(
    @User() user: AuthUser,
    @Viewer() viewer: WorldViewer,
    @Param("id") id: string,
  ) {
    const { project } = viewer;
    return this.storyboardService.deleteChapter(
      project.id,
      id,
      auditContextFromUser(user),
    );
  }

  // ── Scenes ──

  @WorldAccess("author")
  @Post("scenes")
  @ApiOperation({ summary: "Create a scene" })
  async createScene(
    @User() user: AuthUser,
    @Viewer() viewer: WorldViewer,
    @Body() dto: CreateSceneDto,
  ) {
    const { project } = viewer;
    return this.storyboardService.createScene(
      project.id,
      dto,
      auditContextFromUser(user),
    );
  }

  @WorldAccess("read-all")
  @Get("scenes")
  @ApiOperation({
    summary:
      "List scenes of a chapter (?chapterId=) or of a whole work (?workId=), without their prose",
  })
  async findScenes(
    @Viewer() viewer: WorldViewer,
    @Query("chapterId") chapterId?: string,
    @Query("workId") workId?: string,
  ) {
    const { project } = viewer;
    if (workId && !chapterId) {
      return this.storyboardService.findScenesByWork(project.id, workId);
    }
    if (!chapterId) {
      throw new BadRequestException("Pass chapterId or workId.");
    }
    return this.storyboardService.findScenesByChapter(project.id, chapterId);
  }

  @WorldAccess("read-all")
  @Get("scenes/:id")
  @ApiOperation({
    summary:
      "Get a scene with its manuscript and the previous and next scenes in the work",
  })
  async findScene(@Viewer() viewer: WorldViewer, @Param("id") id: string) {
    const { project } = viewer;
    return this.storyboardService.findSceneById(project.id, id);
  }

  @WorldAccess("author")
  @Patch("scenes/:id")
  @ApiOperation({ summary: "Update a scene" })
  async updateScene(
    @User() user: AuthUser,
    @Viewer() viewer: WorldViewer,
    @Param("id") id: string,
    @Body() dto: UpdateSceneDto,
    @Res({ passthrough: true }) res: Response,
  ) {
    const { project } = viewer;
    const { scene, historyEntryId } = await this.storyboardService.updateScene(
      project.id,
      id,
      dto,
      auditContextFromUser(user),
    );
    setHistoryEntryHeader(res, historyEntryId);
    return scene;
  }

  @WorldAccess("author")
  @Delete("scenes/:id")
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiOperation({ summary: "Delete a scene" })
  async removeScene(
    @User() user: AuthUser,
    @Viewer() viewer: WorldViewer,
    @Param("id") id: string,
  ) {
    const { project } = viewer;
    return this.storyboardService.deleteScene(
      project.id,
      id,
      auditContextFromUser(user),
    );
  }
}
