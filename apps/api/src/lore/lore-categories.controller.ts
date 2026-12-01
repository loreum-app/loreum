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
import { ProjectsService } from "../projects/projects.service";
import { auditContextFromUser } from "../audit/audit.types";
import { LoreCategoriesService } from "./lore-categories.service";
import {
  CreateLoreCategoryDto,
  ReorderLoreCategoriesDto,
  UpdateLoreCategoryDto,
} from "./dto/lore-category.dto";

// A separate path from /lore: "categories" could be an article slug there.
@ApiTags("Lore")
@Controller("projects/:projectSlug/lore-categories")
@UseGuards(ApiKeyAuthGuard)
@ApiCookieAuth("auth_token")
export class LoreCategoriesController {
  constructor(
    private categories: LoreCategoriesService,
    private projectsService: ProjectsService,
  ) {}

  @Get()
  @ApiOperation({ summary: "List lore categories in display order" })
  async list(
    @Param("projectSlug") projectSlug: string,
    @User() user: AuthUser,
  ) {
    const project = await this.projectsService.findBySlug(projectSlug, user.id);
    return this.categories.list(project.id);
  }

  @Post()
  @ApiOperation({ summary: "Create a lore category at the end of the order" })
  async create(
    @Param("projectSlug") projectSlug: string,
    @User() user: AuthUser,
    @Body() dto: CreateLoreCategoryDto,
  ) {
    const project = await this.projectsService.findBySlug(projectSlug, user.id);
    return this.categories.create(
      project.id,
      dto.name,
      auditContextFromUser(user),
    );
  }

  @Put("order")
  @ApiOperation({ summary: "Reorder lore categories" })
  async reorder(
    @Param("projectSlug") projectSlug: string,
    @User() user: AuthUser,
    @Body() dto: ReorderLoreCategoriesDto,
  ) {
    const project = await this.projectsService.findBySlug(projectSlug, user.id);
    return this.categories.reorder(
      project.id,
      dto.categoryIds,
      auditContextFromUser(user),
    );
  }

  @Patch(":id")
  @ApiOperation({ summary: "Rename a lore category" })
  async rename(
    @Param("projectSlug") projectSlug: string,
    @User() user: AuthUser,
    @Param("id") id: string,
    @Body() dto: UpdateLoreCategoryDto,
  ) {
    const project = await this.projectsService.findBySlug(projectSlug, user.id);
    return this.categories.rename(
      project.id,
      id,
      dto.name,
      auditContextFromUser(user),
    );
  }

  @Delete(":id")
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiOperation({
    summary: "Delete a lore category; its articles become uncategorized",
  })
  async remove(
    @Param("projectSlug") projectSlug: string,
    @User() user: AuthUser,
    @Param("id") id: string,
  ) {
    const project = await this.projectsService.findBySlug(projectSlug, user.id);
    await this.categories.delete(project.id, id, auditContextFromUser(user));
  }
}
