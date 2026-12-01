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
import { detectImage, MAX_IMAGE_BYTES } from "./image-files";
import { IMAGE_STORAGE, ImageStorage } from "./image-storage";

/** An image together with what deciding who may read it needs. */
export interface ServableImage {
  id: string;
  projectId: string;
  storageKey: string;
  contentType: string;
  byteSize: number;
  project: { ownerId: string; visibility: "PRIVATE" | "PUBLIC" | "UNLISTED" };
}

@Injectable()
export class ImagesService {
  private readonly logger = new Logger(ImagesService.name);

  constructor(
    private prisma: PrismaService,
    private config: AppConfig,
    @Inject(IMAGE_STORAGE) private storage: ImageStorage,
  ) {}

  /**
   * Stores an uploaded file as a new image of the project. The type is
   * detected from the bytes; the client's declared content type is ignored.
   * Each upload gets a fresh, never-reused object key, so the bytes behind an
   * image id never change.
   */
  async upload(
    projectId: string,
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

    const storageKey = `${this.storage.keyPrefix}projects/${projectId}/images/${randomUUID()}`;
    await this.storage.put(storageKey, file.buffer, detected.contentType);

    let image;
    try {
      image = await this.prisma.image.create({
        data: {
          projectId,
          storageKey,
          contentType: detected.contentType,
          byteSize: file.buffer.byteLength,
          width: detected.width,
          height: detected.height,
          uploadedById,
        },
      });
    } catch (err) {
      // Without its row nothing can reach or later delete the object.
      await this.storage
        .delete(storageKey)
        .catch((cleanup: Error) =>
          this.logger.error(
            `Could not delete object ${storageKey} after a failed upload: ${cleanup.message}`,
          ),
        );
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
        storageKey: true,
        contentType: true,
        byteSize: true,
        project: { select: { ownerId: true, visibility: true } },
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
