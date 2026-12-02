"use client";

import { useRef, type ReactNode } from "react";
import { ChevronLeft, ChevronRight, Expand } from "lucide-react";
import { cropStyle } from "@/lib/image-crop";
import { responsiveImage } from "@/lib/images";
import { cn } from "@/lib/utils";
import {
  arrowStep,
  fillsFrame,
  stepIndex,
  type GalleryPicture,
} from "./picture";

/** A horizontal touch movement at least this long, in pixels, is a swipe. */
const SWIPE_DISTANCE = 40;

/**
 * The large image of a gallery. It fills its positioned parent, which sets
 * the frame's shape and border. With two or more images it shows previous
 * and next buttons and the position ("2 / 5"), and it changes image on the
 * Left and Right keys and on a horizontal swipe. Clicking the image calls
 * `onOpen`, which opens the full-screen viewer.
 */
export function GalleryStage({
  images,
  index,
  onSelect,
  name,
  sizes,
  onOpen,
  panelId,
  labelledBy,
  children,
}: {
  images: GalleryPicture[];
  index: number;
  onSelect: (index: number) => void;
  /** The entity's name, the image's alt text when it has no caption or label. */
  name: string;
  /** How wide the frame is drawn; see responsiveImage. */
  sizes: string;
  onOpen: () => void;
  /** The id the thumbnail tabs point at. */
  panelId: string;
  /** The id of the selected thumbnail tab, which names this panel. */
  labelledBy?: string;
  /** Overlays drawn above the image, such as a saving notice. */
  children?: ReactNode;
}) {
  const shown = images[index];
  const count = images.length;
  const touchStart = useRef<{ x: number; y: number } | null>(null);
  // A swipe ends with a click on the image; that click must not open the
  // viewer.
  const swiped = useRef(false);

  if (!shown) return null;

  function step(offset: number) {
    onSelect(stepIndex(index, offset, count));
  }

  return (
    <div
      id={panelId}
      role={count > 1 ? "tabpanel" : undefined}
      aria-labelledby={count > 1 ? labelledBy : undefined}
      className="absolute inset-0 touch-pan-y overflow-hidden rounded-[inherit]"
      onKeyDown={(event) => {
        const offset = arrowStep(event.key);
        if (offset === null || count < 2) return;
        event.preventDefault();
        step(offset);
      }}
      onPointerDown={(event) => {
        if (event.pointerType === "mouse") return;
        touchStart.current = { x: event.clientX, y: event.clientY };
      }}
      onPointerCancel={() => {
        touchStart.current = null;
      }}
      onPointerUp={(event) => {
        const start = touchStart.current;
        touchStart.current = null;
        if (!start || count < 2) return;
        const dx = event.clientX - start.x;
        const dy = event.clientY - start.y;
        if (Math.abs(dx) < SWIPE_DISTANCE || Math.abs(dx) < Math.abs(dy)) {
          return;
        }
        swiped.current = true;
        step(dx < 0 ? 1 : -1);
      }}
    >
      {/* Loaded directly from the API, so the browser sends the session
          cookie a private world's images need. */}
      {/* eslint-disable-next-line @next/next/no-img-element -- the API serves stored sizes; see responsiveImage */}
      <img
        key={shown.imageId}
        {...responsiveImage(shown.url, 640, sizes)}
        alt={shown.caption ?? shown.label ?? name}
        decoding="async"
        draggable={false}
        className={cn(
          "absolute inset-0 size-full select-none",
          fillsFrame(shown) ? "object-cover" : "object-contain",
        )}
        style={fillsFrame(shown) ? cropStyle(shown.crop) : undefined}
      />
      <button
        type="button"
        aria-label="View full size"
        aria-haspopup="dialog"
        onClick={() => {
          if (swiped.current) {
            swiped.current = false;
            return;
          }
          onOpen();
        }}
        className="group/open absolute inset-0 size-full cursor-zoom-in rounded-[inherit] outline-none focus-visible:ring-3 focus-visible:ring-ring/60 focus-visible:ring-inset"
      >
        <span
          aria-hidden
          className="absolute top-2.5 right-2.5 flex size-7 items-center justify-center rounded-full bg-background/75 text-foreground opacity-80 shadow-sm backdrop-blur-sm transition-opacity group-hover/open:opacity-100"
        >
          <Expand className="size-3.5" />
        </span>
      </button>
      {count > 1 && (
        <>
          <StageArrow side="left" onClick={() => step(-1)} />
          <StageArrow side="right" onClick={() => step(1)} />
          <span
            aria-hidden
            className="pointer-events-none absolute bottom-2.5 left-1/2 -translate-x-1/2 rounded-full bg-background/75 px-2 py-0.5 text-xs font-medium text-foreground tabular-nums shadow-sm backdrop-blur-sm"
          >
            {index + 1} / {count}
          </span>
          <span className="sr-only" aria-live="polite">
            {`Image ${index + 1} of ${count}`}
          </span>
        </>
      )}
      {children}
    </div>
  );
}

function StageArrow({
  side,
  onClick,
}: {
  side: "left" | "right";
  onClick: () => void;
}) {
  const Icon = side === "left" ? ChevronLeft : ChevronRight;
  return (
    <button
      type="button"
      aria-label={side === "left" ? "Previous image" : "Next image"}
      onClick={onClick}
      className={cn(
        "absolute top-1/2 flex size-9 -translate-y-1/2 cursor-pointer items-center justify-center rounded-full border bg-background/80 text-foreground shadow-sm backdrop-blur-sm transition-colors outline-none hover:bg-background focus-visible:ring-3 focus-visible:ring-ring/60",
        side === "left" ? "left-2" : "right-2",
      )}
    >
      <Icon aria-hidden className="size-5" />
    </button>
  );
}
