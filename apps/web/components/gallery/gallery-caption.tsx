import type { GalleryPicture } from "./picture";

/**
 * The label and caption of the shown image, drawn inside the gallery's frame
 * directly under the picture, so they read as part of it. Renders nothing
 * for an image with neither.
 */
export function GalleryCaption({ image }: { image: GalleryPicture }) {
  if (!image.label && !image.caption) return null;
  return (
    <figcaption className="border-t px-4 py-2.5 text-sm">
      {image.label && <p className="font-medium">{image.label}</p>}
      {image.caption && (
        <p className="text-muted-foreground">{image.caption}</p>
      )}
    </figcaption>
  );
}
