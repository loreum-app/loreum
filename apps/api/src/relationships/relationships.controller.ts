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
  ParseEnumPipe,
} from "@nestjs/common";
import {
  ApiTags,
  ApiOperation,
  ApiCookieAuth,
  ApiQuery,
} from "@nestjs/swagger";
import { RELATIONSHIP_MEANINGS, type RelationshipMeaning } from "@loreum/types";
import { ApiKeyAuthGuard } from "../auth/guards/api-key-auth.guard";
import type { Response } from "express";
import { setHistoryEntryHeader } from "../audit/history-entry-header";
import { User } from "../auth/decorators/user.decorator";
import { AuthUser } from "../auth/types/jwt.types";
import { RelationshipsService } from "./relationships.service";
import { auditContextFromUser } from "../audit/audit.types";
import { CreateRelationshipDto } from "./dto/create-relationship.dto";
import { CreateLinkedEntityDto } from "./dto/create-linked-entity.dto";
import { UpdateRelationshipDto } from "./dto/update-relationship.dto";
import { Viewer, WorldAccess } from "../world-access/world-access.decorator";
import { WorldAccessGuard } from "../world-access/world-access.guard";
import type { WorldViewer } from "../world-access/world-viewer";

const MEANING_FILTERS = {
  any: "any",
  needs: "needs",
  strong_against: "strong_against",
} as const satisfies Record<
  RelationshipMeaning | "any",
  RelationshipMeaning | "any"
>;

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

  @WorldAccess("author")
  @Post("new-entity")
  @ApiOperation({
    summary:
      "Create an entity and its first relationship, as one history entry",
  })
  async createLinkedEntity(
    @User() user: AuthUser,
    @Viewer() { project }: WorldViewer,
    @Body() dto: CreateLinkedEntityDto,
    @Res({ passthrough: true }) res: Response,
  ) {
    const { entity, historyEntryId } =
      await this.relationshipsService.createLinkedEntity(
        project.id,
        dto,
        auditContextFromUser(user),
      );
    setHistoryEntryHeader(res, historyEntryId);
    return entity;
  }

  @WorldAccess("read")
  @Get()
  @ApiOperation({ summary: "List relationships for a project" })
  @ApiQuery({ name: "entity", required: false })
  @ApiQuery({
    name: "meaning",
    required: false,
    enum: ["any", ...RELATIONSHIP_MEANINGS],
    description: "Only relationships with this meaning, or with any",
  })
  async findAll(
    @Viewer() viewer: WorldViewer,
    @Query("entity") entity?: string,
    @Query("meaning", new ParseEnumPipe(MEANING_FILTERS, { optional: true }))
    meaning?: RelationshipMeaning | "any",
  ) {
    const { project } = viewer;
    return this.relationshipsService.findAllByProject(
      project.id,
      { entity, meaning },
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
