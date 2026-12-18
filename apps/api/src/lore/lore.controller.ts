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
import { LoreService } from "./lore.service";
import { auditContextFromUser } from "../audit/audit.types";
import { CreateLoreArticleDto } from "./dto/create-lore-article.dto";
import { UpdateLoreArticleDto } from "./dto/update-lore-article.dto";
import { Viewer, WorldAccess } from "../world-access/world-access.decorator";
import { WorldAccessGuard } from "../world-access/world-access.guard";
import type { WorldViewer } from "../world-access/world-viewer";

@ApiTags("Lore")
@Controller("projects/:projectSlug/lore")
@UseGuards(ApiKeyAuthGuard, WorldAccessGuard)
@ApiCookieAuth("auth_token")
export class LoreController {
  constructor(private loreService: LoreService) {}

  @WorldAccess("author")
  @Post()
  @ApiOperation({ summary: "Create a lore article" })
  async create(
    @User() user: AuthUser,
    @Viewer() viewer: WorldViewer,
    @Body() dto: CreateLoreArticleDto,
  ) {
    const { project } = viewer;
    return this.loreService.create(project.id, dto, auditContextFromUser(user));
  }

  @WorldAccess("read")
  @Get()
  @ApiOperation({ summary: "List lore articles for a project" })
  async findAll(
    @Viewer() viewer: WorldViewer,
    @Query("q") q?: string,
    @Query("category") category?: string,
    @Query("entity") entity?: string,
  ) {
    const { project } = viewer;
    return this.loreService.findAllByProject(
      project.id,
      { q, category, entity },
      await viewer.visibility(),
    );
  }

  @WorldAccess("read")
  @Get(":slug")
  @ApiOperation({ summary: "Get a lore article by slug" })
  async findOne(@Viewer() viewer: WorldViewer, @Param("slug") slug: string) {
    const { project } = viewer;
    return this.loreService.findBySlug(project.id, slug);
  }

  @WorldAccess("author")
  @Patch(":slug")
  @ApiOperation({ summary: "Update a lore article" })
  async update(
    @User() user: AuthUser,
    @Viewer() viewer: WorldViewer,
    @Param("slug") slug: string,
    @Body() dto: UpdateLoreArticleDto,
  ) {
    const { project } = viewer;
    return this.loreService.update(
      project.id,
      slug,
      dto,
      auditContextFromUser(user),
    );
  }

  @WorldAccess("author")
  @Delete(":slug")
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiOperation({ summary: "Delete a lore article" })
  async remove(
    @User() user: AuthUser,
    @Viewer() viewer: WorldViewer,
    @Param("slug") slug: string,
  ) {
    const { project } = viewer;
    return this.loreService.delete(
      project.id,
      slug,
      auditContextFromUser(user),
    );
  }
}
