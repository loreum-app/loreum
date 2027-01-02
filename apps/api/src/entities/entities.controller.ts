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
import type { EntityType } from "../../generated/prisma/client";
import { EntitiesService } from "./entities.service";
import { EntityTypeFilterPipe } from "./entity-type-filter.pipe";
import { PrismaService } from "../prisma/prisma.service";
import {
  playerEntityUpdate,
  playerNameRefusal,
} from "../world-access/player-edits";
import { auditContextFromUser } from "../audit/audit.types";
import { setHistoryEntryHeader } from "../audit/history-entry-header";
import { PlayerRenames } from "../world-access/player-renames";
import { CreateEntityDto } from "./dto/create-entity.dto";
import { UpdateEntityDto } from "./dto/update-entity.dto";
import { Viewer, WorldAccess } from "../world-access/world-access.decorator";
import { WorldAccessGuard } from "../world-access/world-access.guard";
import { offsetOf } from "../common/utils/offset";
import type { WorldViewer } from "../world-access/world-viewer";

@ApiTags("Entities")
@Controller("projects/:projectSlug/entities")
@UseGuards(ApiKeyAuthGuard, WorldAccessGuard)
@ApiCookieAuth("auth_token")
export class EntitiesController {
  constructor(
    private entitiesService: EntitiesService,
    private prisma: PrismaService,
    private playerRenames: PlayerRenames,
  ) {}

  @WorldAccess("author")
  @Post()
  @ApiOperation({ summary: "Create a new entity" })
  async create(
    @User() user: AuthUser,
    @Viewer() viewer: WorldViewer,
    @Body() dto: CreateEntityDto,
  ) {
    const { project } = viewer;
    return this.entitiesService.create(
      project.id,
      dto,
      auditContextFromUser(user),
    );
  }

  @WorldAccess("read")
  @Get()
  @ApiOperation({ summary: "List entities for a project" })
  async findAll(
    @Viewer() viewer: WorldViewer,
    @Query("type", EntityTypeFilterPipe) type?: EntityType,
    @Query("q") q?: string,
    @Query("itemType") itemType?: string,
    @Query("kind") kind?: string,
  ) {
    const { project } = viewer;
    return this.entitiesService.findAllByProject(
      project.id,
      { type, q, itemType, kind },
      await viewer.visibility(),
    );
  }

  @WorldAccess("read")
  @Get(":slug")
  @ApiOperation({ summary: "Get an entity with all connected data" })
  async findOne(@Viewer() viewer: WorldViewer, @Param("slug") slug: string) {
    const { project } = viewer;
    return this.entitiesService.findBySlugWithHub(
      project.id,
      slug,
      await viewer.visibility(),
    );
  }

  @WorldAccess("read")
  @Get(":slug/species-characters")
  @ApiOperation({ summary: "List the characters whose species is this entity" })
  async speciesCharacters(
    @Viewer() viewer: WorldViewer,
    @Param("slug") slug: string,
    @Query("offset") offset?: string,
  ) {
    return this.entitiesService.speciesCharacters(
      viewer.project.id,
      slug,
      await viewer.visibility(),
      offsetOf(offset),
    );
  }

  @WorldAccess("write")
  @Patch(":slug")
  @ApiOperation({ summary: "Update an entity" })
  async update(
    @User() user: AuthUser,
    @Viewer() viewer: WorldViewer,
    @Param("slug") slug: string,
    @Body() dto: UpdateEntityDto,
    @Res({ passthrough: true }) res: Response,
  ) {
    const { project } = viewer;
    const audit = auditContextFromUser(user);
    if (viewer.role === "PLAYER") {
      // A player changes only their own character, and only some fields;
      // links and the result follow their visibility.
      return this.playerRenames.guard(viewer, slug, { ...dto }, async () => {
        const changes = await playerEntityUpdate(this.prisma, viewer, slug, {
          ...dto,
        });
        return this.entitiesService
          .update(project.id, slug, changes, audit, await viewer.visibility())
          .catch(playerNameRefusal(changes));
      });
    }
    const { relabels, relabelsFromGender, ...changes } = dto;
    // Null, like an omitted list, means no relabels: a plain update.
    if (relabels != null) {
      return this.entitiesService.updateWithRelabels(
        project.id,
        slug,
        { ...changes, relabels, relabelsFromGender },
        audit,
      );
    }
    const { entity, historyEntryId } =
      await this.entitiesService.updateWithEntry(
        project.id,
        slug,
        changes,
        audit,
        await viewer.visibility(),
      );
    setHistoryEntryHeader(res, historyEntryId);
    return entity;
  }

  @WorldAccess("author")
  @Delete(":slug")
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiOperation({ summary: "Delete an entity" })
  async remove(
    @User() user: AuthUser,
    @Viewer() viewer: WorldViewer,
    @Param("slug") slug: string,
  ) {
    const { project } = viewer;
    return this.entitiesService.delete(
      project.id,
      slug,
      auditContextFromUser(user),
    );
  }
}
