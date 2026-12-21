import { PrismaClient } from "../../generated/prisma/client";
import { streamSha256 } from "./image-files";
import { ImageStorage } from "./image-storage";

const BATCH = 50;
/**
 * Files read from storage at once. Each read is mostly waiting on R2. A file
 * is hashed as its bytes arrive and never held whole, so memory stays small
 * whatever the files' size.
 */
const READS_AT_ONCE = 8;

export interface Sha256BackfillResult {
  /** Files, originals and variants, whose fingerprint this run stored. */
  fingerprinted: number;
  /** Files that could not be read, with the reason; retried next run. */
  failed: { storageKey: string; reason: string }[];
}

/** A stored file without a fingerprint: an original, or a variant (width). */
interface UnfingerprintedFile {
  imageId: string;
  width: number | null;
  storageKey: string;
}

/**
 * Stores the SHA-256 of image files stored before fingerprints existed
 * (sha256 is null), reading each file's bytes from storage. Images are read
 * in id order, BATCH at a time.
 *
 * Idempotent: a fingerprint is written only while the column is still null,
 * so running it again, or while the API stores new images with their
 * fingerprints, changes nothing already set. A file whose row is deleted
 * while it is read is skipped. A file that cannot be read is reported and
 * keeps null until a later run reads it.
 */
export async function backfillImageSha256(
  prisma: PrismaClient,
  storage: ImageStorage,
  onFailure: (storageKey: string, reason: string) => void = () => {},
): Promise<Sha256BackfillResult> {
  const result: Sha256BackfillResult = { fingerprinted: 0, failed: [] };
  let after = "";

  for (;;) {
    const batch = await prisma.image.findMany({
      where: {
        id: { gt: after },
        OR: [{ sha256: null }, { variants: { some: { sha256: null } } }],
      },
      orderBy: { id: "asc" },
      take: BATCH,
      select: {
        id: true,
        storageKey: true,
        sha256: true,
        variants: {
          where: { sha256: null },
          select: { width: true, storageKey: true },
        },
      },
    });
    if (!batch.length) break;
    after = batch[batch.length - 1]!.id;

    const files: UnfingerprintedFile[] = batch.flatMap((image) => [
      ...(image.sha256 === null
        ? [{ imageId: image.id, width: null, storageKey: image.storageKey }]
        : []),
      ...image.variants.map((variant) => ({
        imageId: image.id,
        width: variant.width,
        storageKey: variant.storageKey,
      })),
    ]);
    await eachConcurrently(files, READS_AT_ONCE, async (file) => {
      try {
        if (await fingerprint(prisma, storage, file)) result.fingerprinted++;
      } catch (err) {
        const reason = (err as Error).message;
        result.failed.push({ storageKey: file.storageKey, reason });
        onFailure(file.storageKey, reason);
      }
    });
  }
  return result;
}

/** Stores one file's fingerprint; false when there was nothing to store. */
async function fingerprint(
  prisma: PrismaClient,
  storage: ImageStorage,
  file: UnfingerprintedFile,
): Promise<boolean> {
  const body = await storage.get(file.storageKey);
  if (!body) {
    if (!(await rowExists(prisma, file))) return false;
    throw new Error(`no object at ${file.storageKey}`);
  }
  const sha256 = await streamSha256(body);
  // Matching the storage key as well keeps the hash on the row of the bytes
  // it was computed from.
  const { count } =
    file.width === null
      ? await prisma.image.updateMany({
          where: {
            id: file.imageId,
            storageKey: file.storageKey,
            sha256: null,
          },
          data: { sha256 },
        })
      : await prisma.imageVariant.updateMany({
          where: {
            imageId: file.imageId,
            width: file.width,
            storageKey: file.storageKey,
            sha256: null,
          },
          data: { sha256 },
        });
  return count > 0;
}

async function rowExists(
  prisma: PrismaClient,
  file: UnfingerprintedFile,
): Promise<boolean> {
  const rows =
    file.width === null
      ? await prisma.image.count({ where: { id: file.imageId } })
      : await prisma.imageVariant.count({
          where: { imageId: file.imageId, width: file.width },
        });
  return rows > 0;
}

/** Runs `work` on every item, at most `limit` at a time. */
async function eachConcurrently<T>(
  items: T[],
  limit: number,
  work: (item: T) => Promise<void>,
): Promise<void> {
  let next = 0;
  const worker = async () => {
    while (next < items.length) await work(items[next++]!);
  };
  await Promise.all(
    Array.from({ length: Math.min(limit, items.length) }, worker),
  );
}
