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
 * The URL to load for an image source: uploaded images go through
 * `resolveImageSrc`, other sources are used as written. Null when an uploaded
 * image cannot be resolved here.
 */
export function imageUrlFor(
  src: string,
  resolveImageSrc: ((imageId: string) => string) | undefined,
): string | null {
  const id = imageIdOf(src);
  if (id === null) return src || null;
  return resolveImageSrc ? resolveImageSrc(id) : null;
}
