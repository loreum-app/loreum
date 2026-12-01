import { sizedImageUrl } from "@/lib/images";

/** The Markdown image source for an uploaded image: "image:<id>". */
export const IMAGE_SOURCE_PREFIX = "image:";

export function imageSource(imageId: string): string {
  return `${IMAGE_SOURCE_PREFIX}${imageId}`;
}

/** The image id in an "image:<id>" source, or null for any other source. */
export function imageIdOf(src: string | null | undefined): string | null {
  if (!src?.startsWith(IMAGE_SOURCE_PREFIX)) return null;
  const id = src.slice(IMAGE_SOURCE_PREFIX.length).trim();
  return id || null;
}

/**
 * The URL to load to show an image source in text: uploaded images go
 * through `resolveImageSrc`, other sources are used as written. Images
 * served by the API, including pasted API URLs, load the 1600-pixel copy:
 * the widest text column (a wiki article on a wide screen) is about 830 CSS
 * pixels, so the copy stays sharp on 2x screens. A srcset is not used here
 * because images in text take their natural size, which a width-described
 * srcset would replace with its `sizes` value. Null when an uploaded image
 * cannot be resolved here.
 */
export function imageUrlFor(
  src: string,
  resolveImageSrc: ((imageId: string) => string) | undefined,
): string | null {
  const id = imageIdOf(src);
  const url = id === null ? src : resolveImageSrc ? resolveImageSrc(id) : null;
  return url ? sizedImageUrl(url, 1600) : null;
}
