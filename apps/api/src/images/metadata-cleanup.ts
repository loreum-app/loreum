import { buffer } from "stream/consumers";
import type { ImageContentType } from "@loreum/types";
import { PrismaClient } from "../../generated/prisma/client";
import { CLEANED_KEY_SUFFIX, fileSha256 } from "./image-files";
import { withoutMetadata } from "./image-metadata";
import { ImageStorage } from "./image-storage";

// One image of a batch is held in memory at a time. Their cached copies are
// purged once per batch.
const BATCH = 50;

export interface MetadataCleanupResult {
  /** Images whose file had metadata and was replaced by one without. */
  cleaned: number;
  /** Images whose file had none. */
  alreadyClean: number;
  /** Images that could not be done, with the reason; retried next run. */
  failed: { imageId: string; reason: string }[];
}

interface StoredImage {
  id: string;
  storageKey: string;
  contentType: string;
}

/**
 * Removes the metadata, such as where a photo was taken, from the originals
 * of images stored before uploads had it removed (metadataRemovedAt is
 * null). The resized copies never had any.
 *
 * The clean file is stored under a new key, always the same one for an
 * image, and the row is moved to it in one update that checks the file is
 * still the one that was read. So every moment of a run serves a whole
 * file, and a run that stops anywhere is finished by the next one. Running
 * it again, or while the API stores new images, changes nothing already
 * done. `purge` removes the images' copies from the edge cache; when it
 * fails, those images are reported and done again on the next run.
 */
export async function removeStoredImageMetadata(
  prisma: PrismaClient,
  storage: ImageStorage,
  purge: (imageIds: string[]) => Promise<void>,
  onFailure: (imageId: string, reason: string) => void = () => {},
): Promise<MetadataCleanupResult> {
  const result: MetadataCleanupResult = {
    cleaned: 0,
    alreadyClean: 0,
    failed: [],
  };
  const fail = (imageId: string, err: unknown) => {
    const reason = (err as Error).message;
    result.failed.push({ imageId, reason });
    onFailure(imageId, reason);
  };
  let after = "";

  for (;;) {
    const batch = await prisma.image.findMany({
      where: { id: { gt: after }, metadataRemovedAt: null },
      orderBy: { id: "asc" },
      take: BATCH,
      select: { id: true, storageKey: true, contentType: true },
    });
    if (!batch.length) return result;
    after = batch[batch.length - 1]!.id;

    const replaced: string[] = [];
    const unchanged: string[] = [];
    for (const image of batch) {
      try {
        const isReplaced = await replaceFile(prisma, storage, image);
        (isReplaced ? replaced : unchanged).push(image.id);
      } catch (err) {
        fail(image.id, err);
      }
    }
    const finish = (imageIds: string[]) =>
      prisma.image.updateMany({
        where: { id: { in: imageIds } },
        data: { metadataRemovedAt: new Date() },
      });
    result.alreadyClean += (await finish(unchanged)).count;
    if (!replaced.length) continue;
    try {
      await purge(replaced);
      result.cleaned += (await finish(replaced)).count;
    } catch (err) {
      for (const imageId of replaced) fail(imageId, err);
    }
  }
}

/** Replaces an image's file with a clean one; false when it is clean. */
async function replaceFile(
  prisma: PrismaClient,
  storage: ImageStorage,
  image: StoredImage,
): Promise<boolean> {
  if (image.storageKey.endsWith(CLEANED_KEY_SUFFIX)) {
    // An earlier run replaced it and stopped before the image was done, so
    // the first file may still be there.
    await storage.delete(image.storageKey.slice(0, -CLEANED_KEY_SUFFIX.length));
    return true;
  }
  const body = await storage.get(image.storageKey);
  if (!body) {
    // Deleted since the batch was read.
    if (!(await prisma.image.count({ where: { id: image.id } }))) return false;
    throw new Error(`no object at ${image.storageKey}`);
  }
  const stored = await buffer(body);
  const clean = await withoutMetadata(
    stored,
    image.contentType as ImageContentType,
  );
  if (clean === stored) return false;

  const storageKey = image.storageKey + CLEANED_KEY_SUFFIX;
  await storage.put(storageKey, clean, image.contentType);
  const { count } = await prisma.image.updateMany({
    where: { id: image.id, storageKey: image.storageKey },
    data: {
      storageKey,
      byteSize: clean.byteLength,
      sha256: fileSha256(clean),
    },
  });
  if (!count) {
    // Deleted meanwhile, so no row leads to the new file.
    await storage.delete(storageKey);
    return false;
  }
  await storage.delete(image.storageKey);
  return true;
}
