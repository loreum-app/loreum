import { pipeline } from "stream/promises";
import {
  BadRequestException,
  Controller,
  Get,
  Logger,
  Param,
  Post,
  Query,
  Req,
  Res,
  UploadedFile,
  UseFilters,
  UseGuards,
  UseInterceptors,
} from "@nestjs/common";
import { FileInterceptor } from "@nestjs/platform-express";
import { Throttle } from "@nestjs/throttler";
import {
  ApiBody,
  ApiConsumes,
  ApiCookieAuth,
  ApiOperation,
  ApiQuery,
  ApiTags,
} from "@nestjs/swagger";
import { Response } from "express";
import type { UploadedImage } from "@loreum/types";
import { ApiKeyAuthGuard } from "../auth/guards/api-key-auth.guard";
import { JwtAuthGuard } from "../auth/guards/jwt-auth.guard";
import { User } from "../auth/decorators/user.decorator";
import { AuthUser } from "../auth/types/jwt.types";
import { ProjectsService } from "../projects/projects.service";
import { RetryLaterFilter } from "../common/filters/retry-later.filter";
import { MAX_IMAGE_BYTES } from "./image-files";
import { ImageReadGuard, ImageRequest } from "./image-read.guard";
import { fileFor, ImagesService } from "./images.service";
import { isVariantWidth, VARIANT_WIDTHS, VariantWidth } from "./image-variants";

// An image's bytes never change, but who may read it can: a public project
// can be made private. Caches therefore keep an image only briefly and then
// revalidate with its ETag. ImageReadGuard checks access before the ETag is
// compared, so a revalidation of an image that is no longer readable gets a
// 404, not a 304. The cost is a small conditional request per image every
// five minutes; after a project goes private or a profile is unpublished,
// copies already held by a browser or CDN can still be shown for up to that
// long.
const PUBLIC_CACHE = "public, max-age=300, must-revalidate";
// Private images stay out of shared caches.
const PRIVATE_CACHE = "private, max-age=300, must-revalidate";

/** The `w` query parameter: absent, or one of VARIANT_WIDTHS. */
function parseWidth(w: unknown): VariantWidth | undefined {
  if (w === undefined) return undefined;
  const width = typeof w === "string" && /^\d+$/.test(w) ? Number(w) : NaN;
  if (!isVariantWidth(width)) {
    throw new BadRequestException(
      `w must be one of ${VARIANT_WIDTHS.join(", ")}.`,
    );
  }
  return width;
}

/**
 * An AbortSignal that fires when the client goes away before the response
 * is sent, so work done only for that response can stop.
 */
function untilClientLeaves(res: Response): AbortSignal {
  const controller = new AbortController();
  res.on("close", () => {
    if (!res.writableFinished) controller.abort();
  });
  return controller.signal;
}

@ApiTags("Images")
@UseFilters(RetryLaterFilter)
@Controller()
export class ImagesController {
  private readonly logger = new Logger(ImagesController.name);

  constructor(
    private images: ImagesService,
    private projects: ProjectsService,
  ) {}

  @Post("projects/:projectSlug/images")
  @UseGuards(ApiKeyAuthGuard)
  @ApiCookieAuth("auth_token")
  @ApiConsumes("multipart/form-data")
  @ApiBody({
    schema: {
      type: "object",
      properties: { file: { type: "string", format: "binary" } },
    },
  })
  @ApiOperation({
    summary: "Upload a PNG, JPEG, WebP, GIF, or SVG image (at most 8 MB)",
  })
  // Multer's own limit stops reading at the cap, so an oversized upload is
  // refused (413) without being held in memory.
  @UseInterceptors(
    FileInterceptor("file", {
      limits: { fileSize: MAX_IMAGE_BYTES, files: 1 },
    }),
  )
  async upload(
    @Param("projectSlug") projectSlug: string,
    @User() user: AuthUser,
    @UploadedFile() file: { buffer: Buffer; size: number } | undefined,
    @Res({ passthrough: true }) res: Response,
  ): Promise<UploadedImage> {
    const project = await this.projects.findBySlug(projectSlug, user.id);
    return this.images.upload({ projectId: project.id }, user.id, file, {
      signal: untilClientLeaves(res),
    });
  }

  @Post("me/images")
  // Session only: a project API key must not add images to its owner's
  // account.
  @UseGuards(JwtAuthGuard)
  @ApiCookieAuth("auth_token")
  @ApiConsumes("multipart/form-data")
  @ApiBody({
    schema: {
      type: "object",
      properties: { file: { type: "string", format: "binary" } },
    },
  })
  @ApiOperation({
    summary:
      "Upload a PNG, JPEG, WebP, GIF, or SVG image (at most 8 MB) to your account, such as a profile avatar",
  })
  @UseInterceptors(
    FileInterceptor("file", {
      limits: { fileSize: MAX_IMAGE_BYTES, files: 1 },
    }),
  )
  uploadToAccount(
    @User() user: AuthUser,
    @UploadedFile() file: { buffer: Buffer; size: number } | undefined,
    @Res({ passthrough: true }) res: Response,
  ): Promise<UploadedImage> {
    return this.images.upload({ accountOwnerId: user.id }, user.id, file, {
      signal: untilClientLeaves(res),
    });
  }

  @Get("images/:imageId")
  @UseGuards(ImageReadGuard)
  // A page can show dozens of images, so the per-IP limit is higher here.
  @Throttle({
    short: { limit: 60, ttl: 1000 },
    medium: { limit: 300, ttl: 10000 },
    long: { limit: 1200, ttl: 60000 },
  })
  @ApiQuery({
    name: "w",
    required: false,
    enum: [...VARIANT_WIDTHS],
    description:
      "Width wanted, in pixels. The answer is the narrowest stored WebP copy at least that wide, or the original when none is (the original is never upscaled). Without w, the original.",
  })
  @ApiOperation({
    summary:
      "Image bytes. Public and unlisted projects, and published profile avatars: no auth. Private projects: the owner's session or a project API key. Other account images: the owner's session.",
  })
  async serve(
    @Req() request: ImageRequest,
    @Res() res: Response,
    @Query("w") w: unknown,
  ) {
    const image = request.image!;
    const file = fileFor(image, parseWidth(w));
    const etag = file.etag;
    res.setHeader(
      "Cache-Control",
      request.imageIsPublic ? PUBLIC_CACHE : PRIVATE_CACHE,
    );
    res.setHeader("ETag", etag);
    // Helmet's default (same-origin) would stop the web app, which runs on
    // another origin, from displaying the image.
    res.setHeader("Cross-Origin-Resource-Policy", "cross-origin");

    if (request.headers["if-none-match"] === etag) {
      res.status(304).end();
      return;
    }

    const body = await this.images.open(image, file);
    res.setHeader("Content-Type", file.contentType);
    res.setHeader("Content-Length", String(file.byteSize));
    res.setHeader("Content-Disposition", "inline");
    try {
      await pipeline(body, res);
    } catch (err) {
      // Headers are sent; the client sees a truncated body and may retry.
      this.logger.warn(
        `Streaming image ${image.id} failed: ${(err as Error).message}`,
      );
    }
  }
}
