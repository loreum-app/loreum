import { PrismaClient } from "../../generated/prisma/client";
import { ImageStorage } from "./image-storage";
import { generateVariants, storeVariants } from "./image-variants";

const BATCH = 50;

export interface VariantBackfillResult {
  /** Images that now have their variants (possibly none, when small). */
  generated: number;
  /** Images that could not be processed, with the reason; retried next run. */
  failed: { imageId: string; reason: string }[];
}

/**
 * Generates the resized variants of images uploaded before variants existed
 * (variantsGeneratedAt is null). Idempotent: a processed image is marked and
 * never touched again, so the backfill can be re-run at any time, including
 * while the API is serving.
 *
 * Each image is processed in its own transaction that holds the image row's
 * lock (FOR UPDATE SKIP LOCKED) from before the objects are written until
 * the variant rows commit. A second backfill running at the same time skips
 * that image rather than writing the same keys, and the sweep or a project
 * deletion waits for the lock and then sees, and deletes, the new variants.
 * When an image fails, the objects already written for it are deleted.
 */
export async function backfillImageVariants(
  prisma: PrismaClient,
  storage: ImageStorage,
  onFailure: (imageId: string, reason: string) => void = () => {},
): Promise<VariantBackfillResult> {
  const result: VariantBackfillResult = { generated: 0, failed: [] };
  let cursor: string | undefined;

  for (;;) {
    const batch = await prisma.image.findMany({
      where: {
        variantsGeneratedAt: null,
        ...(cursor && { id: { gt: cursor } }),
      },
      orderBy: { id: "asc" },
      take: BATCH,
      select: { id: true },
    });
    if (!batch.length) break;
    cursor = batch[batch.length - 1]!.id;

    for (const { id } of batch) {
      const written: string[] = [];
      try {
        const done = await prisma.$transaction(
          async (tx) => {
            const [image] = await tx.$queryRaw<
              { storageKey: string; width: number }[]
            >`SELECT "storageKey", "width" FROM "images"
              WHERE "id" = ${id} AND "variantsGeneratedAt" IS NULL
              FOR UPDATE SKIP LOCKED`;
            // Deleted, done by another run, or being processed by one.
            if (!image) return false;

            const body = await storage.get(image.storageKey);
            if (!body) {
              throw new Error(`no object at ${image.storageKey}`);
            }
            const original = Buffer.concat(await body.toArray());
            const variants = await generateVariants(original, image.width);
            const rows = await storeVariants(
              storage,
              image.storageKey,
              variants,
              written,
            );
            await tx.imageVariant.createMany({
              data: rows.map((row) => ({ imageId: id, ...row })),
            });
            await tx.image.update({
              where: { id },
              data: { variantsGeneratedAt: new Date() },
            });
            return true;
          },
          // Reading an 8 MB original and writing its variants happen inside.
          { maxWait: 10_000, timeout: 120_000 },
        );
        if (done) result.generated++;
      } catch (err) {
        let reason = (err as Error).message;
        for (const key of written) {
          await storage.delete(key).catch((cleanup: Error) => {
            reason += `; could not delete ${key}: ${cleanup.message}`;
          });
        }
        result.failed.push({ imageId: id, reason });
        onFailure(id, reason);
      }
    }
  }
  return result;
}
