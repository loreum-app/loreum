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

/** URL of an uploaded image. Stable for the image's lifetime. */
export function imageSrc(imageId: string): string {
  return `${API_URL}/images/${encodeURIComponent(imageId)}`;
}

/** Whether a URL points at an image served by this app's API. */
export function isUploadedImageUrl(url: string): boolean {
  return url.startsWith(`${API_URL}/images/`);
}

/**
 * Uploads a PNG, JPEG, WebP, or GIF file of at most 8 MB to the project.
 * Files that are obviously unsupported are refused before uploading, with
 * the same messages the API uses.
 */
export async function uploadImage(
  projectSlug: string,
  file: File,
): Promise<UploadedImage> {
  if (file.type && !ACCEPTED_IMAGE_TYPES.includes(file.type)) {
    throw new ApiError(415, null, "Upload a PNG, JPEG, WebP, or GIF image.");
  }
  if (file.size > MAX_IMAGE_BYTES) {
    throw new ApiError(413, null, "Images can be at most 8 MB.");
  }
  const form = new FormData();
  form.append("file", file);
  return api<UploadedImage>(
    `/projects/${encodeURIComponent(projectSlug)}/images`,
    { method: "POST", body: form },
  );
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
