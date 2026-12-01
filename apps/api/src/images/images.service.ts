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
import { detectImage, MAX_IMAGE_BYTES } from "./image-files";
import { IMAGE_STORAGE, ImageStorage } from "./image-storage";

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
   * Stores an uploaded file as a new image of a project or an account. The type is
   * detected from the bytes; the client's declared content type is ignored.
   * Each upload gets a fresh, never-reused object key, so the bytes behind an
   * image id never change.
   */
  async upload(
    owner: ImageOwner,
    uploadedById: string,
    file: { buffer: Buffer; size: number } | undefined,
  ): Promise<UploadedImage> {
    if (!file?.buffer?.length) {
      throw new BadRequestException(
        'Attach the image as the multipart field "file".',
      );
    }
    if (file.size > MAX_IMAGE_BYTES) {
      throw new PayloadTooLargeException("Images can be at most 8 MB.");
    }
    const detected = detectImage(file.buffer);
    if (!detected) {
      throw new UnsupportedMediaTypeException(
        "Upload a PNG, JPEG, WebP, or GIF image.",
      );
    }

    const storageKey =
      "projectId" in owner
        ? `${this.storage.keyPrefix}projects/${owner.projectId}/images/${randomUUID()}`
        : `${this.storage.keyPrefix}accounts/${owner.accountOwnerId}/images/${randomUUID()}`;
    const byteSize = file.buffer.byteLength;
    let stored = false;

    let image;
    try {
      // The quota check, the object write, and the row insert share one
      // transaction holding the owner's storage lock, so concurrent uploads
      // are counted one after another and nothing is written to storage for
      // an upload that does not fit.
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
          await this.entitlements.reserveImageStorage(tx, ownerId, byteSize);
          await this.storage.put(storageKey, file.buffer, detected.contentType);
          stored = true;
          return tx.image.create({
            data: {
              ...owner,
              storageKey,
              contentType: detected.contentType,
              byteSize,
              width: detected.width,
              height: detected.height,
              uploadedById,
            },
          });
        },
        // An 8 MB write to storage happens inside; allow for a slow link.
        { maxWait: 10_000, timeout: 60_000 },
      );
    } catch (err) {
      // Without its row nothing can reach or later delete the object.
      if (stored) {
        await this.storage
          .delete(storageKey)
          .catch((cleanup: Error) =>
            this.logger.error(
              `Could not delete object ${storageKey} after a failed upload: ${cleanup.message}`,
            ),
          );
      }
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

  /** The image's bytes. A row whose object is missing is reported as not found. */
  async open(image: ServableImage): Promise<Readable> {
    const body = await this.storage.get(image.storageKey);
    if (!body) {
      this.logger.error(
        `Image ${image.id} has no object at ${image.storageKey} in storage`,
      );
      throw new NotFoundException("Image not found");
    }
    return body;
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
