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
import {
  AddGalleryImageDto,
  GalleryEntryChangeDto,
  ReorderGalleryDto,
} from "./dto/gallery.dto";
import { GalleryService } from "./gallery.service";
import { PrismaService } from "../prisma/prisma.service";
import { assertPlayerGalleryEdit } from "../world-access/player-edits";
import { Viewer, WorldAccess } from "../world-access/world-access.decorator";
import { WorldAccessGuard } from "../world-access/world-access.guard";
import type { WorldViewer } from "../world-access/world-viewer";

/** Every route answers with the whole gallery, in display order. */
@ApiTags("Entity galleries")
@Controller("projects/:projectSlug/entities/:slug/images")
@UseGuards(ApiKeyAuthGuard, WorldAccessGuard)
@ApiCookieAuth("auth_token")
export class GalleryController {
  constructor(
    private gallery: GalleryService,
    private prisma: PrismaService,
  ) {}

  @WorldAccess("read")
  @Get()
  @ApiOperation({ summary: "List an entity's gallery" })
  async list(
    @Param("slug") slug: string,
    @Viewer() viewer: WorldViewer,
  ): Promise<GalleryImage[]> {
    const { project } = viewer;
    return this.gallery.list(project.id, slug, await viewer.visibility());
  }

  @WorldAccess("write")
  @Post()
  @ApiOperation({ summary: "Add an uploaded image to an entity's gallery" })
  async add(
    @Param("slug") slug: string,
    @User() user: AuthUser,
    @Viewer() viewer: WorldViewer,
    @Body() dto: AddGalleryImageDto,
  ): Promise<GalleryImage[]> {
    const { project } = viewer;
    await assertPlayerGalleryEdit(this.prisma, viewer, slug);
    return this.gallery.add(
      project.id,
      slug,
      dto,
      auditContextFromUser(user),
      viewer.role === "PLAYER" ? user.id : null,
    );
  }

  @WorldAccess("write")
  @Put("order")
  @ApiOperation({ summary: "Reorder an entity's gallery" })
  async reorder(
    @Param("slug") slug: string,
    @User() user: AuthUser,
    @Viewer() viewer: WorldViewer,
    @Body() dto: ReorderGalleryDto,
  ): Promise<GalleryImage[]> {
    const { project } = viewer;
    await assertPlayerGalleryEdit(this.prisma, viewer, slug);
    return this.gallery.reorder(
      project.id,
      slug,
      dto.imageIds,
      auditContextFromUser(user),
    );
  }

  @WorldAccess("write")
  @Patch(":imageId")
  @ApiOperation({
    summary:
      "Change a gallery image's label, caption, or crop, or make it the profile image",
  })
  async update(
    @Param("slug") slug: string,
    @Param("imageId") imageId: string,
    @User() user: AuthUser,
    @Viewer() viewer: WorldViewer,
    @Body() dto: GalleryEntryChangeDto,
  ): Promise<GalleryImage[]> {
    const { project } = viewer;
    await assertPlayerGalleryEdit(this.prisma, viewer, slug);
    return this.gallery.update(
      project.id,
      slug,
      imageId,
      dto,
      auditContextFromUser(user),
    );
  }

  @WorldAccess("write")
  @Delete(":imageId")
  @ApiOperation({ summary: "Remove an image from an entity's gallery" })
  async remove(
    @Param("slug") slug: string,
    @Param("imageId") imageId: string,
    @User() user: AuthUser,
    @Viewer() viewer: WorldViewer,
  ): Promise<GalleryImage[]> {
    const { project } = viewer;
    await assertPlayerGalleryEdit(this.prisma, viewer, slug);
    return this.gallery.remove(
      project.id,
      slug,
      imageId,
      auditContextFromUser(user),
    );
  }
}
