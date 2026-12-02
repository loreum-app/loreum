import type { GalleryImage, ImageCrop } from "@loreum/types";
import type { Prisma } from "../../generated/prisma/client";

/** Prisma include for an entity's gallery, in display order. */
export const galleryInclude = {
  orderBy: [
    { position: "asc" },
    { imageId: "asc" },
  ] as Prisma.EntityImageOrderByWithRelationInput[],
  include: {
    image: {
      select: { width: true, height: true, contentType: true, byteSize: true },
    },
  } as const,
};

export interface GalleryRow {
  imageId: string;
  label: string | null;
  caption: string | null;
  position: number;
  isProfile: boolean;
  cropX: number;
  cropY: number;
  image: {
    width: number;
    height: number;
    contentType: string;
    byteSize: number;
  };
}

/** The API's shape for a gallery entry's stored crop columns. */
export function cropOf(row: { cropX: number; cropY: number }): ImageCrop {
  return { x: row.cropX, y: row.cropY };
}

/** The API's shape for one gallery entry. */
export function galleryImageView(
  row: GalleryRow,
  urlFor: (imageId: string) => string,
): GalleryImage {
  return {
    imageId: row.imageId,
    url: urlFor(row.imageId),
    label: row.label,
    caption: row.caption,
    position: row.position,
    isProfile: row.isProfile,
    crop: cropOf(row),
    width: row.image.width,
    height: row.image.height,
    contentType: row.image.contentType,
    byteSize: row.image.byteSize,
  };
}
