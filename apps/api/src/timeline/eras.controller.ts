import {
  Controller,
  Get,
  Post,
  Patch,
  Delete,
  Body,
  Param,
  UseGuards,
  HttpCode,
  HttpStatus,
  Res,
} from "@nestjs/common";
import { ApiTags, ApiOperation, ApiCookieAuth } from "@nestjs/swagger";
import type { Response } from "express";
import { setHistoryEntryHeader } from "../audit/history-entry-header";
import { ApiKeyAuthGuard } from "../auth/guards/api-key-auth.guard";
import { User } from "../auth/decorators/user.decorator";
import { AuthUser } from "../auth/types/jwt.types";
import { ErasService } from "./eras.service";
import { auditContextFromUser } from "../audit/audit.types";
import { CreateEraDto } from "./dto/create-era.dto";
import { UpdateEraDto } from "./dto/update-era.dto";
import { ShiftEraDto } from "./dto/shift-era.dto";
import { Viewer, WorldAccess } from "../world-access/world-access.decorator";
import { WorldAccessGuard } from "../world-access/world-access.guard";
import type { WorldViewer } from "../world-access/world-viewer";

@ApiTags("Timeline")
@Controller("projects/:projectSlug/timeline/eras")
@UseGuards(ApiKeyAuthGuard, WorldAccessGuard)
@ApiCookieAuth("auth_token")
export class ErasController {
  constructor(private erasService: ErasService) {}

  @WorldAccess("author")
  @Post()
  @ApiOperation({ summary: "Create an era" })
  async create(
    @User() user: AuthUser,
    @Viewer() viewer: WorldViewer,
    @Body() dto: CreateEraDto,
  ) {
    const { project } = viewer;
    return this.erasService.create(project.id, dto, auditContextFromUser(user));
  }

  @WorldAccess("read")
  @Get()
  @ApiOperation({ summary: "List eras for a project" })
  async findAll(@Viewer() viewer: WorldViewer) {
    const { project } = viewer;
    return this.erasService.findAllByProject(
      project.id,
      await viewer.visibility(),
    );
  }

  @WorldAccess("read")
  @Get(":slug")
  @ApiOperation({ summary: "Get an era by slug" })
  async findOne(@Viewer() viewer: WorldViewer, @Param("slug") slug: string) {
    const { project } = viewer;
    return this.erasService.findBySlug(project.id, slug);
  }

  @WorldAccess("author")
  @Patch(":slug")
  @ApiOperation({ summary: "Update an era" })
  async update(
    @User() user: AuthUser,
    @Viewer() viewer: WorldViewer,
    @Param("slug") slug: string,
    @Body() dto: UpdateEraDto,
  ) {
    const { project } = viewer;
    return this.erasService.update(
      project.id,
      slug,
      dto,
      auditContextFromUser(user),
    );
  }

  @WorldAccess("author")
  @Post(":slug/shift")
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: "Move an era and its events",
    description:
      "Moves the era and every event in it by the same amount in one undoable change. The Loreum-History-Entry response header names the history entry that undoes it.",
  })
  async shift(
    @User() user: AuthUser,
    @Viewer() viewer: WorldViewer,
    @Param("slug") slug: string,
    @Body() dto: ShiftEraDto,
    @Res({ passthrough: true }) res: Response,
  ) {
    const { project } = viewer;
    const { era, events, historyEntryId } = await this.erasService.shift(
      project.id,
      slug,
      dto,
      auditContextFromUser(user),
    );
    setHistoryEntryHeader(res, historyEntryId);
    return { era, events };
  }

  @WorldAccess("author")
  @Delete(":slug")
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiOperation({ summary: "Delete an era" })
  async remove(
    @User() user: AuthUser,
    @Viewer() viewer: WorldViewer,
    @Param("slug") slug: string,
  ) {
    const { project } = viewer;
    return this.erasService.delete(
      project.id,
      slug,
      auditContextFromUser(user),
    );
  }
}
