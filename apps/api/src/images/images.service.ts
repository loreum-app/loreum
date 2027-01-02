import { randomUUID } from "crypto";
import { Readable } from "stream";
import {
  BadRequestException,
  Inject,
  Injectable,
  Logger,
  NotFoundException,
  PayloadTooLargeException,
  UnsupportedMediaTypeException,
} from "@nestjs/common";
import type { ImageContentType, UploadedImage } from "@loreum/types";
import { PrismaService } from "../prisma/prisma.service";
import { AppConfig } from "../config/app.config";
import { EntitlementsService } from "../billing/entitlements.service";
import { Tx } from "../audit/record-snapshot";
import {
  detectImage,
  fileSha256,
  MAX_IMAGE_BYTES,
  MAX_WORLD_IMAGES,
  originalEtag,
  PLAYER_LOOSE_UPLOAD_BYTES,
  SWEEP_GRACE_MS,
} from "./image-files";
import { withoutMetadata } from "./image-metadata";
import { looksLikeSvg, rasterizeSvg } from "./svg-raster";
import { IMAGE_STORAGE, ImageStorage } from "./image-storage";
import {
  generateVariants,
  GeneratedVariant,
  MAX_IMAGE_PIXELS,
  storeVariants,
  VARIANT_CONTENT_TYPE,
  VariantWidth,
} from "./image-variants";

/**
 * Who an upload belongs to: a project, or the uploader's account for images
 * that are not part of any world (a profile avatar).
 */
export type ImageOwner = { projectId: string } | { accountOwnerId: string };

/** An image together with what deciding who may read it needs. */
export interface ServableImage {
  id: string;
  projectId: string | null;
  accountOwnerId: string | null;
  storageKey: string;
  contentType: string;
  byteSize: number;
  /** The resized copies that exist, in no particular order. */
  variants: { width: number; storageKey: string; byteSize: number }[];
  project: {
    ownerId: string;
    visibility: "PRIVATE" | "PUBLIC" | "UNLISTED";
  } | null;
  accountOwner: {
    profile: {
      published: boolean;
      avatarStyle: "NONE" | "INITIALS" | "IMAGE";
      avatarImageId: string | null;
    } | null;
  } | null;
}

/** The user whose session may always read the image. */
export function imageOwnerUserId(image: ServableImage): string | null {
  return image.project?.ownerId ?? image.accountOwnerId;
}

/**
 * Whether anyone may read the image without signing in: an image of a public
 * or unlisted project, or the avatar of a published profile. An account image
 * is public only while it is that avatar.
 */
export function isPubliclyReadable(image: ServableImage): boolean {
  if (image.project) return image.project.visibility !== "PRIVATE";
  const profile = image.accountOwner?.profile;
  return (
    !!profile?.published &&
    profile.avatarStyle === "IMAGE" &&
    profile.avatarImageId === image.id
  );
}

/** One stored file of an image, the original or a variant, as it is served. */
export interface ImageFile {
  storageKey: string;
  contentType: string;
  byteSize: number;
  /** Differs between an image's files, so caches never mix them up. */
  etag: string;
}

/**
 * The file that answers a request for `width`: the narrowest variant at
 * least that wide, otherwise the original, which is wider than every variant
 * it has. Without a width, the original.
 */
export function fileFor(
  image: ServableImage,
  width: VariantWidth | undefined,
): ImageFile {
  const variant =
    width === undefined
      ? undefined
      : image.variants
          .filter((v) => v.width >= width)
          .sort((a, b) => a.width - b.width)[0];
  if (variant) {
    return {
      storageKey: variant.storageKey,
      contentType: VARIANT_CONTENT_TYPE,
      byteSize: variant.byteSize,
      etag: `"${image.id}@w${variant.width}"`,
    };
  }
  return {
    storageKey: image.storageKey,
    contentType: image.contentType,
    byteSize: image.byteSize,
    etag: originalEtag(image),
  };
}

/**
 * Every object key (originals and variants) of a project's images, for the
 * transaction that deletes the project. The image rows are locked first
 * (FOR UPDATE). The variant backfill holds an image's row lock while it
 * writes that image's variants, so here either the backfill has committed
 * and its variants are listed, or it skips the locked image.
 */
export async function lockProjectImageObjectKeys(
  tx: Tx,
  projectId: string,
): Promise<string[]> {
  const images = await tx.$queryRaw<{ id: string; storageKey: string }[]>`
    SELECT "id", "storageKey" FROM "images" WHERE "projectId" = ${projectId} FOR UPDATE`;
  if (!images.length) return [];
  const variants = await tx.imageVariant.findMany({
    where: { imageId: { in: images.map((i) => i.id) } },
    select: { storageKey: true },
  });
  return [
    ...images.map((i) => i.storageKey),
    ...variants.map((v) => v.storageKey),
  ];
}

/**
 * Refuses a player's upload that would take their uploads to the world from
 * the last SWEEP_GRACE_MS that no gallery shows past
 * PLAYER_LOOSE_UPLOAD_BYTES. Call it after reserveImageStorage in the same
 * transaction: that takes the owner's storage lock, which makes each upload
 * wait for the one before it to commit, so its image is counted here.
 */
async function assertPlayerLooseUploadRoom(
  tx: Tx,
  projectId: string,
  uploadedById: string,
  byteSize: number,
): Promise<void> {
  const {
    _sum: { byteSize: loose },
  } = await tx.image.aggregate({
    where: {
      projectId,
      uploadedById,
      createdAt: { gte: new Date(Date.now() - SWEEP_GRACE_MS) },
      galleries: { none: {} },
    },
    _sum: { byteSize: true },
  });
  if ((loose ?? 0) + byteSize > PLAYER_LOOSE_UPLOAD_BYTES) {
    throw new PayloadTooLargeException(
      `Players can upload up to ${PLAYER_LOOSE_UPLOAD_BYTES / (1024 * 1024)} MB a day of pictures that aren't in a gallery. Add your pictures to your character's gallery, or try again tomorrow.`,
    );
  }
}

/**
 * Refuses an upload to a world that has as many images as it can, however
 * small they are: the sweep searches the world's texts for each unused one.
 */
async function assertImageCount(tx: Tx, projectId: string): Promise<void> {
  const count = await tx.image.count({ where: { projectId } });
  if (count < MAX_WORLD_IMAGES) return;
  throw new BadRequestException(
    `This world has ${MAX_WORLD_IMAGES.toLocaleString("en-US")} images. Delete some before you add more.`,
  );
}

@Injectable()
export class ImagesService {
  private readonly logger = new Logger(ImagesService.name);

  constructor(
    private prisma: PrismaService,
    private config: AppConfig,
    private entitlements: EntitlementsService,
    @Inject(IMAGE_STORAGE) private storage: ImageStorage,
  ) {}

  /**
   * Stores an uploaded file, without its metadata (see withoutMetadata), as
   * a new image of a project or an account. The type is detected from the
   * bytes; the client's declared content type is ignored. Each upload gets a
   * fresh, never-reused object key. A player's upload to a world is refused once
   * their recent uploads outside a gallery reach PLAYER_LOOSE_UPLOAD_BYTES.
   */
  async upload(
    owner: ImageOwner,
    uploadedById: string,
    file: { buffer: Buffer; size: number } | undefined,
    options: {
      /** For an SVG: lets the caller stop its render when the client leaves. */
      signal?: AbortSignal;
      /** Whether the uploader is a player of the world. */
      byPlayer?: boolean;
    } = {},
  ): Promise<UploadedImage> {
    if (!file?.buffer?.length) {
      throw new BadRequestException(
        'Attach the image as the multipart field "file".',
      );
    }
    if (file.size > MAX_IMAGE_BYTES) {
      throw new PayloadTooLargeException("Images can be at most 8 MB.");
    }
    let detected = detectImage(file.buffer);
    if (!detected && looksLikeSvg(file.buffer)) {
      // Kept as a PNG picture of the SVG; see rasterizeSvg.
      file = await rasterizeSvg(file.buffer, { signal: options.signal });
      detected = detectImage(file.buffer);
    }
    if (!detected) {
      throw new UnsupportedMediaTypeException(
        "Upload a PNG, JPEG, WebP, GIF, or SVG image.",
      );
    }
    if (detected.width * detected.height > MAX_IMAGE_PIXELS) {
      throw new PayloadTooLargeException(
        `Images can be at most ${MAX_IMAGE_PIXELS / 1_000_000} megapixels.`,
      );
    }

    // Resized before the transaction so the owner's storage lock is not held
    // while the CPU works.
    let original: Buffer;
    let variants: GeneratedVariant[];
    try {
      original = await withoutMetadata(file.buffer, detected.contentType);
      variants = await generateVariants(original, detected.width);
    } catch (err) {
      // The header parsed but the image data did not, e.g. a truncated file.
      this.logger.warn(
        `Could not read an uploaded image: ${(err as Error).message}`,
      );
      throw new UnsupportedMediaTypeException(
        "This image could not be read. It may be damaged or incomplete.",
      );
    }

    const storageKey =
      "projectId" in owner
        ? `${this.storage.keyPrefix}projects/${owner.projectId}/images/${randomUUID()}`
        : `${this.storage.keyPrefix}accounts/${owner.accountOwnerId}/images/${randomUUID()}`;
    const byteSize = original.byteLength;
    const written: string[] = [];

    let image;
    try {
      // The quota check, the object writes, and the row insert share one
      // transaction holding the owner's storage lock, so concurrent uploads
      // are counted one after another and nothing is written to storage for
      // an upload that does not fit. Only the original's bytes are counted;
      // see EntitlementsService.imageStorageUsed.
      image = await this.prisma.$transaction(
        async (tx) => {
          // Account images count toward the same per-account storage as
          // the images of the projects the account owns.
          const ownerId =
            "projectId" in owner
              ? (
                  await tx.project.findUniqueOrThrow({
                    where: { id: owner.projectId },
                    select: { ownerId: true },
                  })
                ).ownerId
              : owner.accountOwnerId;
          if ("projectId" in owner) {
            await this.entitlements.assertProjectWritable(tx, owner.projectId);
          }
          await this.entitlements.reserveImageStorage(tx, ownerId, byteSize);
          if ("projectId" in owner) await assertImageCount(tx, owner.projectId);
          if ("projectId" in owner && options.byPlayer) {
            await assertPlayerLooseUploadRoom(
              tx,
              owner.projectId,
              uploadedById,
              byteSize,
            );
          }
          written.push(storageKey);
          await this.storage.put(storageKey, original, detected.contentType);
          const variantRows = await storeVariants(
            this.storage,
            storageKey,
            variants,
            written,
          );
          return tx.image.create({
            data: {
              ...owner,
              storageKey,
              contentType: detected.contentType,
              byteSize,
              sha256: fileSha256(original),
              width: detected.width,
              height: detected.height,
              uploadedById,
              variantsGeneratedAt: new Date(),
              metadataRemovedAt: new Date(),
              variants: { create: variantRows },
            },
          });
        },
        // An 8 MB write to storage happens inside; allow for a slow link.
        { maxWait: 10_000, timeout: 60_000 },
      );
    } catch (err) {
      // Without its row nothing can reach or later delete the objects.
      await this.deleteObjects(written);
      throw err;
    }

    return {
      id: image.id,
      url: this.config.imageUrl(image.id),
      width: image.width,
      height: image.height,
      contentType: image.contentType as ImageContentType,
      byteSize: image.byteSize,
    };
  }

  async findServable(imageId: string): Promise<ServableImage | null> {
    return this.prisma.image.findUnique({
      where: { id: imageId },
      select: {
        id: true,
        projectId: true,
        accountOwnerId: true,
        storageKey: true,
        contentType: true,
        byteSize: true,
        variants: { select: { width: true, storageKey: true, byteSize: true } },
        project: { select: { ownerId: true, visibility: true } },
        accountOwner: {
          select: {
            profile: {
              select: {
                published: true,
                avatarStyle: true,
                avatarImageId: true,
              },
            },
          },
        },
      },
    });
  }

  /**
   * The bytes of an original or variant. A row whose object is missing is
   * reported as not found.
   */
  async open(
    image: Pick<ServableImage, "id">,
    file: Pick<ImageFile, "storageKey">,
  ): Promise<Readable> {
    const body = await this.storage.get(file.storageKey);
    if (!body) {
      this.logger.error(
        `Image ${image.id} has no object at ${file.storageKey} in storage`,
      );
      throw new NotFoundException("Image not found");
    }
    return body;
  }

  /**
   * A signed link that downloads one stored file for `expiresInSeconds`, for
   * a project export. Whoever holds it can download the file, so callers
   * must not log it.
   */
  downloadUrl(storageKey: string, expiresInSeconds: number): Promise<string> {
    return this.storage.signedGetUrl(storageKey, expiresInSeconds);
  }

  /**
   * Deletes stored objects whose rows are already gone, logging rather than
   * throwing: the rows were the source of truth, and an object left behind
   * only costs storage.
   */
  async deleteObjects(storageKeys: string[]): Promise<void> {
    for (const key of storageKeys) {
      try {
        await this.storage.delete(key);
      } catch (err) {
        this.logger.error(
          `Could not delete image object ${key}: ${(err as Error).message}`,
        );
      }
    }
  }
}
