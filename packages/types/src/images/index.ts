/** Media types an image upload may have; detected from the file's bytes. */
export type ImageContentType =
  "image/png" | "image/jpeg" | "image/webp" | "image/gif";

/**
 * Response of POST /projects/:slug/images. Markdown refers to an uploaded
 * image as `![caption](image:<id>)`; `url` is where the API serves it and
 * never changes for the image.
 */
export interface UploadedImage {
  id: string;
  url: string;
  width: number;
  height: number;
  contentType: ImageContentType;
  byteSize: number;
}

/**
 * Which part of an image a cropping frame (a square avatar, the 3:4 gallery
 * frame) keeps in view, as CSS object-position percentages from 0 to 100:
 * x 0 shows the left edge and 100 the right edge, y 0 the top edge and 100
 * the bottom edge, and 50 centers. A frame that crops only one axis uses only
 * that axis's value.
 */
export interface ImageCrop {
  x: number;
  y: number;
}

/** One image in an entity's gallery, in display order by `position`. */
export interface GalleryImage {
  imageId: string;
  url: string;
  /** Short tab label, e.g. "Clone Wars" or "Turnaround". */
  label: string | null;
  caption: string | null;
  position: number;
  /** The image lists, search, and avatars show for the entity; at most one per entity. */
  isProfile: boolean;
  crop: ImageCrop;
  width: number;
  height: number;
  contentType: string;
  byteSize: number;
}
