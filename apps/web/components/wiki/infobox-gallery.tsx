"use client";

import { useState } from "react";
import type { EntityType, WikiGalleryImage } from "@loreum/types";
import { responsiveImage } from "@/lib/images";
import { cn } from "@/lib/utils";
import {
  EntityPortrait,
  INFOBOX_IMAGE_SIZES,
  type CustomTypeLook,
} from "./entity-image";

/**
 * The picture at the top of a public infobox. It opens on the profile image;
 * an entity with several images gets a tab per image, named by its label.
 * Without gallery images it falls back to the entity's single image or icon.
 */
export function InfoboxGallery({
  gallery,
  imageUrl,
  type,
  itemType,
  name,
}: {
  gallery: WikiGalleryImage[];
  imageUrl: string | null;
  type: EntityType;
  /** An item's custom type, whose icon and color replace the item icon. */
  itemType?: CustomTypeLook | null;
  name: string;
}) {
  const profileIndex = Math.max(
    0,
    gallery.findIndex((image) => image.isProfile),
  );
  const [index, setIndex] = useState(profileIndex);
  const shown = gallery[index] ?? gallery[profileIndex];

  if (!shown) {
    return (
      <EntityPortrait
        imageUrl={imageUrl}
        type={type}
        itemType={itemType}
        name={name}
      />
    );
  }

  return (
    <figure className="border-b">
      <div
        id="infobox-gallery-panel"
        role={gallery.length > 1 ? "tabpanel" : undefined}
        className="relative aspect-[3/4] w-full overflow-hidden bg-muted"
      >
        {/* eslint-disable-next-line @next/next/no-img-element -- the API serves stored sizes; see responsiveImage */}
        <img
          key={shown.imageId}
          {...responsiveImage(shown.url, 640, INFOBOX_IMAGE_SIZES)}
          alt={shown.caption ?? shown.label ?? name}
          decoding="async"
          className={cn(
            "absolute inset-0 size-full",
            shown.width / shown.height >= 0.6 &&
              shown.width / shown.height <= 0.9
              ? "object-cover"
              : "object-contain",
          )}
        />
      </div>
      {(shown.caption || gallery.length > 1) && (
        <figcaption className="space-y-2 px-4 py-3 text-sm">
          {gallery.length > 1 && (
            <div
              role="tablist"
              aria-label={`Images of ${name}`}
              className="flex flex-wrap gap-1.5"
            >
              {gallery.map((image, i) => (
                <button
                  key={image.imageId}
                  type="button"
                  role="tab"
                  aria-selected={image.imageId === shown.imageId}
                  aria-controls="infobox-gallery-panel"
                  onClick={() => setIndex(i)}
                  className={cn(
                    "rounded-md border px-2 py-0.5 text-xs transition-colors",
                    image.imageId === shown.imageId
                      ? "border-foreground/40 text-foreground"
                      : "text-muted-foreground hover:bg-muted",
                  )}
                >
                  {image.label ?? `Image ${i + 1}`}
                </button>
              ))}
            </div>
          )}
          {shown.caption && (
            <p className="text-muted-foreground">{shown.caption}</p>
          )}
        </figcaption>
      )}
    </figure>
  );
}
