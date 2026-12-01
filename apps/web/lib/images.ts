import type { GalleryImage, UploadedImage } from "@loreum/types";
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

/** URL of an uploaded image under the API's current address. */
export function imageSrc(imageId: string): string {
  return `${API_URL}/images/${encodeURIComponent(imageId)}`;
}

/** Whether a URL points at an image served by this app's API. */
export function isUploadedImageUrl(url: string): boolean {
  return url.startsWith(`${API_URL}/images/`);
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
