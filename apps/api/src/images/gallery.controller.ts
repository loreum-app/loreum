import {
  Body,
  Controller,
  Delete,
  Get,
  Param,
  Patch,
  Post,
  Put,
  UseGuards,
} from "@nestjs/common";
import { ApiCookieAuth, ApiOperation, ApiTags } from "@nestjs/swagger";
import type { GalleryImage } from "@loreum/types";
import { ApiKeyAuthGuard } from "../auth/guards/api-key-auth.guard";
import { User } from "../auth/decorators/user.decorator";
import { AuthUser } from "../auth/types/jwt.types";
import { auditContextFromUser } from "../audit/audit.types";
import { ProjectsService } from "../projects/projects.service";
import {
  AddGalleryImageDto,
  GalleryEntryChangeDto,
  ReorderGalleryDto,
} from "./dto/gallery.dto";
import { GalleryService } from "./gallery.service";

/** Every route answers with the whole gallery, in display order. */
@ApiTags("Entity galleries")
@Controller("projects/:projectSlug/entities/:slug/images")
@UseGuards(ApiKeyAuthGuard)
@ApiCookieAuth("auth_token")
export class GalleryController {
  constructor(
    private gallery: GalleryService,
    private projects: ProjectsService,
  ) {}

  @Get()
  @ApiOperation({ summary: "List an entity's gallery" })
  async list(
    @Param("projectSlug") projectSlug: string,
    @Param("slug") slug: string,
    @User() user: AuthUser,
  ): Promise<GalleryImage[]> {
    const project = await this.projects.findBySlug(projectSlug, user.id);
    return this.gallery.list(project.id, slug);
  }

  @Post()
  @ApiOperation({ summary: "Add an uploaded image to an entity's gallery" })
  async add(
    @Param("projectSlug") projectSlug: string,
    @Param("slug") slug: string,
    @User() user: AuthUser,
    @Body() dto: AddGalleryImageDto,
  ): Promise<GalleryImage[]> {
    const project = await this.projects.findBySlug(projectSlug, user.id);
    return this.gallery.add(project.id, slug, dto, auditContextFromUser(user));
  }

  @Put("order")
  @ApiOperation({ summary: "Reorder an entity's gallery" })
  async reorder(
    @Param("projectSlug") projectSlug: string,
    @Param("slug") slug: string,
    @User() user: AuthUser,
    @Body() dto: ReorderGalleryDto,
  ): Promise<GalleryImage[]> {
    const project = await this.projects.findBySlug(projectSlug, user.id);
    return this.gallery.reorder(
      project.id,
      slug,
      dto.imageIds,
      auditContextFromUser(user),
    );
  }

  @Patch(":imageId")
  @ApiOperation({
    summary:
      "Change a gallery image's label, caption, or crop, or make it the profile image",
  })
  async update(
    @Param("projectSlug") projectSlug: string,
    @Param("slug") slug: string,
    @Param("imageId") imageId: string,
    @User() user: AuthUser,
    @Body() dto: GalleryEntryChangeDto,
  ): Promise<GalleryImage[]> {
    const project = await this.projects.findBySlug(projectSlug, user.id);
    return this.gallery.update(
      project.id,
      slug,
      imageId,
      dto,
      auditContextFromUser(user),
    );
  }

  @Delete(":imageId")
  @ApiOperation({ summary: "Remove an image from an entity's gallery" })
  async remove(
    @Param("projectSlug") projectSlug: string,
    @Param("slug") slug: string,
    @Param("imageId") imageId: string,
    @User() user: AuthUser,
  ): Promise<GalleryImage[]> {
    const project = await this.projects.findBySlug(projectSlug, user.id);
    return this.gallery.remove(
      project.id,
      slug,
      imageId,
      auditContextFromUser(user),
    );
  }
}
