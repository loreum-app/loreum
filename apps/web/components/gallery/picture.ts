import type { GalleryImage } from "@loreum/types";

/**
 * What the gallery viewer needs from an image. Both a workspace gallery
 * entry and a public wiki gallery entry have these fields.
 */
export type GalleryPicture = Pick<
  GalleryImage,
  | "imageId"
  | "url"
  | "label"
  | "caption"
  | "isProfile"
  | "crop"
  | "width"
  | "height"
>;

/** The image's label, or "Image 2" for an unlabelled second image. */
export function pictureName(image: GalleryPicture, index: number): string {
  return image.label ?? `Image ${index + 1}`;
}

/**
 * Pictures close to the 3:4 frame fill it; others (a wide turnaround sheet,
 * a tall banner) are shown whole so nothing important is cropped away.
 */
export function fillsFrame(image: GalleryPicture): boolean {
  const ratio = image.width / image.height;
  return ratio >= 0.6 && ratio <= 0.9;
}

/** The index `offset` steps from `index`, wrapping around at either end. */
export function stepIndex(index: number, offset: number, count: number) {
  return (((index + offset) % count) + count) % count;
}

/** The step a Left or Right arrow key asks for, or null for other keys. */
export function arrowStep(key: string): -1 | 1 | null {
  if (key === "ArrowLeft") return -1;
  if (key === "ArrowRight") return 1;
  return null;
}
