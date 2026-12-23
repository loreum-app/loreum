import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  Patch,
  Post,
  Put,
  UseGuards,
} from "@nestjs/common";
import { ApiCookieAuth, ApiOperation, ApiTags } from "@nestjs/swagger";
import { ApiKeyAuthGuard } from "../auth/guards/api-key-auth.guard";
import { User } from "../auth/decorators/user.decorator";
import { AuthUser } from "../auth/types/jwt.types";
import { auditContextFromUser } from "../audit/audit.types";
import { LoreCategoriesService } from "./lore-categories.service";
import {
  CreateLoreCategoryDto,
  ReorderLoreCategoriesDto,
  UpdateLoreCategoryDto,
} from "./dto/lore-category.dto";
import { Viewer, WorldAccess } from "../world-access/world-access.decorator";
import { WorldAccessGuard } from "../world-access/world-access.guard";
import type { WorldViewer } from "../world-access/world-viewer";

// A separate path from /lore: "categories" could be an article slug there.
@ApiTags("Lore")
@Controller("projects/:projectSlug/lore-categories")
@UseGuards(ApiKeyAuthGuard, WorldAccessGuard)
@ApiCookieAuth("auth_token")
export class LoreCategoriesController {
  constructor(private categories: LoreCategoriesService) {}

  @WorldAccess("read")
  @Get()
  @ApiOperation({ summary: "List lore categories in display order" })
  async list(@Viewer() viewer: WorldViewer) {
    const { project } = viewer;
    return this.categories.list(project.id, await viewer.visibility());
  }

  @WorldAccess("author")
  @Post()
  @ApiOperation({ summary: "Create a lore category at the end of the order" })
  async create(
    @User() user: AuthUser,
    @Viewer() viewer: WorldViewer,
    @Body() dto: CreateLoreCategoryDto,
  ) {
    const { project } = viewer;
    return this.categories.create(
      project.id,
      dto.name,
      auditContextFromUser(user),
    );
  }

  @WorldAccess("author")
  @Put("order")
  @ApiOperation({ summary: "Reorder lore categories" })
  async reorder(
    @User() user: AuthUser,
    @Viewer() viewer: WorldViewer,
    @Body() dto: ReorderLoreCategoriesDto,
  ) {
    const { project } = viewer;
    return this.categories.reorder(
      project.id,
      dto.categoryIds,
      auditContextFromUser(user),
    );
  }

  @WorldAccess("author")
  @Patch(":id")
  @ApiOperation({ summary: "Rename a lore category" })
  async rename(
    @User() user: AuthUser,
    @Viewer() viewer: WorldViewer,
    @Param("id") id: string,
    @Body() dto: UpdateLoreCategoryDto,
  ) {
    const { project } = viewer;
    return this.categories.rename(
      project.id,
      id,
      dto.name,
      auditContextFromUser(user),
    );
  }

  @WorldAccess("author")
  @Delete(":id")
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiOperation({
    summary: "Delete a lore category; its articles become uncategorized",
  })
  async remove(
    @User() user: AuthUser,
    @Viewer() viewer: WorldViewer,
    @Param("id") id: string,
  ) {
    const { project } = viewer;
    await this.categories.delete(project.id, id, auditContextFromUser(user));
  }
}
