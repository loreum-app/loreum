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
import { EntityTypesService } from "./entity-types.service";
import { auditContextFromUser } from "../audit/audit.types";
import { CreateEntityTypeDto } from "./dto/create-entity-type.dto";
import { UpdateEntityTypeDto } from "./dto/update-entity-type.dto";
import { DeleteEntityTypeQueryDto } from "./dto/delete-entity-type.dto";
import { Viewer, WorldAccess } from "../world-access/world-access.decorator";
import { WorldAccessGuard } from "../world-access/world-access.guard";
import type { WorldViewer } from "../world-access/world-viewer";

@ApiTags("Entity Types")
@Controller("projects/:projectSlug/entity-types")
@UseGuards(ApiKeyAuthGuard, WorldAccessGuard)
@ApiCookieAuth("auth_token")
export class EntityTypesController {
  constructor(private entityTypesService: EntityTypesService) {}

  @WorldAccess("author")
  @Post()
  @ApiOperation({ summary: "Create a new entity type" })
  async create(
    @User() user: AuthUser,
    @Viewer() viewer: WorldViewer,
    @Body() dto: CreateEntityTypeDto,
  ) {
    const { project } = viewer;
    return this.entityTypesService.create(
      project.id,
      dto,
      auditContextFromUser(user),
    );
  }

  @WorldAccess("read")
  @Get()
  @ApiOperation({ summary: "List entity types for a project" })
  async findAll(@Viewer() viewer: WorldViewer) {
    const { project } = viewer;
    return this.entityTypesService.findAllByProject(
      project.id,
      await viewer.visibility(),
    );
  }

  @WorldAccess("read")
  @Get(":slug")
  @ApiOperation({ summary: "Get an entity type by slug" })
  async findOne(@Viewer() viewer: WorldViewer, @Param("slug") slug: string) {
    const { project } = viewer;
    return this.entityTypesService.findBySlug(
      project.id,
      slug,
      await viewer.visibility(),
    );
  }

  // What a delete would remove counts hidden records: authors only.
  @WorldAccess("read-all")
  @Get(":slug/deletion-impact")
  @ApiOperation({
    summary: "What a cascade delete of this type's entities would remove",
  })
  async deletionImpact(
    @Viewer() viewer: WorldViewer,
    @Param("slug") slug: string,
  ) {
    const { project } = viewer;
    return this.entityTypesService.deletionImpact(project.id, slug);
  }

  @WorldAccess("author")
  @Patch(":slug")
  @ApiOperation({ summary: "Update an entity type" })
  async update(
    @User() user: AuthUser,
    @Viewer() viewer: WorldViewer,
    @Param("slug") slug: string,
    @Body() dto: UpdateEntityTypeDto,
  ) {
    const { project } = viewer;
    return this.entityTypesService.update(
      project.id,
      slug,
      dto,
      auditContextFromUser(user),
    );
  }

  @WorldAccess("author")
  @Delete(":slug")
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiOperation({
    summary:
      "Delete an entity type. If it still has entities, say what happens to them.",
  })
  async remove(
    @User() user: AuthUser,
    @Viewer() viewer: WorldViewer,
    @Param("slug") slug: string,
    @Query() query: DeleteEntityTypeQueryDto,
  ) {
    const { project } = viewer;
    return this.entityTypesService.delete(
      project.id,
      slug,
      query,
      auditContextFromUser(user),
    );
  }
}
