import type { GalleryImage, ImageCrop, UploadedImage } from "@loreum/types";
import { api, API_URL, ApiError } from "./api";

/*
 * Client for uploaded images and entity galleries. Markdown refers to an
 * uploaded image as `![caption](image:<imageId>)`; imageSrc() turns the id
 * into the URL the API serves it at.
 */

/** Media types the API accepts; it checks the file's bytes, not this list. */
export const ACCEPTED_IMAGE_TYPES = [
  "image/png",
  "image/jpeg",
  "image/webp",
  "image/gif",
];
export const MAX_IMAGE_BYTES = 8 * 1024 * 1024;

/**
 * Bytes as a short size, e.g. "20 KB", "120 MB", or "10.5 GB". Units are
 * binary and match the API's messages (1 GB = 1024^3 bytes); below a
 * gigabyte sizes round up.
 */
export function formatBytes(bytes: number): string {
  const MB = 1024 ** 2;
  const GB = 1024 ** 3;
  if (bytes === 0) return "0 MB";
  if (bytes >= GB) return `${Number((bytes / GB).toFixed(1))} GB`;
  if (bytes >= MB) return `${Math.ceil(bytes / MB)} MB`;
  return `${Math.ceil(bytes / 1024)} KB`;
}

/**
 * Widths, in pixels, of the WebP copies the API keeps of every uploaded
 * image. `GET /images/<id>?w=<width>` answers with the narrowest copy at
 * least that wide, or the original when the original is narrower (images
 * are never upscaled, and an animated image only has a still 160 copy).
 */
export const IMAGE_WIDTHS = [160, 640, 1600] as const;
export type ImageWidth = (typeof IMAGE_WIDTHS)[number];

/**
 * URL of an uploaded image under the API's current address, at `width`
 * when given, otherwise the original.
 */
export function imageSrc(imageId: string, width?: ImageWidth): string {
  const url = `${API_URL}/images/${encodeURIComponent(imageId)}`;
  return width === undefined ? url : `${url}?w=${width}`;
}

/** Whether a URL points at an image served by this app's API. */
export function isUploadedImageUrl(url: string): boolean {
  return url.startsWith(`${API_URL}/images/`);
}

/**
 * An image URL as the API returns it (an entity's imageUrl, a gallery or
 * avatar url) at `width`. Only uploaded images have sizes; any other URL,
 * such as an external image set directly, is returned unchanged.
 */
export function sizedImageUrl(url: string, width: ImageWidth): string {
  if (!isUploadedImageUrl(url)) return url;
  const sized = new URL(url);
  sized.searchParams.set("w", String(width));
  return sized.toString();
}

/**
 * `src`, `srcSet`, and `sizes` for an <img> showing `url`. `width` is the
 * copy loaded where srcset is not supported; `sizes` is how wide the image
 * is drawn, in CSS units, which the browser multiplies by the screen's
 * pixel density to choose a copy from the srcset, so a 2x screen gets a
 * copy twice as wide. An external URL gets only `src`.
 *
 * Every width is listed even when the original is narrower than some: the
 * API then answers those with the original, the widest image there is.
 */
export function responsiveImage(
  url: string,
  width: ImageWidth,
  sizes: string,
): { src: string; srcSet?: string; sizes?: string } {
  if (!isUploadedImageUrl(url)) return { src: url };
  return {
    src: sizedImageUrl(url, width),
    srcSet: IMAGE_WIDTHS.map((w) => `${sizedImageUrl(url, w)} ${w}w`).join(
      ", ",
    ),
    sizes,
  };
}

/**
 * Posts a PNG, JPEG, WebP, or GIF file of at most 8 MB to an upload
 * endpoint. Files that are obviously unsupported are refused before
 * uploading, with the same messages the API uses.
 */
async function postImage(path: string, file: File): Promise<UploadedImage> {
  if (file.type && !ACCEPTED_IMAGE_TYPES.includes(file.type)) {
    throw new ApiError(415, null, "Upload a PNG, JPEG, WebP, or GIF image.");
  }
  if (file.size > MAX_IMAGE_BYTES) {
    throw new ApiError(413, null, "Images can be at most 8 MB.");
  }
  const form = new FormData();
  form.append("file", file);
  return api<UploadedImage>(path, { method: "POST", body: form });
}

/** Uploads an image to the project. */
export function uploadImage(
  projectSlug: string,
  file: File,
): Promise<UploadedImage> {
  return postImage(`/projects/${encodeURIComponent(projectSlug)}/images`, file);
}

/**
 * Uploads an image to the signed-in account rather than a project, for the
 * profile avatar. It counts toward the same storage as project images.
 */
export function uploadAccountImage(file: File): Promise<UploadedImage> {
  return postImage("/me/images", file);
}

function galleryPath(projectSlug: string, entitySlug: string, rest = "") {
  return `/projects/${encodeURIComponent(projectSlug)}/entities/${encodeURIComponent(entitySlug)}/images${rest}`;
}

export interface GalleryEntryChange {
  label?: string | null;
  caption?: string | null;
  isProfile?: boolean;
  crop?: ImageCrop;
}

/** Each gallery call answers with the whole gallery in display order. */
export function addToGallery(
  projectSlug: string,
  entitySlug: string,
  imageId: string,
  change: GalleryEntryChange = {},
): Promise<GalleryImage[]> {
  return api(galleryPath(projectSlug, entitySlug), {
    method: "POST",
    body: JSON.stringify({ imageId, ...change }),
  });
}

export function updateGalleryImage(
  projectSlug: string,
  entitySlug: string,
  imageId: string,
  change: GalleryEntryChange,
): Promise<GalleryImage[]> {
  return api(
    galleryPath(projectSlug, entitySlug, `/${encodeURIComponent(imageId)}`),
    { method: "PATCH", body: JSON.stringify(change) },
  );
}

export function reorderGallery(
  projectSlug: string,
  entitySlug: string,
  imageIds: string[],
): Promise<GalleryImage[]> {
  return api(galleryPath(projectSlug, entitySlug, "/order"), {
    method: "PUT",
    body: JSON.stringify({ imageIds }),
  });
}

export function removeFromGallery(
  projectSlug: string,
  entitySlug: string,
  imageId: string,
): Promise<GalleryImage[]> {
  return api(
    galleryPath(projectSlug, entitySlug, `/${encodeURIComponent(imageId)}`),
    { method: "DELETE" },
  );
}
