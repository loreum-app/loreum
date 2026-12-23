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
} from "@nestjs/common";
import { ApiTags, ApiOperation, ApiCookieAuth } from "@nestjs/swagger";
import { ApiKeyAuthGuard } from "../auth/guards/api-key-auth.guard";
import { User } from "../auth/decorators/user.decorator";
import { AuthUser } from "../auth/types/jwt.types";
import { TagsService } from "./tags.service";
import { auditContextFromUser } from "../audit/audit.types";
import { CreateTagDto } from "./dto/create-tag.dto";
import { UpdateTagDto } from "./dto/update-tag.dto";
import { Viewer, WorldAccess } from "../world-access/world-access.decorator";
import { WorldAccessGuard } from "../world-access/world-access.guard";
import type { WorldViewer } from "../world-access/world-viewer";

@ApiTags("Tags")
@Controller("projects/:projectSlug/tags")
@UseGuards(ApiKeyAuthGuard, WorldAccessGuard)
@ApiCookieAuth("auth_token")
export class TagsController {
  constructor(private tagsService: TagsService) {}

  @WorldAccess("author")
  @Post()
  @ApiOperation({ summary: "Create a new tag" })
  async create(
    @User() user: AuthUser,
    @Viewer() viewer: WorldViewer,
    @Body() dto: CreateTagDto,
  ) {
    const { project } = viewer;
    return this.tagsService.create(project.id, dto, auditContextFromUser(user));
  }

  @WorldAccess("read")
  @Get()
  @ApiOperation({ summary: "List tags for a project" })
  async findAll(@Viewer() viewer: WorldViewer) {
    const { project } = viewer;
    return this.tagsService.findAllByProject(
      project.id,
      await viewer.visibility(),
    );
  }

  @WorldAccess("read")
  @Get(":name")
  @ApiOperation({ summary: "Get a tag by name" })
  async findOne(@Viewer() viewer: WorldViewer, @Param("name") name: string) {
    const { project } = viewer;
    return this.tagsService.findByName(
      project.id,
      name,
      await viewer.visibility(),
    );
  }

  @WorldAccess("author")
  @Patch(":name")
  @ApiOperation({ summary: "Update a tag" })
  async update(
    @User() user: AuthUser,
    @Viewer() viewer: WorldViewer,
    @Param("name") name: string,
    @Body() dto: UpdateTagDto,
  ) {
    const { project } = viewer;
    return this.tagsService.update(
      project.id,
      name,
      dto,
      auditContextFromUser(user),
    );
  }

  @WorldAccess("author")
  @Delete(":name")
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiOperation({ summary: "Delete a tag" })
  async remove(
    @User() user: AuthUser,
    @Viewer() viewer: WorldViewer,
    @Param("name") name: string,
  ) {
    const { project } = viewer;
    return this.tagsService.delete(
      project.id,
      name,
      auditContextFromUser(user),
    );
  }
}
