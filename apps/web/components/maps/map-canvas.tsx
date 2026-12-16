"use client";

import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type PointerEvent as ReactPointerEvent,
} from "react";
import { Minus, Plus, Maximize } from "lucide-react";
import { Button } from "@loreum/ui/button";
import type { MapPin } from "@loreum/types";
import { imageSrc } from "@/lib/images";
import type { PlaceGroup } from "@/lib/maps/model";
import { cn } from "@/lib/utils";

/** A pan and zoom: image pixels are drawn at `scale`, offset by x and y. */
interface Viewport {
  x: number;
  y: number;
  scale: number;
}

const MIN_ZOOM_STEPS = 0.5;
const MAX_SCALE = 8;
const ZOOM_STEP = 1.4;
/** Pointer travel, in screen pixels, below which a press is a click. */
const CLICK_SLOP = 4;

export interface MapCanvasProps {
  imageId: string | null;
  /** The image's size in pixels. */
  width: number;
  height: number;
  name: string;
  pins: MapPin[];
  groups: PlaceGroup[];
  /** Legs of followed travelers' paths, each with its color. */
  paths: { color: string; legs: { from: MapPin; to: MapPin }[] }[];
  /** Places with an event or scene near the slider's time. */
  activePlaceIds: ReadonlySet<string>;
  selectedPinId: string | null;
  onSelectPin: (entityId: string | null) => void;
  /** While set, pins can be dragged, and a click on the map places this location. */
  editing?: {
    placing: { slug: string; name: string } | null;
    onPlace: (slug: string, x: number, y: number) => void;
    onMove: (slug: string, x: number, y: number) => void;
  };
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

/**
 * The map image with its pins, who is at each pin, and followed travelers'
 * paths. The image pans by dragging and zooms with the wheel, the buttons,
 * or a pinch; pins and markers keep their screen size at every zoom.
 */
export function MapCanvas({
  imageId,
  width,
  height,
  name,
  pins,
  groups,
  paths,
  activePlaceIds,
  selectedPinId,
  onSelectPin,
  editing,
}: MapCanvasProps) {
  const frame = useRef<HTMLDivElement>(null);
  const surface = useRef<HTMLDivElement>(null);
  const [viewport, setViewport] = useState<Viewport | null>(null);
  const [fitScale, setFitScale] = useState(1);
  // A pin being dragged, with where it is now on the image.
  const [dragging, setDragging] = useState<{
    slug: string;
    x: number;
    y: number;
  } | null>(null);
  const pointers = useRef(new Map<number, { x: number; y: number }>());
  const gesture = useRef<{
    startX: number;
    startY: number;
    moved: boolean;
    pinch: number | null;
  } | null>(null);

  const fit = useCallback(() => {
    const box = frame.current?.getBoundingClientRect();
    if (!box || box.width === 0 || width <= 0 || height <= 0) return;
    const scale = Math.min(box.width / width, box.height / height);
    setFitScale(scale);
    setViewport({
      scale,
      x: (box.width - width * scale) / 2,
      y: (box.height - height * scale) / 2,
    });
  }, [width, height]);

  useLayoutEffect(() => {
    fit();
  }, [fit]);

  useEffect(() => {
    const element = frame.current;
    if (!element || typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(() => {
      // Keeps the fit on resize only while the reader hasn't zoomed in.
      setViewport((current) =>
        current && current.scale > fitScale * 1.01 ? current : null,
      );
    });
    observer.observe(element);
    return () => observer.disconnect();
  }, [fitScale]);

  useEffect(() => {
    if (viewport === null) fit();
  }, [viewport, fit]);

  /** Zooms by `factor` keeping the screen point (px, py) still. */
  const zoomAt = useCallback(
    (factor: number, px: number, py: number) => {
      setViewport((current) => {
        if (!current) return current;
        const scale = clamp(
          current.scale * factor,
          fitScale * MIN_ZOOM_STEPS,
          Math.max(fitScale, 1) * MAX_SCALE,
        );
        const ratio = scale / current.scale;
        return {
          scale,
          x: px - (px - current.x) * ratio,
          y: py - (py - current.y) * ratio,
        };
      });
    },
    [fitScale],
  );

  // Wheel zoom needs a non-passive listener so the page doesn't scroll.
  useEffect(() => {
    const element = frame.current;
    if (!element) return;
    const onWheel = (event: WheelEvent) => {
      event.preventDefault();
      const box = element.getBoundingClientRect();
      zoomAt(
        Math.exp(-event.deltaY * 0.0015),
        event.clientX - box.left,
        event.clientY - box.top,
      );
    };
    element.addEventListener("wheel", onWheel, { passive: false });
    return () => element.removeEventListener("wheel", onWheel);
  }, [zoomAt]);

  const zoomCenter = (factor: number) => {
    const box = frame.current?.getBoundingClientRect();
    if (box) zoomAt(factor, box.width / 2, box.height / 2);
  };

  /** A screen point as a fraction of the image, clamped to it. */
  const toImage = (clientX: number, clientY: number) => {
    const box = surface.current?.getBoundingClientRect();
    if (!box || box.width === 0 || box.height === 0) return null;
    return {
      x: clamp((clientX - box.left) / box.width, 0, 1),
      y: clamp((clientY - box.top) / box.height, 0, 1),
    };
  };

  const onPointerDown = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (event.button !== 0) return;
    pointers.current.set(event.pointerId, {
      x: event.clientX,
      y: event.clientY,
    });
    event.currentTarget.setPointerCapture(event.pointerId);
    const all = [...pointers.current.values()];
    gesture.current = {
      startX: event.clientX,
      startY: event.clientY,
      moved: false,
      pinch:
        all.length === 2
          ? Math.hypot(all[0]!.x - all[1]!.x, all[0]!.y - all[1]!.y)
          : null,
    };
  };

  const onPointerMove = (event: ReactPointerEvent<HTMLDivElement>) => {
    const last = pointers.current.get(event.pointerId);
    if (!last || !gesture.current) return;
    const dx = event.clientX - last.x;
    const dy = event.clientY - last.y;
    pointers.current.set(event.pointerId, {
      x: event.clientX,
      y: event.clientY,
    });
    const g = gesture.current;
    if (
      Math.hypot(event.clientX - g.startX, event.clientY - g.startY) >
      CLICK_SLOP
    ) {
      g.moved = true;
    }
    if (dragging) {
      const at = toImage(event.clientX, event.clientY);
      if (at) setDragging({ ...dragging, ...at });
      return;
    }
    const all = [...pointers.current.values()];
    if (all.length === 2 && g.pinch !== null) {
      const distance = Math.hypot(all[0]!.x - all[1]!.x, all[0]!.y - all[1]!.y);
      const box = frame.current!.getBoundingClientRect();
      zoomAt(
        distance / g.pinch,
        (all[0]!.x + all[1]!.x) / 2 - box.left,
        (all[0]!.y + all[1]!.y) / 2 - box.top,
      );
      g.pinch = distance;
      return;
    }
    setViewport((current) =>
      current ? { ...current, x: current.x + dx, y: current.y + dy } : current,
    );
  };

  const onPointerUp = (event: ReactPointerEvent<HTMLDivElement>) => {
    pointers.current.delete(event.pointerId);
    const g = gesture.current;
    if (pointers.current.size > 0) return;
    gesture.current = null;
    if (dragging) {
      if (g?.moved) editing?.onMove(dragging.slug, dragging.x, dragging.y);
      setDragging(null);
      return;
    }
    if (g && !g.moved) {
      if (editing?.placing) {
        const at = toImage(event.clientX, event.clientY);
        if (at) editing.onPlace(editing.placing.slug, at.x, at.y);
      } else {
        onSelectPin(null);
      }
    }
  };

  const groupsByPin = new Map(
    groups.map((group) => [group.pin.entityId, group]),
  );
  const scale = viewport?.scale ?? fitScale;
  // The 1600-pixel copy is enough until the image is drawn wider than it.
  const pixelRatio =
    typeof window === "undefined" ? 1 : (window.devicePixelRatio ?? 1);
  const src =
    imageId === null
      ? null
      : width * scale * pixelRatio > 1600
        ? imageSrc(imageId)
        : imageSrc(imageId, 1600);

  return (
    <div className="relative h-full min-h-0 w-full overflow-hidden bg-muted/40">
      <div
        ref={frame}
        data-testid="map-frame"
        className={cn(
          "absolute inset-0 touch-none select-none",
          editing?.placing ? "cursor-crosshair" : "cursor-grab",
        )}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerUp}
        onPointerCancel={onPointerUp}
      >
        {viewport && (
          <div
            ref={surface}
            className="absolute top-0 left-0 origin-top-left"
            style={{
              width,
              height,
              transform: `translate(${viewport.x}px, ${viewport.y}px) scale(${viewport.scale})`,
            }}
          >
            {src && (
              // eslint-disable-next-line @next/next/no-img-element -- the API serves sized copies; next/image can't transform this layer
              <img
                src={src}
                alt={name}
                draggable={false}
                className="pointer-events-none block size-full max-w-none"
              />
            )}
            <svg
              aria-hidden
              className="pointer-events-none absolute inset-0 size-full overflow-visible"
              viewBox={`0 0 ${width} ${height}`}
            >
              <defs>
                {paths.map((path, index) => (
                  <marker
                    key={index}
                    id={`map-arrow-${index}`}
                    viewBox="0 0 10 10"
                    refX="9"
                    refY="5"
                    markerWidth="5"
                    markerHeight="5"
                    orient="auto-start-reverse"
                  >
                    <path d="M 0 0 L 10 5 L 0 10 z" fill={path.color} />
                  </marker>
                ))}
              </defs>
              {paths.map((path, index) =>
                path.legs.map((leg, legIndex) => (
                  <line
                    key={`${index}-${legIndex}`}
                    x1={leg.from.x * width}
                    y1={leg.from.y * height}
                    x2={leg.to.x * width}
                    y2={leg.to.y * height}
                    stroke={path.color}
                    strokeWidth={2.5}
                    strokeDasharray="6 4"
                    vectorEffect="non-scaling-stroke"
                    markerEnd={`url(#map-arrow-${index})`}
                  />
                )),
              )}
            </svg>
            {pins.map((pin) => {
              const moving = dragging?.slug === pin.slug ? dragging : null;
              const group = groupsByPin.get(pin.entityId);
              const selected = pin.entityId === selectedPinId;
              const active = activePlaceIds.has(pin.entityId);
              return (
                <div
                  key={pin.entityId}
                  className="absolute"
                  style={{
                    left: `${(moving?.x ?? pin.x) * 100}%`,
                    top: `${(moving?.y ?? pin.y) * 100}%`,
                    transform: `scale(${1 / scale})`,
                    transformOrigin: "0 0",
                  }}
                >
                  <button
                    type="button"
                    data-pin={pin.name}
                    aria-pressed={selected}
                    aria-label={`${pin.name}${group ? `, ${group.travelers.length} here` : ""}`}
                    // The marker's tip is the pinned point; the name sits
                    // beside the marker's head, so nothing covers the place.
                    className={cn(
                      "group absolute bottom-0 -left-2.5 flex items-start gap-1 whitespace-nowrap",
                      editing && "cursor-move",
                    )}
                    onPointerDown={(event) => {
                      event.stopPropagation();
                      onSelectPin(pin.entityId);
                      if (!editing || event.button !== 0) return;
                      frame.current?.setPointerCapture(event.pointerId);
                      pointers.current.set(event.pointerId, {
                        x: event.clientX,
                        y: event.clientY,
                      });
                      gesture.current = {
                        startX: event.clientX,
                        startY: event.clientY,
                        moved: false,
                        pinch: null,
                      };
                      setDragging({ slug: pin.slug, x: pin.x, y: pin.y });
                    }}
                    onClick={() => onSelectPin(pin.entityId)}
                  >
                    <svg
                      aria-hidden
                      viewBox="0 0 20 26"
                      className={cn(
                        "h-6.5 w-5 shrink-0 stroke-background stroke-[1.5] drop-shadow-sm",
                        active ? "fill-signal" : "fill-primary",
                      )}
                    >
                      <path d="M10 1C5 1 1 4.9 1 9.8 1 16 10 25 10 25s9-9 9-15.2C19 4.9 15 1 10 1z" />
                      <circle
                        cx="10"
                        cy="9.8"
                        r="3.2"
                        className="fill-background stroke-none"
                      />
                    </svg>
                    <span
                      className={cn(
                        "-mt-0.5 rounded-md border border-border/70 bg-background/95 px-2 py-0.5 text-sm font-semibold text-foreground shadow-md",
                        selected && "ring-2 ring-primary",
                      )}
                    >
                      {pin.name}
                    </span>
                  </button>
                  {group && (
                    <ul
                      aria-label={`At ${pin.name}`}
                      className="absolute top-1 left-0 flex -translate-x-1/2 flex-col items-center gap-0.5"
                    >
                      {group.travelers.slice(0, 4).map(({ traveler, dead }) => (
                        <li
                          key={traveler.id}
                          className={cn(
                            "rounded-sm border border-border/60 bg-background/95 px-1.5 text-xs leading-5 font-medium whitespace-nowrap text-foreground shadow-sm",
                            dead && "text-muted-foreground line-through",
                          )}
                        >
                          {traveler.name}
                        </li>
                      ))}
                      {group.travelers.length > 4 && (
                        <li className="rounded-sm border border-border/60 bg-background/95 px-1.5 text-xs leading-5 text-muted-foreground shadow-sm">
                          +{group.travelers.length - 4} more
                        </li>
                      )}
                    </ul>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </div>
      {imageId === null && (
        <p className="absolute inset-0 flex items-center justify-center text-sm text-muted-foreground">
          This map has no image yet.
        </p>
      )}
      <div className="absolute right-3 bottom-3 flex flex-col gap-1">
        <Button
          variant="outline"
          size="icon"
          aria-label="Zoom in"
          onClick={() => zoomCenter(ZOOM_STEP)}
        >
          <Plus />
        </Button>
        <Button
          variant="outline"
          size="icon"
          aria-label="Zoom out"
          onClick={() => zoomCenter(1 / ZOOM_STEP)}
        >
          <Minus />
        </Button>
        <Button
          variant="outline"
          size="icon"
          aria-label="Fit the map"
          onClick={fit}
        >
          <Maximize />
        </Button>
      </div>
    </div>
  );
}
