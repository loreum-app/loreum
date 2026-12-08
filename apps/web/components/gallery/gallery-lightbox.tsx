"use client";

import { useEffect, useRef, useState } from "react";
import { ChevronLeft, ChevronRight, X, ZoomIn, ZoomOut } from "lucide-react";
import { Button } from "@loreum/ui/button";
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogTitle,
} from "@loreum/ui/dialog";
import { responsiveImage, sizedImageUrl } from "@/lib/images";
import { cn } from "@/lib/utils";
import { arrowStep, stepIndex, type GalleryPicture } from "./picture";

/** Zoom applied by a click or by the zoom button. */
const CLICK_ZOOM = 2.5;
const MAX_ZOOM = 4;
/** A pointer that moves less than this, in pixels, made a click. */
const CLICK_SLOP = 4;
const SWIPE_DISTANCE = 50;

/**
 * How the image is zoomed: `scale` 1 fits it to the viewer, and `x` and `y`
 * are its offset in pixels from the centre.
 */
export interface ZoomView {
  scale: number;
  x: number;
  y: number;
}

const FIT: ZoomView = { scale: 1, x: 0, y: 0 };

interface Size {
  width: number;
  height: number;
}

function clamp(value: number, min: number, max: number) {
  return Math.min(max, Math.max(min, value));
}

/**
 * `view` moved to offset (x, y), kept so the zoomed image still covers the
 * viewer: it can move by at most the amount the zoom made it larger.
 */
export function panTo(view: ZoomView, x: number, y: number, area: Size) {
  const maxX = ((view.scale - 1) * area.width) / 2;
  const maxY = ((view.scale - 1) * area.height) / 2;
  return {
    scale: view.scale,
    x: clamp(x, -maxX, maxX),
    y: clamp(y, -maxY, maxY),
  };
}

/**
 * `view` zoomed to `scale` (between 1 and MAX_ZOOM) around `point`, an
 * offset in pixels from the viewer's centre. The image under the point
 * stays under it.
 */
export function zoomAt(
  view: ZoomView,
  scale: number,
  point: { x: number; y: number },
  area: Size,
): ZoomView {
  const next = clamp(scale, 1, MAX_ZOOM);
  if (next === 1) return FIT;
  const ratio = next / view.scale;
  return panTo(
    { ...view, scale: next },
    point.x - (point.x - view.x) * ratio,
    point.y - (point.y - view.y) * ratio,
    area,
  );
}

/**
 * The gallery's full-screen viewer: the large image with its label and
 * caption, previous and next buttons, and the Left and Right keys. A click,
 * the zoom button, the mouse wheel, or a pinch zooms; dragging pans the
 * zoomed image. A swipe changes image when it is not zoomed. Escape closes.
 */
export function GalleryLightbox({
  images,
  index,
  onSelect,
  name,
  open,
  onOpenChange,
}: {
  images: GalleryPicture[];
  index: number;
  onSelect: (index: number) => void;
  name: string;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const [view, setView] = useState<ZoomView>(FIT);
  const shown = images[index];
  const count = images.length;

  if (!shown) return null;

  function step(offset: number) {
    setView(FIT);
    onSelect(stepIndex(index, offset, count));
  }

  const zoomed = view.scale > 1;
  const title = shown.label ?? name;

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (!next) setView(FIT);
        onOpenChange(next);
      }}
    >
      <DialogContent
        showCloseButton={false}
        className="inset-0 top-0 left-0 flex h-dvh w-screen max-w-none translate-x-0 translate-y-0 flex-col gap-0 rounded-none bg-scrim p-0 text-scrim-foreground ring-0 sm:max-w-none"
        onKeyDown={(event) => {
          const offset = arrowStep(event.key);
          if (offset === null || count < 2) return;
          event.preventDefault();
          step(offset);
        }}
      >
        <div className="flex items-center gap-3 px-4 py-3">
          <div className="min-w-0 flex-1">
            <DialogTitle className="truncate text-sm font-medium">
              {title}
            </DialogTitle>
            {count > 1 && (
              <p className="mt-1 text-xs text-scrim-foreground/70 tabular-nums">
                {index + 1} / {count}
              </p>
            )}
          </div>
          <Button
            variant="ghost"
            size="icon"
            aria-label={zoomed ? "Zoom out" : "Zoom in"}
            className="text-scrim-foreground hover:bg-scrim-foreground/10 hover:text-scrim-foreground focus-visible:border-transparent focus-visible:ring-scrim-foreground/60 dark:hover:bg-scrim-foreground/10"
            onClick={() =>
              setView(zoomed ? FIT : { scale: CLICK_ZOOM, x: 0, y: 0 })
            }
          >
            {zoomed ? <ZoomOut /> : <ZoomIn />}
          </Button>
          <DialogClose
            render={
              <Button
                variant="ghost"
                size="icon"
                aria-label="Close"
                className="text-scrim-foreground hover:bg-scrim-foreground/10 hover:text-scrim-foreground focus-visible:border-transparent focus-visible:ring-scrim-foreground/60 dark:hover:bg-scrim-foreground/10"
              />
            }
          >
            <X />
          </DialogClose>
        </div>

        <div className="relative min-h-0 flex-1">
          <ZoomableImage
            key={shown.imageId}
            image={shown}
            alt={shown.caption ?? shown.label ?? name}
            view={view}
            onViewChange={setView}
            onSwipe={count > 1 ? step : undefined}
          />
          {count > 1 && (
            <>
              <LightboxArrow side="left" onClick={() => step(-1)} />
              <LightboxArrow side="right" onClick={() => step(1)} />
            </>
          )}
        </div>

        {shown.caption ? (
          <DialogDescription className="mx-auto w-full max-w-3xl px-4 py-3 text-center text-sm text-scrim-foreground/85">
            {shown.caption}
          </DialogDescription>
        ) : (
          <div className="h-4" />
        )}
      </DialogContent>
    </Dialog>
  );
}

function LightboxArrow({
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
        "absolute top-1/2 flex size-11 -translate-y-1/2 cursor-pointer items-center justify-center rounded-full bg-scrim/55 text-scrim-foreground transition-colors outline-none hover:bg-scrim/75 focus-visible:ring-3 focus-visible:ring-scrim-foreground/60",
        side === "left" ? "left-3" : "right-3",
      )}
    >
      <Icon aria-hidden className="size-6" />
    </button>
  );
}

/** The pointer gesture in progress on the image. */
interface Gesture {
  start: { x: number; y: number };
  origin: ZoomView;
  moved: boolean;
  /** Set while two pointers pinch: their distance and the zoom at the start. */
  pinch: { distance: number; scale: number } | null;
}

function ZoomableImage({
  image,
  alt,
  view,
  onViewChange,
  onSwipe,
}: {
  image: GalleryPicture;
  alt: string;
  view: ZoomView;
  onViewChange: (update: (view: ZoomView) => ZoomView) => void;
  /** Called with 1 for a swipe to the left (next) and -1 to the right. */
  onSwipe?: (offset: number) => void;
}) {
  const area = useRef<HTMLDivElement>(null);
  const pointers = useRef(new Map<number, { x: number; y: number }>());
  const gesture = useRef<Gesture | null>(null);

  function measure() {
    const rect = area.current!.getBoundingClientRect();
    return {
      size: { width: rect.width, height: rect.height },
      centre: { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 },
    };
  }

  // React registers wheel listeners as passive, and a passive listener
  // cannot stop the page from scrolling, so this one is added directly.
  useEffect(() => {
    const element = area.current;
    if (!element) return;
    const onWheel = (event: WheelEvent) => {
      event.preventDefault();
      const rect = element.getBoundingClientRect();
      const lines = event.deltaMode === WheelEvent.DOM_DELTA_LINE ? 16 : 1;
      const factor = Math.exp(-event.deltaY * lines * 0.002);
      const point = {
        x: event.clientX - (rect.left + rect.width / 2),
        y: event.clientY - (rect.top + rect.height / 2),
      };
      onViewChange((current) =>
        zoomAt(current, current.scale * factor, point, {
          width: rect.width,
          height: rect.height,
        }),
      );
    };
    element.addEventListener("wheel", onWheel, { passive: false });
    return () => element.removeEventListener("wheel", onWheel);
  }, [onViewChange]);

  function pinchDistance() {
    const [a, b] = [...pointers.current.values()];
    return a && b ? Math.hypot(a.x - b.x, a.y - b.y) : 0;
  }

  return (
    <div
      ref={area}
      className={cn(
        "absolute inset-0 touch-none overflow-hidden select-none",
        view.scale > 1
          ? "cursor-grab active:cursor-grabbing"
          : "cursor-zoom-in",
      )}
      onPointerDown={(event) => {
        if (event.pointerType === "mouse" && event.button !== 0) return;
        event.currentTarget.setPointerCapture(event.pointerId);
        const point = { x: event.clientX, y: event.clientY };
        pointers.current.set(event.pointerId, point);
        if (pointers.current.size === 1) {
          gesture.current = {
            start: point,
            origin: view,
            moved: false,
            pinch: null,
          };
        } else if (pointers.current.size === 2 && gesture.current) {
          gesture.current.moved = true;
          gesture.current.pinch = {
            distance: pinchDistance(),
            scale: view.scale,
          };
        }
      }}
      onPointerMove={(event) => {
        const current = gesture.current;
        if (!current || !pointers.current.has(event.pointerId)) return;
        pointers.current.set(event.pointerId, {
          x: event.clientX,
          y: event.clientY,
        });
        const { size, centre } = measure();
        if (current.pinch && pointers.current.size >= 2) {
          const [a, b] = [...pointers.current.values()];
          const midpoint = {
            x: (a!.x + b!.x) / 2 - centre.x,
            y: (a!.y + b!.y) / 2 - centre.y,
          };
          const scale =
            (current.pinch.scale * pinchDistance()) / current.pinch.distance;
          onViewChange((v) => zoomAt(v, scale, midpoint, size));
          return;
        }
        const dx = event.clientX - current.start.x;
        const dy = event.clientY - current.start.y;
        if (Math.hypot(dx, dy) > CLICK_SLOP) current.moved = true;
        if (current.origin.scale > 1) {
          onViewChange((v) =>
            panTo(v, current.origin.x + dx, current.origin.y + dy, size),
          );
        }
      }}
      onPointerUp={(event) => {
        const current = gesture.current;
        pointers.current.delete(event.pointerId);
        if (!current) return;
        if (pointers.current.size > 0) {
          // One finger of a pinch lifted: carry on as a pan from here.
          const [rest] = [...pointers.current.values()];
          gesture.current = {
            start: rest!,
            origin: view,
            moved: true,
            pinch: null,
          };
          return;
        }
        gesture.current = null;
        const dx = event.clientX - current.start.x;
        const dy = event.clientY - current.start.y;
        if (!current.moved) {
          const { size, centre } = measure();
          const point = {
            x: event.clientX - centre.x,
            y: event.clientY - centre.y,
          };
          onViewChange((v) =>
            v.scale > 1 ? FIT : zoomAt(v, CLICK_ZOOM, point, size),
          );
        } else if (
          onSwipe &&
          !current.pinch &&
          current.origin.scale === 1 &&
          Math.abs(dx) >= SWIPE_DISTANCE &&
          Math.abs(dx) > Math.abs(dy)
        ) {
          onSwipe(dx < 0 ? 1 : -1);
        }
      }}
      onPointerCancel={(event) => {
        pointers.current.delete(event.pointerId);
        if (pointers.current.size === 0) gesture.current = null;
      }}
    >
      <div
        className="pointer-events-none absolute inset-0"
        style={{
          transform: `translate(${view.x}px, ${view.y}px) scale(${view.scale})`,
        }}
      >
        {/* The 640px copy the gallery frame already loaded, shown while the
            large copy loads over it, so the viewer never opens empty. */}
        {/* eslint-disable-next-line @next/next/no-img-element -- the API serves stored sizes; see responsiveImage */}
        <img
          src={sizedImageUrl(image.url, 640)}
          alt=""
          aria-hidden
          draggable={false}
          className="absolute inset-0 size-full object-contain"
        />
        {/* eslint-disable-next-line @next/next/no-img-element -- the API serves stored sizes; see responsiveImage */}
        <img
          {...responsiveImage(image.url, 1600, "100vw")}
          alt={alt}
          decoding="async"
          draggable={false}
          className="absolute inset-0 size-full object-contain"
        />
      </div>
    </div>
  );
}
