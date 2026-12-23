import sharp from "sharp";
import type { ImageStorage } from "./image-storage";
import { fileSha256 } from "./image-files";

/**
 * Widths, in pixels, of the resized copies kept of each uploaded image: 160
 * for list thumbnails and avatars, 640 for the gallery and the wiki infobox,
 * and 1600 for images in text and full views. They are generated at upload
 * because the web app cannot resize per request: a private world's images
 * need the owner's session, which an image optimiser does not send.
 */
export const VARIANT_WIDTHS = [160, 640, 1600] as const;
export type VariantWidth = (typeof VARIANT_WIDTHS)[number];

export const VARIANT_CONTENT_TYPE = "image/webp";

/**
 * Largest image accepted, in pixels (width times height). A small file can
 * declare enormous dimensions (a decompression bomb), and decoding is what
 * costs memory, so uploads are refused by pixel count as well as by bytes.
 * 50 million pixels admits a full-resolution 50-megapixel camera photo
 * (8160 x 6120).
 */
export const MAX_IMAGE_PIXELS = 50_000_000;

export function isVariantWidth(value: number): value is VariantWidth {
  return (VARIANT_WIDTHS as readonly number[]).includes(value);
}

/** The object key of a variant: next to its original, so they share a prefix. */
export function variantKey(originalKey: string, width: VariantWidth): string {
  return `${originalKey}@w${width}.webp`;
}

export interface GeneratedVariant {
  width: VariantWidth;
  body: Buffer;
}

/**
 * Resized WebP copies of an image, smallest first.
 *
 * - A width at or above the original's displayed width is skipped: the
 *   original already serves it, and nothing is upscaled.
 * - EXIF orientation is applied, so variants are upright and their width is
 *   the displayed width (`displayWidth`, as detectImage() reports it).
 * - An animated GIF or WebP gets only a still 160 thumbnail of its first
 *   frame, so lists stay light; every larger request is served the animated
 *   original.
 * - Metadata (EXIF, including any GPS position) is not copied into variants.
 *
 * Throws when the bytes cannot be decoded or exceed MAX_IMAGE_PIXELS.
 * sharp runs on libuv's thread pool, which bounds how many images are
 * resized at once across concurrent uploads.
 */
export async function generateVariants(
  original: Buffer,
  displayWidth: number,
): Promise<GeneratedVariant[]> {
  // sharp decodes only the first frame unless told otherwise.
  const input = () => sharp(original, { limitInputPixels: MAX_IMAGE_PIXELS });
  const { pages } = await input().metadata();
  const animated = (pages ?? 1) > 1;
  const widths = (animated ? [160 as const] : VARIANT_WIDTHS).filter(
    (width) => width < displayWidth,
  );

  const variants: GeneratedVariant[] = [];
  for (const width of widths) {
    const body = await input()
      .autoOrient()
      .resize({ width })
      .webp({ quality: 80 })
      .toBuffer();
    variants.push({ width, body });
  }
  return variants;
}

export interface VariantRow {
  width: VariantWidth;
  storageKey: string;
  byteSize: number;
  sha256: string;
}

/**
 * Writes variants next to their original and returns the rows describing
 * them. Each key is appended to `written` before its write starts, so a
 * caller that fails afterwards can delete everything that may have reached
 * storage.
 */
export async function storeVariants(
  storage: ImageStorage,
  originalKey: string,
  variants: GeneratedVariant[],
  written: string[],
): Promise<VariantRow[]> {
  const rows: VariantRow[] = [];
  for (const { width, body } of variants) {
    const storageKey = variantKey(originalKey, width);
    written.push(storageKey);
    await storage.put(storageKey, body, VARIANT_CONTENT_TYPE);
    rows.push({
      width,
      storageKey,
      byteSize: body.byteLength,
      sha256: fileSha256(body),
    });
  }
  return rows;
}
