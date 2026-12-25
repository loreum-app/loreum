import { Injectable, Logger } from "@nestjs/common";
import { Prisma } from "../../generated/prisma/client";
import { PrismaService } from "../prisma/prisma.service";
import { Tx } from "../audit/record-snapshot";
import { ImagesService } from "./images.service";
import { EventEmitter2 } from "@nestjs/event-emitter";
import { PURGE_IMAGE_CACHE_EVENT, PurgeImageCache } from "./edge-cache-purger";

import { SWEEP_GRACE_MS } from "./image-files";

export { SWEEP_GRACE_MS };
const BATCH = 100;

/**
 * Deletes uploaded images nothing refers to any more: the row, the stored
 * original, and its resized variants.
 *
 * An image is kept while any of these holds:
 * - it is in a gallery;
 * - it is a profile's avatar (the only reference an account image has);
 * - a ledger entry of its project mentions it, so undoing a gallery change or
 *   an entity deletion can still put it back (entries are pruned by plan, so
 *   this ends);
 * - any text of its project mentions its id, which covers Markdown such as
 *   `![caption](image:<id>)` and pasted image URLs;
 * - it was uploaded less than SWEEP_GRACE_MS ago.
 *
 * The check and the row deletion run in one transaction holding the image
 * row's lock, and adding an image to a gallery needs that row (foreign key),
 * so a concurrent gallery add either completes first and keeps the image or
 * fails because the image is gone. Text saved in that same instant is not
 * locked out; the grace period makes that window matter only for images
 * already unused for a day. Objects are deleted after the rows commit; one
 * that fails to delete is logged and left in the bucket, where it costs
 * storage but is unreachable.
 */
@Injectable()
export class ImageSweepService {
  private readonly logger = new Logger(ImageSweepService.name);

  constructor(
    private prisma: PrismaService,
    private images: ImagesService,
    private events: EventEmitter2,
  ) {}

  /** Returns the ids of the images it deleted. */
  async sweep(now: Date = new Date()): Promise<string[]> {
    const cutoff = new Date(now.getTime() - SWEEP_GRACE_MS);
    const deleted: string[] = [];
    let cursor: string | undefined;

    for (;;) {
      const candidates = await this.prisma.image.findMany({
        where: {
          createdAt: { lt: cutoff },
          galleries: { none: {} },
          avatarProfiles: { none: {} },
          ...(cursor && { id: { gt: cursor } }),
        },
        orderBy: { id: "asc" },
        take: BATCH,
        select: { id: true },
      });
      if (!candidates.length) break;
      cursor = candidates[candidates.length - 1]!.id;

      for (const { id } of candidates) {
        const objectKeys = await this.prisma.$transaction((tx) =>
          this.deleteIfUnreferenced(tx, id),
        );
        if (objectKeys) {
          await this.images.deleteObjects(objectKeys);
          deleted.push(id);
        }
      }
    }

    if (deleted.length) {
      this.logger.log(`Deleted ${deleted.length} unreferenced images`);
      // A deleted image may still be cached at the edge.
      this.events.emit(PURGE_IMAGE_CACHE_EVENT, {
        imageIds: deleted,
      } satisfies PurgeImageCache);
    }
    return deleted;
  }

  /**
   * Deletes the image row when nothing refers to it and returns the keys of
   * its objects, original and variants; null when the image is kept. The
   * variant backfill holds the same row lock while it writes variants, so
   * either it has committed and they are listed, or it skips this image.
   */
  private async deleteIfUnreferenced(
    tx: Tx,
    imageId: string,
  ): Promise<string[] | null> {
    const [image] = await tx.$queryRaw<
      { projectId: string | null; storageKey: string }[]
    >`SELECT "projectId", "storageKey" FROM "images" WHERE "id" = ${imageId} FOR UPDATE`;
    if (!image) return null;

    const inGallery = await tx.entityImage.count({ where: { imageId } });
    if (inGallery) return null;
    const isAvatar = await tx.userProfile.count({
      where: { avatarImageId: imageId },
    });
    if (isAvatar) return null;
    if (image.projectId && (await isMentioned(tx, image.projectId, imageId))) {
      return null;
    }

    const variants = await tx.imageVariant.findMany({
      where: { imageId },
      select: { storageKey: true },
    });
    // Deleting the image row deletes its variant rows (cascade).
    await tx.image.delete({ where: { id: imageId } });
    return [image.storageKey, ...variants.map((v) => v.storageKey)];
  }
}

/**
 * Whether any ledger entry or text of the project contains the image id.
 * `row::text` renders every column of a row, so new text columns are covered
 * without listing them; tables are listed with how they reach the project.
 */
async function isMentioned(
  tx: Tx,
  projectId: string,
  imageId: string,
): Promise<boolean> {
  const pattern = `%${imageId}%`;
  const rows = await tx.$queryRaw<{ mentioned: boolean }[]>(Prisma.sql`
    SELECT (
      EXISTS (SELECT 1 FROM "ledger_entries" l WHERE l."projectId" = ${projectId}
        AND (l."restoreData"::text LIKE ${pattern} OR l."beforeData"::text LIKE ${pattern} OR l."afterData"::text LIKE ${pattern} OR l."replacedRows"::text LIKE ${pattern}))
      OR EXISTS (SELECT 1 FROM "projects" t WHERE t."id" = ${projectId} AND t::text LIKE ${pattern})
      OR EXISTS (SELECT 1 FROM "style_guides" t WHERE t."projectId" = ${projectId} AND t::text LIKE ${pattern})
      OR EXISTS (SELECT 1 FROM "entities" t WHERE t."projectId" = ${projectId} AND t::text LIKE ${pattern})
      OR EXISTS (SELECT 1 FROM "characters" t JOIN "entities" e ON e."id" = t."entityId" WHERE e."projectId" = ${projectId} AND t::text LIKE ${pattern})
      OR EXISTS (SELECT 1 FROM "locations" t JOIN "entities" e ON e."id" = t."entityId" WHERE e."projectId" = ${projectId} AND t::text LIKE ${pattern})
      OR EXISTS (SELECT 1 FROM "organizations" t JOIN "entities" e ON e."id" = t."entityId" WHERE e."projectId" = ${projectId} AND t::text LIKE ${pattern})
      OR EXISTS (SELECT 1 FROM "items" t JOIN "entities" e ON e."id" = t."entityId" WHERE e."projectId" = ${projectId} AND t::text LIKE ${pattern})
      OR EXISTS (SELECT 1 FROM "item_types" t WHERE t."projectId" = ${projectId} AND t::text LIKE ${pattern})
      OR EXISTS (SELECT 1 FROM "relationships" t WHERE t."projectId" = ${projectId} AND t::text LIKE ${pattern})
      OR EXISTS (SELECT 1 FROM "eras" t WHERE t."projectId" = ${projectId} AND t::text LIKE ${pattern})
      OR EXISTS (SELECT 1 FROM "timeline_events" t WHERE t."projectId" = ${projectId} AND t::text LIKE ${pattern})
      OR EXISTS (SELECT 1 FROM "lore_articles" t WHERE t."projectId" = ${projectId} AND t::text LIKE ${pattern})
      OR EXISTS (SELECT 1 FROM "text_sections" t WHERE t."projectId" = ${projectId} AND t::text LIKE ${pattern})
      OR EXISTS (SELECT 1 FROM "maps" t WHERE t."projectId" = ${projectId} AND t::text LIKE ${pattern})
      OR EXISTS (SELECT 1 FROM "plotlines" t WHERE t."projectId" = ${projectId} AND t::text LIKE ${pattern})
      OR EXISTS (SELECT 1 FROM "plot_points" t JOIN "plotlines" p ON p."id" = t."plotlineId" WHERE p."projectId" = ${projectId} AND t::text LIKE ${pattern})
      OR EXISTS (SELECT 1 FROM "works" t WHERE t."projectId" = ${projectId} AND t::text LIKE ${pattern})
      OR EXISTS (SELECT 1 FROM "chapters" t JOIN "works" w ON w."id" = t."workId" WHERE w."projectId" = ${projectId} AND t::text LIKE ${pattern})
      OR EXISTS (SELECT 1 FROM "scenes" t JOIN "chapters" c ON c."id" = t."chapterId" JOIN "works" w ON w."id" = c."workId" WHERE w."projectId" = ${projectId} AND t::text LIKE ${pattern})
      OR EXISTS (SELECT 1 FROM "quests" t WHERE t."projectId" = ${projectId} AND t::text LIKE ${pattern})
      OR EXISTS (SELECT 1 FROM "quest_nodes" t WHERE t."projectId" = ${projectId} AND t::text LIKE ${pattern})
      OR EXISTS (SELECT 1 FROM "conversations" t WHERE t."projectId" = ${projectId} AND t::text LIKE ${pattern})
      OR EXISTS (SELECT 1 FROM "conversation_lines" t WHERE t."projectId" = ${projectId} AND t::text LIKE ${pattern})
    ) AS "mentioned"
  `);
  return rows[0]?.mentioned ?? true;
}
