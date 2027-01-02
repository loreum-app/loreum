import { createHash } from "crypto";
import type { Readable } from "stream";
import { imageSize } from "image-size";
import type { ImageContentType } from "@loreum/types";

/**
 * The fingerprint stored with each image file (Image.sha256 and
 * ImageVariant.sha256): the SHA-256 of exactly the bytes written to storage,
 * in lowercase hex.
 */
export function fileSha256(bytes: Uint8Array): string {
  return createHash("sha256").update(bytes).digest("hex");
}

/** As fileSha256, for bytes read from a stream, hashed as they arrive. */
export async function streamSha256(body: Readable): Promise<string> {
  const hash = createHash("sha256");
  for await (const chunk of body) hash.update(chunk as Uint8Array);
  return hash.digest("hex");
}

/** Largest accepted upload, in bytes. */
export const MAX_IMAGE_BYTES = 8 * 1024 * 1024;

/**
 * Uploads younger than this are kept by the image sweep even when nothing
 * uses them: an editor may not have saved yet.
 */
export const SWEEP_GRACE_MS = 24 * 60 * 60 * 1000;

/**
 * The most a player may have uploaded to a world within SWEEP_GRACE_MS that
 * no gallery shows, in bytes. Such an upload counts toward the owner's
 * storage until the sweep deletes it, if nothing uses it, so this bounds
 * what one player can hold of the owner's storage with pictures they never
 * use. Pictures in a gallery don't count, and neither do older uploads,
 * which are either in use or about to be swept.
 */
export const PLAYER_LOOSE_UPLOAD_BYTES = 16 * 1024 * 1024;

/**
 * Multer limits for an image upload. An upload carries one "file" part, so
 * the few text fields allowed leave room for clients that add a name, while
 * a body of thousands of parts or large text fields is refused before it is
 * parsed. Every size is in bytes.
 */
export const IMAGE_UPLOAD_LIMITS = {
  fileSize: MAX_IMAGE_BYTES,
  files: 1,
  fields: 4,
  fieldSize: 1024,
  fieldNameSize: 100,
  parts: 5,
  headerPairs: 20,
};

/** image-size's type names for the formats we accept, and their media types. */
const ACCEPTED: Record<string, ImageContentType> = {
  png: "image/png",
  jpg: "image/jpeg",
  webp: "image/webp",
  gif: "image/gif",
};

export const ACCEPTED_CONTENT_TYPES = Object.values(ACCEPTED);

export interface DetectedImage {
  contentType: ImageContentType;
  width: number;
  height: number;
}

/**
 * Identifies an image from its bytes. The client's declared content type is
 * never trusted: a file is accepted only if its header parses as PNG, JPEG,
 * WebP, or GIF with positive dimensions. Returns null for anything else,
 * including SVG, which the upload path renders to a PNG first.
 */
export function detectImage(bytes: Uint8Array): DetectedImage | null {
  let result: ReturnType<typeof imageSize>;
  try {
    result = imageSize(bytes);
  } catch {
    // image-size throws for unrecognised or truncated data.
    return null;
  }
  const contentType = result.type ? ACCEPTED[result.type] : undefined;
  if (!contentType || !(result.width > 0) || !(result.height > 0)) return null;

  // EXIF orientations 5 to 8 rotate the picture a quarter turn when shown.
  const rotated = result.orientation !== undefined && result.orientation >= 5;
  return {
    contentType,
    width: rotated ? result.height : result.width,
    height: rotated ? result.width : result.height,
  };
}

/** The most images in one world, of any size. */
export const MAX_WORLD_IMAGES = 20_000;

/**
 * Ends the object key of an original that the images:remove-metadata script
 * replaced with a file without metadata (see metadata-cleanup.ts).
 */
export const CLEANED_KEY_SUFFIX = "-clean";

/**
 * The ETag of an image's original. Its bytes change only when the script
 * replaces the file, so a replaced file has an ETag of its own; every other
 * image keeps the one that browsers and earlier exports already have.
 */
export function originalEtag(image: {
  id: string;
  storageKey: string;
}): string {
  return image.storageKey.endsWith(CLEANED_KEY_SUFFIX)
    ? `"${image.id}@clean"`
    : `"${image.id}"`;
}
