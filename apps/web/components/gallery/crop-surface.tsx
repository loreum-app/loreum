"use client";

import { useRef } from "react";
import { Move } from "lucide-react";
import type { ImageCrop } from "@loreum/types";
import { responsiveImage } from "@/lib/images";
import {
  coverOverflow,
  cropAfterDrag,
  cropAfterKey,
  cropStyle,
} from "@/lib/image-crop";
import { cn } from "@/lib/utils";

/**
 * An image drawn cropped (object-fit: cover) in its positioned parent, which
 * the user drags, or moves with the arrow keys, to choose which part stays in
 * view. Only an axis that overflows the frame moves: a tall image moves up
 * and down, a wide one left and right. Arrow keys move 2%, or 10% with Shift.
 */
export function CropSurface({
  image,
  crop,
  onChange,
  sizes,
  label,
  describedBy,
  className,
}: {
  image: { url: string; width: number; height: number };
  crop: ImageCrop;
  onChange: (crop: ImageCrop) => void;
  /** How wide the surface is drawn; see responsiveImage. */
  sizes: string;
  /** The accessible name, e.g. "Image position in the gallery frame". */
  label: string;
  /** The id of the visible instructions. */
  describedBy?: string;
  className?: string;
}) {
  const surface = useRef<HTMLDivElement>(null);
  const drag = useRef<{
    pointerId: number;
    x: number;
    y: number;
    start: ImageCrop;
  } | null>(null);

  function overflow() {
    const rect = surface.current?.getBoundingClientRect();
    return rect
      ? coverOverflow(image, { width: rect.width, height: rect.height })
      : { x: 0, y: 0 };
  }

  return (
    <div
      ref={surface}
      role="group"
      tabIndex={0}
      aria-label={label}
      aria-describedby={describedBy}
      className={cn(
        "absolute inset-0 cursor-grab touch-none overflow-hidden rounded-[inherit] outline-none select-none focus-visible:ring-3 focus-visible:ring-ring/60 focus-visible:ring-inset active:cursor-grabbing",
        className,
      )}
      onPointerDown={(event) => {
        if (event.button !== 0) return;
        event.currentTarget.setPointerCapture(event.pointerId);
        drag.current = {
          pointerId: event.pointerId,
          x: event.clientX,
          y: event.clientY,
          start: crop,
        };
      }}
      onPointerMove={(event) => {
        const current = drag.current;
        if (!current || current.pointerId !== event.pointerId) return;
        onChange(
          cropAfterDrag(
            current.start,
            { dx: event.clientX - current.x, dy: event.clientY - current.y },
            overflow(),
          ),
        );
      }}
      onPointerUp={() => {
        drag.current = null;
      }}
      onPointerCancel={() => {
        drag.current = null;
      }}
      onKeyDown={(event) => {
        const next = cropAfterKey(
          crop,
          event.key,
          event.shiftKey ? 10 : 2,
          overflow(),
        );
        if (!next) return;
        event.preventDefault();
        onChange(next);
      }}
    >
      {/* eslint-disable-next-line @next/next/no-img-element -- the API serves stored sizes; see responsiveImage */}
      <img
        {...responsiveImage(image.url, 640, sizes)}
        alt=""
        draggable={false}
        className="pointer-events-none absolute inset-0 size-full object-cover"
        style={cropStyle(crop)}
      />
      <span
        aria-hidden
        className="pointer-events-none absolute top-2 right-2 flex size-6 items-center justify-center rounded-full bg-background/75 text-foreground shadow-sm backdrop-blur-sm"
      >
        <Move className="size-3.5" />
      </span>
    </div>
  );
}
