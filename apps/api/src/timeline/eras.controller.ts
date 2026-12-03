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
import { ProjectsService } from "../projects/projects.service";
import { ErasService } from "./eras.service";
import { auditContextFromUser } from "../audit/audit.types";
import { CreateEraDto } from "./dto/create-era.dto";
import { UpdateEraDto } from "./dto/update-era.dto";
import { ShiftEraDto } from "./dto/shift-era.dto";

@ApiTags("Timeline")
@Controller("projects/:projectSlug/timeline/eras")
@UseGuards(ApiKeyAuthGuard)
@ApiCookieAuth("auth_token")
export class ErasController {
  constructor(
    private erasService: ErasService,
    private projectsService: ProjectsService,
  ) {}

  @Post()
  @ApiOperation({ summary: "Create an era" })
  async create(
    @Param("projectSlug") projectSlug: string,
    @User() user: AuthUser,
    @Body() dto: CreateEraDto,
  ) {
    const project = await this.projectsService.findBySlug(projectSlug, user.id);
    return this.erasService.create(project.id, dto, auditContextFromUser(user));
  }

  @Get()
  @ApiOperation({ summary: "List eras for a project" })
  async findAll(
    @Param("projectSlug") projectSlug: string,
    @User() user: AuthUser,
  ) {
    const project = await this.projectsService.findBySlug(projectSlug, user.id);
    return this.erasService.findAllByProject(project.id);
  }

  @Get(":slug")
  @ApiOperation({ summary: "Get an era by slug" })
  async findOne(
    @Param("projectSlug") projectSlug: string,
    @User() user: AuthUser,
    @Param("slug") slug: string,
  ) {
    const project = await this.projectsService.findBySlug(projectSlug, user.id);
    return this.erasService.findBySlug(project.id, slug);
  }

  @Patch(":slug")
  @ApiOperation({ summary: "Update an era" })
  async update(
    @Param("projectSlug") projectSlug: string,
    @User() user: AuthUser,
    @Param("slug") slug: string,
    @Body() dto: UpdateEraDto,
  ) {
    const project = await this.projectsService.findBySlug(projectSlug, user.id);
    return this.erasService.update(
      project.id,
      slug,
      dto,
      auditContextFromUser(user),
    );
  }

  @Post(":slug/shift")
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: "Move an era and its events",
    description:
      "Moves the era and every event in it by the same amount in one undoable change. The Loreum-History-Entry response header names the history entry that undoes it.",
  })
  async shift(
    @Param("projectSlug") projectSlug: string,
    @User() user: AuthUser,
    @Param("slug") slug: string,
    @Body() dto: ShiftEraDto,
    @Res({ passthrough: true }) res: Response,
  ) {
    const project = await this.projectsService.findBySlug(projectSlug, user.id);
    const { era, events, historyEntryId } = await this.erasService.shift(
      project.id,
      slug,
      dto,
      auditContextFromUser(user),
    );
    setHistoryEntryHeader(res, historyEntryId);
    return { era, events };
  }

  @Delete(":slug")
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiOperation({ summary: "Delete an era" })
  async remove(
    @Param("projectSlug") projectSlug: string,
    @User() user: AuthUser,
    @Param("slug") slug: string,
  ) {
    const project = await this.projectsService.findBySlug(projectSlug, user.id);
    return this.erasService.delete(
      project.id,
      slug,
      auditContextFromUser(user),
    );
  }
}
