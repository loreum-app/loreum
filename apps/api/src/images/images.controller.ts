import { pipeline } from "stream/promises";
import {
  BadRequestException,
  Controller,
  Get,
  Logger,
  Post,
  Req,
  Res,
  UploadedFile,
  UseFilters,
  UseGuards,
  UseInterceptors,
} from "@nestjs/common";
import { FileInterceptor } from "@nestjs/platform-express";
import { Throttle } from "@nestjs/throttler";
import { THROTTLE_TIERS } from "../throttle/throttle-tiers";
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
import { AbuseMonitor } from "../observability/abuse-monitor";
import { MetricsService } from "../observability/metrics.service";
import { trackerOf } from "../common/utils/tracker";
import { untilClientLeaves } from "../common/utils/until-client-leaves";
import { RetryLaterFilter } from "../common/filters/retry-later.filter";
import { IMAGE_UPLOAD_LIMITS } from "./image-files";
import { ImageReadGuard, ImageRequest } from "./image-read.guard";
import { fileFor, ImagesService } from "./images.service";
import { VARIANT_WIDTHS, VariantWidth } from "./image-variants";
import { Viewer, WorldAccess } from "../world-access/world-access.decorator";
import { WorldAccessGuard } from "../world-access/world-access.guard";
import type { WorldViewer } from "../world-access/world-viewer";

// An image's picture never changes, but who may read it can: a public project
// can be made private. Browsers therefore keep an image only briefly and then
// revalidate with its ETag. ImageReadGuard checks access before the ETag is
// compared, so a revalidation of an image that is no longer readable gets a
// 404, not a 304. Shared caches (Cloudflare's edge) may keep a public image
// for a day: whenever an image stops being public (its world goes private,
// it leaves a public gallery, or it is deleted) EdgeCachePurger removes
// every URL of it from the edge.
const PUBLIC_CACHE = "public, max-age=300, s-maxage=86400, must-revalidate";
// Private images are kept out of shared caches. The answer depends on who
// asks, so caches that do store it must key it by the credentials.
const PRIVATE_CACHE = "private, max-age=300, must-revalidate";

/**
 * Refuses a request at any other spelling of an image's address than the one
 * EdgeCachePurger purges, such as one with a slash at the end, other letter
 * case, or an encoded letter: an edge cache keeps each spelling by itself.
 */
function assertCanonicalPath(url: string, imageId: string, res: Response) {
  if (url.split("?", 1)[0] === `/v1/images/${imageId}`) return;
  res.setHeader("Cache-Control", "no-store");
  throw new BadRequestException(
    "Write the image's address exactly as Loreum gives it.",
  );
}

/**
 * The width a request asks for, read from its raw query string, which must
 * be one of the forms EdgeCachePurger purges: none, or exactly `w=160`,
 * `w=640`, or `w=1600`. Any other form (`w=0640`, another parameter, a
 * repeat) would be a separate entry in an edge cache that a purge never
 * reaches, so it is refused, and the refusal is not cacheable.
 */
function canonicalWidth(url: string, res: Response): VariantWidth | undefined {
  const at = url.indexOf("?");
  if (at === -1) return undefined;
  const query = url.slice(at + 1);
  const width = CANONICAL_WIDTH_QUERIES.get(query);
  if (width === undefined) {
    res.setHeader("Cache-Control", "no-store");
    throw new BadRequestException(
      `The only query an image address takes is w=${VARIANT_WIDTHS.join(", w=")}.`,
    );
  }
  return width;
}

const CANONICAL_WIDTH_QUERIES = new Map<string, VariantWidth>(
  VARIANT_WIDTHS.map((width) => [`w=${width}`, width]),
);

@ApiTags("Images")
@UseFilters(RetryLaterFilter)
@Controller()
export class ImagesController {
  private readonly logger = new Logger(ImagesController.name);

  constructor(
    private images: ImagesService,
    private metrics: MetricsService,
    private abuse: AbuseMonitor,
  ) {}

  @WorldAccess("write")
  @Post("projects/:projectSlug/images")
  @UseGuards(ApiKeyAuthGuard, WorldAccessGuard)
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
      limits: IMAGE_UPLOAD_LIMITS,
    }),
  )
  upload(
    @User() user: AuthUser,
    @Viewer() viewer: WorldViewer,
    @UploadedFile() file: { buffer: Buffer; size: number } | undefined,
    @Res({ passthrough: true }) res: Response,
  ): Promise<UploadedImage> {
    return this.images.upload({ projectId: viewer.project.id }, user.id, file, {
      signal: untilClientLeaves(res),
      byPlayer: viewer.role === "PLAYER",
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
      limits: IMAGE_UPLOAD_LIMITS,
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
  @Throttle(THROTTLE_TIERS.images)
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
  async serve(@Req() request: ImageRequest, @Res() res: Response) {
    const image = request.image!;
    assertCanonicalPath(request.originalUrl, image.id, res);
    const file = fileFor(image, canonicalWidth(request.originalUrl, res));
    const etag = file.etag;
    res.setHeader(
      "Cache-Control",
      request.imageIsPublic ? PUBLIC_CACHE : PRIVATE_CACHE,
    );
    if (!request.imageIsPublic) res.setHeader("Vary", "Cookie, Authorization");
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
      this.metrics.imageBytes.inc(file.byteSize);
      void this.abuse.record("image_bytes", trackerOf(request), file.byteSize);
    } catch (err) {
      // Headers are sent; the client sees a truncated body and may retry.
      this.logger.warn(
        `Streaming image ${image.id} failed: ${(err as Error).message}`,
      );
    }
  }
}
