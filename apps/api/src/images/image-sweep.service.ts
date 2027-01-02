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
/** Searching the longest history a plan keeps takes longer than most work. */
const SEARCH_TIMEOUT_MS = 120_000;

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
 * Images are checked a batch at a time. The check and the row deletions run in
 * one transaction holding the image rows' locks, and adding an image to a
 * gallery needs its row (foreign key), so a concurrent gallery add either
 * completes first and keeps the image or fails because the image is gone. Text saved in that same instant is not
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
    const unused: Prisma.ImageWhereInput = {
      createdAt: { lt: new Date(now.getTime() - SWEEP_GRACE_MS) },
      galleries: { none: {} },
      avatarProfiles: { none: {} },
    };
    const deleted: string[] = [];
    // World by world, so that one search of a world answers for a whole batch.
    const owners = await this.prisma.image.groupBy({
      by: ["projectId"],
      where: unused,
      orderBy: { projectId: "asc" },
    });
    for (const { projectId } of owners) {
      let after = "";
      for (;;) {
        const batch = await this.prisma.image.findMany({
          where: { ...unused, projectId, id: { gt: after } },
          orderBy: { id: "asc" },
          take: BATCH,
          select: { id: true },
        });
        if (!batch.length) break;
        after = batch.at(-1)!.id;
        const gone = await this.prisma.$transaction(
          (tx) =>
            deleteUnreferenced(
              tx,
              projectId,
              batch.map(({ id }) => id),
            ),
          { timeout: SEARCH_TIMEOUT_MS },
        );
        await this.images.deleteObjects(gone.objectKeys);
        deleted.push(...gone.ids);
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
}

/**
 * Deletes the rows of those images that nothing refers to, and returns their
 * ids and the keys of their objects, originals and variants. The variant
 * backfill holds the same row lock while it writes variants, so either it has
 * committed and they are listed, or it skips the image.
 */
async function deleteUnreferenced(
  tx: Tx,
  projectId: string | null,
  ids: string[],
): Promise<{ ids: string[]; objectKeys: string[] }> {
  await tx.$queryRaw`
    SELECT 1 FROM "images" WHERE "id" = ANY(${ids}) ORDER BY "id" FOR UPDATE`;
  // Read again under the lock: one may be in a gallery by now.
  const images = await tx.image.findMany({
    where: {
      id: { in: ids },
      galleries: { none: {} },
      avatarProfiles: { none: {} },
    },
    orderBy: { id: "asc" },
    select: {
      id: true,
      storageKey: true,
      variants: { select: { storageKey: true } },
    },
  });
  if (!images.length) return { ids: [], objectKeys: [] };
  const mentioned =
    projectId === null
      ? new Set<string>()
      : await mentionedIn(
          tx,
          projectId,
          images.map(({ id }) => id),
        );
  const gone = images.filter(({ id }) => !mentioned.has(id));
  const goneIds = gone.map(({ id }) => id);
  // Deleting the image rows deletes their variant rows (cascade).
  await tx.image.deleteMany({ where: { id: { in: goneIds } } });
  return {
    ids: goneIds,
    objectKeys: gone.flatMap(({ storageKey, variants }) => [
      storageKey,
      ...variants.map((variant) => variant.storageKey),
    ]),
  };
}

/** A row as text: every column, so that new ones are covered too. */
const ROW = `t::text`;
const ofWorld = (table: string) =>
  `SELECT ${ROW} AS "text" FROM "${table}" t WHERE t."projectId" = $1`;
const partOf = (owner: string, column: string) => (table: string) =>
  `SELECT ${ROW} AS "text" FROM "${table}" t
   JOIN "${owner}" o ON o."id" = t."${column}" WHERE o."projectId" = $1`;

/** Every text of a world that can name an image: its records and history. */
const TEXTS = [
  `SELECT ${ROW} AS "text" FROM "projects" t WHERE t."id" = $1`,
  // The values alone: an entry also names the record it changed, and an image
  // isn't kept for having been changed.
  `SELECT concat_ws(' ', "restoreData", "beforeData", "afterData", "replacedRows")
     AS "text" FROM "ledger_entries" WHERE "projectId" = $1`,
  ...[
    "style_guides",
    "entities",
    "item_types",
    "relationships",
    "eras",
    "timeline_events",
    "lore_articles",
    "text_sections",
    "maps",
    "plotlines",
    "plot_points",
    "works",
    "chapters",
    "scenes",
    "quests",
    "quest_nodes",
    "conversations",
  ].map(ofWorld),
  ...["characters", "locations", "organizations", "items"].map(
    partOf("entities", "entityId"),
  ),
  ...["conversation_lines"].map(partOf("conversations", "conversationId")),
].join(" UNION ALL ");

/**
 * Which of the images a text of the world names, found in one pass over the
 * texts however many images there are.
 */
async function mentionedIn(
  tx: Tx,
  projectId: string,
  imageIds: string[],
): Promise<Set<string>> {
  // Ids are letters and digits; anything else would be read as a pattern.
  const anyId = imageIds
    .map((id) => id.replace(/[^A-Za-z0-9]/g, "\\$&"))
    .join("|");
  const rows = await tx.$queryRawUnsafe<{ id: string }[]>(
    `SELECT DISTINCT found[1] AS "id"
     FROM (${TEXTS}) texts, regexp_matches("text", $2, 'g') AS found`,
    projectId,
    `(${anyId})`,
  );
  return new Set(rows.map(({ id }) => id));
}
