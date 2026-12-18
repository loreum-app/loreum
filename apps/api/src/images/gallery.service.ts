import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from "@nestjs/common";
import type { GalleryImage, ImageCrop } from "@loreum/types";
import { Visibility } from "../world-access/visibility";
import { PrismaService } from "../prisma/prisma.service";
import { AppConfig } from "../config/app.config";
import { AuditLedgerService } from "../audit/audit-ledger.service";
import { AuditContext } from "../audit/audit.types";
import { Tx } from "../audit/record-snapshot";
import { galleryImageView, galleryInclude, GalleryRow } from "./gallery-view";
import { EventEmitter2 } from "@nestjs/event-emitter";
import { PURGE_IMAGE_CACHE_EVENT, PurgeImageCache } from "./edge-cache-purger";

/** Most images one entity's gallery can hold. */
export const MAX_GALLERY_IMAGES = 50;

export interface GalleryEntryChange {
  label?: string | null;
  caption?: string | null;
  /** true makes this the profile image; false leaves the entity without one. */
  isProfile?: boolean;
  /** Percentages from 0 to 100; see ImageCrop. */
  crop?: ImageCrop;
}

/**
 * An entity's gallery. The gallery is part of the entity's state: every
 * change is written with an UPDATE ledger entry for the entity in the same
 * transaction, so history shows it and undo restores the earlier gallery.
 *
 * The profile image (at most one per entity, enforced by a partial unique
 * index) is what lists and avatars show: read models report its URL as the
 * entity's imageUrl (see EntityImageUrls).
 */
@Injectable()
export class GalleryService {
  constructor(
    private prisma: PrismaService,
    private config: AppConfig,
    private auditLedger: AuditLedgerService,
    private events: EventEmitter2,
  ) {}

  /** The gallery of an entity the reader may see; a hidden one reads as missing. */
  async list(
    projectId: string,
    entitySlug: string,
    visibility: Visibility,
  ): Promise<GalleryImage[]> {
    const entity = await this.findEntity(this.prisma, projectId, entitySlug);
    if (!visibility.reachesEntityAt(entity.id, entitySlug)) {
      throw new NotFoundException("Entity not found");
    }
    return this.read(this.prisma, entity.id);
  }

  /**
   * Adds an uploaded image to the end of the gallery. It becomes the profile
   * image when the entity has none, unless isProfile is false.
   *
   * `playerUserId` is set when a player adds the image, and limits it to one
   * they uploaded: an image is readable by whoever sees a record that uses
   * it, so linking another image, such as one only a secret record uses,
   * would show it to them. Their own uploads reveal nothing new. Every
   * caller states it, so no path can leave the check out.
   */
  async add(
    projectId: string,
    entitySlug: string,
    input: { imageId: string } & GalleryEntryChange,
    audit: AuditContext | undefined,
    playerUserId: string | null,
  ): Promise<GalleryImage[]> {
    return this.change(
      projectId,
      entitySlug,
      audit,
      async (tx, entityId, rows) => {
        const image = await tx.image.findFirst({
          where: {
            id: input.imageId,
            projectId,
            ...(playerUserId !== null && { uploadedById: playerUserId }),
          },
          select: { id: true },
        });
        if (!image) throw new NotFoundException("Image not found");
        if (rows.some((r) => r.imageId === input.imageId)) {
          throw new ConflictException("This image is already in the gallery.");
        }
        if (rows.length >= MAX_GALLERY_IMAGES) {
          throw new BadRequestException(
            `A gallery can hold at most ${MAX_GALLERY_IMAGES} images.`,
          );
        }

        const hasProfile = rows.some((r) => r.isProfile);
        const isProfile = input.isProfile ?? !hasProfile;
        if (isProfile && hasProfile) {
          await tx.entityImage.updateMany({
            where: { entityId, isProfile: true },
            data: { isProfile: false },
          });
        }
        await tx.entityImage.create({
          data: {
            projectId,
            entityId,
            imageId: input.imageId,
            label: clean(input.label),
            caption: clean(input.caption),
            position: rows.length,
            isProfile,
            ...(input.crop && cropColumns(input.crop)),
          },
        });
      },
    );
  }

  /** Puts the gallery in the given order; the list must name every image once. */
  async reorder(
    projectId: string,
    entitySlug: string,
    imageIds: string[],
    audit?: AuditContext,
  ): Promise<GalleryImage[]> {
    return this.change(
      projectId,
      entitySlug,
      audit,
      async (tx, entityId, rows) => {
        const current = new Set(rows.map((r) => r.imageId));
        const given = new Set(imageIds);
        if (
          given.size !== imageIds.length ||
          given.size !== current.size ||
          imageIds.some((id) => !current.has(id))
        ) {
          throw new BadRequestException(
            "Send every image in the gallery exactly once, in the new order.",
          );
        }
        for (const [position, imageId] of imageIds.entries()) {
          await tx.entityImage.update({
            where: { entityId_imageId: { entityId, imageId } },
            data: { position },
          });
        }
      },
    );
  }

  /** Changes an entry's label, caption, profile status, or crop. */
  async update(
    projectId: string,
    entitySlug: string,
    imageId: string,
    change: GalleryEntryChange,
    audit?: AuditContext,
  ): Promise<GalleryImage[]> {
    return this.change(
      projectId,
      entitySlug,
      audit,
      async (tx, entityId, rows) => {
        const row = rows.find((r) => r.imageId === imageId);
        if (!row)
          throw new NotFoundException("This image is not in the gallery.");

        // Clear the old profile first: the partial unique index allows only one.
        if (change.isProfile === true && !row.isProfile) {
          await tx.entityImage.updateMany({
            where: { entityId, isProfile: true },
            data: { isProfile: false },
          });
        }
        await tx.entityImage.update({
          where: { entityId_imageId: { entityId, imageId } },
          data: {
            ...(change.label !== undefined && { label: clean(change.label) }),
            ...(change.caption !== undefined && {
              caption: clean(change.caption),
            }),
            ...(change.isProfile !== undefined && {
              isProfile: change.isProfile,
            }),
            ...(change.crop && cropColumns(change.crop)),
          },
        });
      },
    );
  }

  /**
   * Takes an image out of the gallery. When it was the profile image, the
   * first remaining image becomes the profile image. The uploaded file stays
   * until the image sweep finds nothing referring to it, so undo can bring
   * the entry back.
   */
  async remove(
    projectId: string,
    entitySlug: string,
    imageId: string,
    audit?: AuditContext,
  ): Promise<GalleryImage[]> {
    const gallery = await this.change(
      projectId,
      entitySlug,
      audit,
      async (tx, entityId, rows) => {
        const row = rows.find((r) => r.imageId === imageId);
        if (!row)
          throw new NotFoundException("This image is not in the gallery.");
        await tx.entityImage.delete({
          where: { entityId_imageId: { entityId, imageId } },
        });

        const rest = rows.filter((r) => r.imageId !== imageId);
        for (const [position, other] of rest.entries()) {
          const isProfile = row.isProfile && position === 0 ? true : undefined;
          if (other.position === position && isProfile === undefined) continue;
          await tx.entityImage.update({
            where: { entityId_imageId: { entityId, imageId: other.imageId } },
            data: { position, ...(isProfile && { isProfile }) },
          });
        }
      },
    );
    // In a public or unlisted world the image may be cached at the edge.
    const project = await this.prisma.project.findUnique({
      where: { id: projectId },
      select: { visibility: true },
    });
    if (project && project.visibility !== "PRIVATE") {
      this.events.emit(PURGE_IMAGE_CACHE_EVENT, {
        imageIds: [imageId],
      } satisfies PurgeImageCache);
    }
    return gallery;
  }

  /**
   * Runs one gallery change: locks the entity and snapshots it for the
   * ledger, applies the change to the gallery as read under that lock,
   * updates Entity.imageUrl, and records the UPDATE, all in one transaction.
   */
  private async change(
    projectId: string,
    entitySlug: string,
    audit: AuditContext | undefined,
    apply: (tx: Tx, entityId: string, rows: GalleryRow[]) => Promise<void>,
  ): Promise<GalleryImage[]> {
    return this.auditLedger.transact(audit, async (tx, ledger) => {
      const { id: entityId } = await this.findEntity(tx, projectId, entitySlug);
      const before = await ledger.capture(
        projectId,
        "Entity",
        entityId,
        "update",
      );
      const rows = await tx.entityImage.findMany({
        where: { entityId },
        ...galleryInclude,
      });
      await apply(tx, entityId, rows);
      await this.touchEntity(tx, entityId);
      await ledger.record({
        projectId,
        operation: "UPDATE",
        model: "Entity",
        targetId: entityId,
        before,
      });
      return this.read(tx, entityId);
    });
  }

  /**
   * The gallery is part of the entity, so a gallery change counts as an edit
   * of it. The image an entity shows is computed when read (see
   * entity-image-urls.ts); nothing URL-shaped is stored.
   */
  private async touchEntity(tx: Tx, entityId: string): Promise<void> {
    await tx.entity.update({
      where: { id: entityId },
      data: { updatedAt: new Date() },
    });
  }

  private async findEntity(db: Tx, projectId: string, slug: string) {
    const entity = await db.entity.findUnique({
      where: { projectId_slug: { projectId, slug } },
      select: { id: true },
    });
    if (!entity) throw new NotFoundException("Entity not found");
    return entity;
  }

  private async read(db: Tx, entityId: string): Promise<GalleryImage[]> {
    const rows = await db.entityImage.findMany({
      where: { entityId },
      ...galleryInclude,
    });
    return rows.map((row) =>
      galleryImageView(row, (id) => this.config.imageUrl(id)),
    );
  }
}

/**
 * The stored crop, rounded to a tenth of a percent: finer steps are not
 * visible, and rounding keeps history from reporting a change for a drag
 * that ends where it started.
 */
function cropColumns(crop: ImageCrop): { cropX: number; cropY: number } {
  const round = (value: number) => Math.round(value * 10) / 10;
  return { cropX: round(crop.x), cropY: round(crop.y) };
}

/** Trims text; empty means none. */
function clean(value: string | null | undefined): string | null {
  const trimmed = value?.trim();
  return trimmed ? trimmed : null;
}
