import {
  Controller,
  Get,
  Post,
  Patch,
  Delete,
  Body,
  Param,
  Query,
  UseGuards,
  HttpCode,
  HttpStatus,
} from "@nestjs/common";
import { ApiTags, ApiOperation, ApiCookieAuth } from "@nestjs/swagger";
import { ApiKeyAuthGuard } from "../auth/guards/api-key-auth.guard";
import { User } from "../auth/decorators/user.decorator";
import { AuthUser } from "../auth/types/jwt.types";
import { RelationshipsService } from "./relationships.service";
import { auditContextFromUser } from "../audit/audit.types";
import { CreateRelationshipDto } from "./dto/create-relationship.dto";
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
  ) {
    const { project } = viewer;
    return this.relationshipsService.create(
      project.id,
      dto,
      auditContextFromUser(user),
    );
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
