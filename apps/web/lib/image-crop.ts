import type { CSSProperties } from "react";
import type { ImageCrop } from "@loreum/types";

/** The crop every frame uses until the user repositions an image. */
export const CENTERED: ImageCrop = { x: 50, y: 50 };

/**
 * The style that positions a cropped (object-fit: cover) image. Without a
 * crop, such as for an external image URL, the browser centers it.
 */
export function cropStyle(
  crop: ImageCrop | null | undefined,
): CSSProperties | undefined {
  return crop ? { objectPosition: `${crop.x}% ${crop.y}%` } : undefined;
}

/**
 * How far an image drawn with object-fit: cover overflows a frame, in
 * pixels, on each axis. Only an axis that overflows can be repositioned.
 */
export function coverOverflow(
  image: { width: number; height: number },
  frame: { width: number; height: number },
): { x: number; y: number } {
  const scale = Math.max(
    frame.width / image.width,
    frame.height / image.height,
  );
  return {
    x: Math.max(0, image.width * scale - frame.width),
    y: Math.max(0, image.height * scale - frame.height),
  };
}

/** Overflow below this many pixels is rounding, not a crop. */
const MIN_OVERFLOW = 1;

const clamp = (value: number) =>
  Math.round(Math.min(100, Math.max(0, value)) * 10) / 10;

/**
 * The crop after dragging the image by (dx, dy) pixels from where a drag
 * started. Dragging the image down shows more of its top, so y falls; an
 * axis without overflow keeps its value.
 */
export function cropAfterDrag(
  start: ImageCrop,
  delta: { dx: number; dy: number },
  overflow: { x: number; y: number },
): ImageCrop {
  return {
    x:
      overflow.x < MIN_OVERFLOW
        ? start.x
        : clamp(start.x - (delta.dx / overflow.x) * 100),
    y:
      overflow.y < MIN_OVERFLOW
        ? start.y
        : clamp(start.y - (delta.dy / overflow.y) * 100),
  };
}

/** The crop after nudging it by `step` percent with an arrow key, or null for other keys. */
export function cropAfterKey(
  crop: ImageCrop,
  key: string,
  step: number,
  overflow: { x: number; y: number },
): ImageCrop | null {
  const canX = overflow.x >= MIN_OVERFLOW;
  const canY = overflow.y >= MIN_OVERFLOW;
  // Arrow keys move the image the way a drag would: Up shows more of the bottom.
  if (key === "ArrowUp" && canY) return { ...crop, y: clamp(crop.y + step) };
  if (key === "ArrowDown" && canY) return { ...crop, y: clamp(crop.y - step) };
  if (key === "ArrowLeft" && canX) return { ...crop, x: clamp(crop.x + step) };
  if (key === "ArrowRight" && canX) return { ...crop, x: clamp(crop.x - step) };
  return null;
}

/** Whether a frame of this shape crops the image at all. */
export function cropsImage(
  image: { width: number; height: number },
  frameAspect: number,
): boolean {
  const ratio = image.width / image.height;
  return Math.abs(ratio - frameAspect) / frameAspect > 0.01;
}
