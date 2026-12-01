"use client";

import { useId, useState } from "react";
import type { WikiGalleryImage } from "@loreum/types";
import { GalleryLightbox } from "@/components/gallery/gallery-lightbox";
import { GalleryStage } from "@/components/gallery/gallery-stage";
import {
  GalleryThumbnails,
  thumbTabId,
} from "@/components/gallery/gallery-thumbnails";
import { EntityPortrait, INFOBOX_IMAGE_SIZES } from "./entity-image";

/**
 * The picture at the top of a public infobox. It opens on the profile image;
 * an entity with several images gets previous and next buttons and a strip
 * of thumbnails. Clicking the image opens a full-screen viewer. Without
 * gallery images it falls back to the entity's single image, if any.
 */
export function InfoboxGallery({
  gallery,
  imageUrl,
  name,
}: {
  gallery: WikiGalleryImage[];
  imageUrl: string | null;
  name: string;
}) {
  const profileIndex = Math.max(
    0,
    gallery.findIndex((image) => image.isProfile),
  );
  const [selected, setSelected] = useState(profileIndex);
  const [viewerOpen, setViewerOpen] = useState(false);
  const panelId = useId();
  const index = gallery[selected] ? selected : profileIndex;
  const shown = gallery[index];

  if (!shown) {
    return <EntityPortrait imageUrl={imageUrl} name={name} />;
  }

  return (
    <figure className="border-b">
      <div className="relative aspect-3/4 w-full bg-muted">
        <GalleryStage
          images={gallery}
          index={index}
          onSelect={setSelected}
          name={name}
          sizes={INFOBOX_IMAGE_SIZES}
          onOpen={() => setViewerOpen(true)}
          panelId={panelId}
          labelledBy={thumbTabId(panelId, shown.imageId)}
        />
      </div>
      {(shown.caption || gallery.length > 1) && (
        <figcaption className="space-y-3 px-4 py-3 text-sm">
          {gallery.length > 1 && (
            <GalleryThumbnails
              images={gallery}
              index={index}
              onSelect={setSelected}
              name={name}
              panelId={panelId}
            />
          )}
          {shown.caption && (
            <p className="text-muted-foreground">{shown.caption}</p>
          )}
        </figcaption>
      )}
      <GalleryLightbox
        images={gallery}
        index={index}
        onSelect={setSelected}
        name={name}
        open={viewerOpen}
        onOpenChange={setViewerOpen}
      />
    </figure>
  );
}
