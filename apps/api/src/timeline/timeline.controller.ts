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
import type { EventDeletionImpact } from "@loreum/types";
import { ApiKeyAuthGuard } from "../auth/guards/api-key-auth.guard";
import { User } from "../auth/decorators/user.decorator";
import { AuthUser } from "../auth/types/jwt.types";
import { TimelineService } from "./timeline.service";
import { auditContextFromUser } from "../audit/audit.types";
import { setHistoryEntryHeader } from "../audit/history-entry-header";
import { CreateTimelineEventDto } from "./dto/create-timeline-event.dto";
import { UpdateTimelineEventDto } from "./dto/update-timeline-event.dto";
import { Viewer, WorldAccess } from "../world-access/world-access.decorator";
import { WorldAccessGuard } from "../world-access/world-access.guard";
import type { WorldViewer } from "../world-access/world-viewer";

@ApiTags("Timeline")
@Controller("projects/:projectSlug/timeline")
@UseGuards(ApiKeyAuthGuard, WorldAccessGuard)
@ApiCookieAuth("auth_token")
export class TimelineController {
  constructor(private timelineService: TimelineService) {}

  @WorldAccess("author")
  @Post()
  @ApiOperation({ summary: "Create a timeline event" })
  async create(
    @User() user: AuthUser,
    @Viewer() viewer: WorldViewer,
    @Body() dto: CreateTimelineEventDto,
    @Res({ passthrough: true }) res: Response,
  ) {
    const { project } = viewer;
    const { event, historyEntryId } = await this.timelineService.create(
      project.id,
      dto,
      auditContextFromUser(user),
    );
    setHistoryEntryHeader(res, historyEntryId);
    return event;
  }

  @WorldAccess("read")
  @Get()
  @ApiOperation({ summary: "List timeline events for a project" })
  async findAll(
    @Viewer() viewer: WorldViewer,
    @Query("entity") entity?: string,
    @Query("significance") significance?: string,
  ) {
    const { project } = viewer;
    return this.timelineService.findAllByProject(
      project.id,
      { entity, significance },
      await viewer.visibility(),
    );
  }

  @WorldAccess("read")
  @Get(":id")
  @ApiOperation({ summary: "Get a timeline event by ID" })
  async findOne(@Viewer() viewer: WorldViewer, @Param("id") id: string) {
    const { project } = viewer;
    return this.timelineService.findById(
      project.id,
      id,
      await viewer.visibility(),
    );
  }

  // It names hidden records: authors only.
  @WorldAccess("read-all")
  @Get(":id/deletion-impact")
  @ApiOperation({
    summary: "What players or the public would see if this event were deleted",
  })
  async deletionImpact(
    @Viewer() viewer: WorldViewer,
    @Param("id") id: string,
  ): Promise<EventDeletionImpact> {
    const { project } = viewer;
    return this.timelineService.deletionImpact(project.id, id);
  }

  @WorldAccess("author")
  @Patch(":id")
  @ApiOperation({ summary: "Update a timeline event" })
  async update(
    @User() user: AuthUser,
    @Viewer() viewer: WorldViewer,
    @Param("id") id: string,
    @Body() dto: UpdateTimelineEventDto,
    @Res({ passthrough: true }) res: Response,
  ) {
    const { project } = viewer;
    const { event, historyEntryId } = await this.timelineService.update(
      project.id,
      id,
      dto,
      auditContextFromUser(user),
    );
    setHistoryEntryHeader(res, historyEntryId);
    return event;
  }

  @WorldAccess("author")
  @Delete(":id")
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiOperation({ summary: "Delete a timeline event" })
  async remove(
    @User() user: AuthUser,
    @Viewer() viewer: WorldViewer,
    @Param("id") id: string,
    @Res({ passthrough: true }) res: Response,
  ) {
    const { project } = viewer;
    const { historyEntryId } = await this.timelineService.delete(
      project.id,
      id,
      auditContextFromUser(user),
    );
    setHistoryEntryHeader(res, historyEntryId);
  }
}
