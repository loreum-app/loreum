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
import { ApiKeyAuthGuard } from "../auth/guards/api-key-auth.guard";
import { User } from "../auth/decorators/user.decorator";
import type { Response } from "express";
import { AuthUser } from "../auth/types/jwt.types";
import { RelationshipsService } from "./relationships.service";
import { auditContextFromUser } from "../audit/audit.types";
import { setHistoryEntryHeader } from "../audit/history-entry-header";
import { CreateRelationshipDto } from "./dto/create-relationship.dto";
import { SetRelationshipFamiliesDto } from "./dto/set-relationship-families.dto";
import { UpdateRelationshipDto } from "./dto/update-relationship.dto";
import { Viewer, WorldAccess } from "../world-access/world-access.decorator";
import { WorldAccessGuard } from "../world-access/world-access.guard";
import type { WorldViewer } from "../world-access/world-viewer";

@ApiTags("Relationships")
@Controller("projects/:projectSlug/relationships")
@UseGuards(ApiKeyAuthGuard, WorldAccessGuard)
@ApiCookieAuth("auth_token")
export class RelationshipsController {
  constructor(private relationshipsService: RelationshipsService) {}

  @WorldAccess("author")
  @Post()
  @ApiOperation({ summary: "Create a relationship between entities" })
  async create(
    @User() user: AuthUser,
    @Viewer() viewer: WorldViewer,
    @Body() dto: CreateRelationshipDto,
    @Res({ passthrough: true }) res: Response,
  ) {
    const { project } = viewer;
    const { relationship, historyEntryId } =
      await this.relationshipsService.create(
        project.id,
        dto,
        auditContextFromUser(user),
      );
    setHistoryEntryHeader(res, historyEntryId);
    return relationship;
  }

  @WorldAccess("read")
  @Get()
  @ApiOperation({ summary: "List relationships for a project" })
  async findAll(
    @Viewer() viewer: WorldViewer,
    @Query("entity") entity?: string,
  ) {
    const { project } = viewer;
    return this.relationshipsService.findAllByProject(
      project.id,
      { entity },
      await viewer.visibility(),
    );
  }

  @WorldAccess("read")
  @Get(":id")
  @ApiOperation({ summary: "Get a relationship by ID" })
  async findOne(@Viewer() viewer: WorldViewer, @Param("id") id: string) {
    const { project } = viewer;
    return this.relationshipsService.findById(
      project.id,
      id,
      await viewer.visibility(),
    );
  }

  // Before ":id", which would match it.
  @WorldAccess("author")
  @Patch("family")
  @ApiOperation({
    summary: "Set what several relationships mean for the family tree",
  })
  async setFamilies(
    @User() user: AuthUser,
    @Viewer() viewer: WorldViewer,
    @Body() dto: SetRelationshipFamiliesDto,
    @Res({ passthrough: true }) res: Response,
  ) {
    const { relationships, historyEntryId } =
      await this.relationshipsService.setFamilies(
        viewer.project.id,
        dto.changes,
        auditContextFromUser(user),
      );
    setHistoryEntryHeader(res, historyEntryId);
    return relationships;
  }

  @WorldAccess("author")
  @Patch(":id")
  @ApiOperation({ summary: "Update a relationship" })
  async update(
    @User() user: AuthUser,
    @Viewer() viewer: WorldViewer,
    @Param("id") id: string,
    @Body() dto: UpdateRelationshipDto,
  ) {
    const { project } = viewer;
    return this.relationshipsService.update(
      project.id,
      id,
      dto,
      auditContextFromUser(user),
    );
  }

  @WorldAccess("author")
  @Delete(":id")
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiOperation({ summary: "Delete a relationship" })
  async remove(
    @User() user: AuthUser,
    @Viewer() viewer: WorldViewer,
    @Param("id") id: string,
  ) {
    const { project } = viewer;
    return this.relationshipsService.delete(
      project.id,
      id,
      auditContextFromUser(user),
    );
  }
}
