import {
  Controller,
  Get,
  Post,
  Patch,
  Delete,
  Body,
  Param,
  Query,
  Res,
  UseGuards,
  HttpCode,
  HttpStatus,
} from "@nestjs/common";
import { ApiTags, ApiOperation, ApiCookieAuth } from "@nestjs/swagger";
import type { Response } from "express";
import { ApiKeyAuthGuard } from "../auth/guards/api-key-auth.guard";
import { User } from "../auth/decorators/user.decorator";
import { AuthUser } from "../auth/types/jwt.types";
import { ProjectsService } from "../projects/projects.service";
import { TimelineService } from "./timeline.service";
import { auditContextFromUser } from "../audit/audit.types";
import { HISTORY_ENTRY_HEADER } from "../audit/history-entry-header";
import { CreateTimelineEventDto } from "./dto/create-timeline-event.dto";
import { UpdateTimelineEventDto } from "./dto/update-timeline-event.dto";

/** Names the history entry a write recorded, so the client can undo it. */
function setHistoryEntry(res: Response, historyEntryId: string | null) {
  if (historyEntryId) res.setHeader(HISTORY_ENTRY_HEADER, historyEntryId);
}

@ApiTags("Timeline")
@Controller("projects/:projectSlug/timeline")
@UseGuards(ApiKeyAuthGuard)
@ApiCookieAuth("auth_token")
export class TimelineController {
  constructor(
    private timelineService: TimelineService,
    private projectsService: ProjectsService,
  ) {}

  @Post()
  @ApiOperation({ summary: "Create a timeline event" })
  async create(
    @Param("projectSlug") projectSlug: string,
    @User() user: AuthUser,
    @Body() dto: CreateTimelineEventDto,
    @Res({ passthrough: true }) res: Response,
  ) {
    const project = await this.projectsService.findBySlug(projectSlug, user.id);
    const { event, historyEntryId } = await this.timelineService.create(
      project.id,
      dto,
      auditContextFromUser(user),
    );
    setHistoryEntry(res, historyEntryId);
    return event;
  }

  @Get()
  @ApiOperation({ summary: "List timeline events for a project" })
  async findAll(
    @Param("projectSlug") projectSlug: string,
    @User() user: AuthUser,
    @Query("entity") entity?: string,
    @Query("significance") significance?: string,
  ) {
    const project = await this.projectsService.findBySlug(projectSlug, user.id);
    return this.timelineService.findAllByProject(project.id, {
      entity,
      significance,
    });
  }

  @Get(":id")
  @ApiOperation({ summary: "Get a timeline event by ID" })
  async findOne(
    @Param("projectSlug") projectSlug: string,
    @User() user: AuthUser,
    @Param("id") id: string,
  ) {
    const project = await this.projectsService.findBySlug(projectSlug, user.id);
    return this.timelineService.findById(project.id, id);
  }

  @Patch(":id")
  @ApiOperation({ summary: "Update a timeline event" })
  async update(
    @Param("projectSlug") projectSlug: string,
    @User() user: AuthUser,
    @Param("id") id: string,
    @Body() dto: UpdateTimelineEventDto,
    @Res({ passthrough: true }) res: Response,
  ) {
    const project = await this.projectsService.findBySlug(projectSlug, user.id);
    const { event, historyEntryId } = await this.timelineService.update(
      project.id,
      id,
      dto,
      auditContextFromUser(user),
    );
    setHistoryEntry(res, historyEntryId);
    return event;
  }

  @Delete(":id")
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiOperation({ summary: "Delete a timeline event" })
  async remove(
    @Param("projectSlug") projectSlug: string,
    @User() user: AuthUser,
    @Param("id") id: string,
    @Res({ passthrough: true }) res: Response,
  ) {
    const project = await this.projectsService.findBySlug(projectSlug, user.id);
    const { historyEntryId } = await this.timelineService.delete(
      project.id,
      id,
      auditContextFromUser(user),
    );
    setHistoryEntry(res, historyEntryId);
  }
}
