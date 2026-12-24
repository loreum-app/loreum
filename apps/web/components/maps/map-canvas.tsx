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
import type { MapPin, MapPoint, MapRoute } from "@loreum/types";
import { imageSrc } from "@/lib/images";
import { waypointInsertIndex, type PlaceGroup } from "@/lib/maps/model";
import { cn } from "@/lib/utils";
import {
  JoinRing,
  RegionHandles,
  RegionNames,
  RegionShapes,
  TracedCorners,
  type CanvasRegions,
} from "./map-region-layer";
import type { RegionHandle } from "@/lib/maps/region-shapes";
import type { PointerPlacing } from "./use-region-editor";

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
/** Two presses on one route handle this close together remove it. */
const DOUBLE_PRESS_MS = 400;

/** A route being drawn: the pin it starts at, and the waypoints so far. */
export interface RouteDraft {
  from: MapPin | null;
  waypoints: MapPoint[];
}

/**
 * A line being traced by clicks: the way of a journey, a scale line, a
 * measurement, or a region's border. Clicks on the map add points; a click on
 * a pin calls onPin when it is given and otherwise adds the pin's point.
 */
export interface Tracing {
  /** Where the line starts, such as a journey's from pin; null for none. */
  start: MapPoint | null;
  points: MapPoint[];
  onAdd: (point: MapPoint, placing: PointerPlacing) => void;
  onPin?: (pin: MapPin) => void;
  /**
   * True once the line has every point it needs, such as a scale's two ends:
   * the line stops following the pointer and the map takes no more points.
   */
  complete?: boolean;
  /**
   * Set while the line is a region's border: its corners are marked, clicks
   * pass through pins, and the line's end goes where `joining` says the
   * pointer's point would join a neighbor.
   */
  region?: {
    joining: (point: MapPoint, placing: PointerPlacing) => MapPoint | null;
  };
}

/** Travelers drawn together part way along a journey. */
export interface MovingMarker {
  key: string;
  point: MapPoint;
  travelers: { id: string; name: string; dead: boolean }[];
}

/** How many names a list under a pin or on the road shows before "+N more". */
const LISTED_NAMES = 4;

/** Something being dragged, with where it is now on the image. */
type Drag =
  | { kind: "pin"; slug: string; x: number; y: number }
  | { kind: "waypoint"; routeId: string; index: number; x: number; y: number }
  | {
      kind: "region";
      handle: RegionHandle;
      /** False until the pointer moves far enough to be a drag. */
      grabbed: boolean;
      x: number;
      y: number;
    };

/** Points as an SVG polyline's points, in image pixels. */
function svgPoints(
  points: readonly MapPoint[],
  width: number,
  height: number,
): string {
  return points.map((p) => `${p.x * width},${p.y * height}`).join(" ");
}

export interface MapCanvasProps {
  imageId: string | null;
  /** The image's size in pixels. */
  width: number;
  height: number;
  name: string;
  pins: MapPin[];
  groups: PlaceGroup[];
  /** Routes between pins, drawn under the pins and paths. */
  routes: MapRoute[];
  /** Routes drawn faintly, such as roads nobody in focus travels. */
  dimmedRouteIds?: ReadonlySet<string>;
  /** Areas drawn under the routes and pins. */
  regions?: CanvasRegions;
  /** Legs of followed travelers' paths, each with its color. */
  paths: { color: string; legs: { points: MapPoint[] }[] }[];
  /** Places with an event or scene near the slider's time. */
  activePlaceIds: ReadonlySet<string>;
  /** Travelers on the way on journeys, drawn where they are on the road. */
  movers?: MovingMarker[];
  /** Draws the names beside pins; pins stay either way. */
  showPlaceNames?: boolean;
  /** Lists who is at each pin and on the road. */
  showPeopleNames?: boolean;
  /** While set, clicks trace a line instead of selecting or editing. */
  tracing?: Tracing | null;
  selectedPinId: string | null;
  onSelectPin: (entityId: string | null) => void;
  selectedRouteId: string | null;
  onSelectRoute: (routeId: string | null) => void;
  /**
   * While set, routes can be drawn and the selected route's waypoints can be
   * dragged, added, and removed; with movesPins, pins can also be dragged and
   * a click on the map places the location being placed.
   */
  editing?: {
    /** Pins can be dragged; otherwise a press on a pin only selects it. */
    movesPins: boolean;
    placing: { slug: string; name: string } | null;
    onPlace: (slug: string, x: number, y: number) => void;
    onMove: (slug: string, x: number, y: number) => void;
    /**
     * While set, clicks draw a route: a pin starts it, clicks on the map
     * add waypoints, and another pin ends it.
     */
    drawing: RouteDraft | null;
    onDraw: (draft: RouteDraft) => void;
    onFinishDraw: (from: MapPin, to: MapPin, waypoints: MapPoint[]) => void;
    /** A route's new waypoints, in order from its fromEntityId pin. */
    onReshape: (routeId: string, waypoints: MapPoint[]) => void;
  };
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

/**
 * The map image with its regions, pins, who is at each pin, the routes
 * between pins, and followed travelers' paths. The image pans by dragging and zooms with
 * the wheel, the buttons, or a pinch; pins, markers, route lines, and route
 * handles keep their screen size at every zoom.
 */
export function MapCanvas({
  imageId,
  width,
  height,
  name,
  pins,
  groups,
  routes,
  dimmedRouteIds,
  regions,
  paths,
  activePlaceIds,
  movers = [],
  showPlaceNames = true,
  showPeopleNames = true,
  tracing = null,
  selectedPinId,
  onSelectPin,
  selectedRouteId,
  onSelectRoute,
  editing,
}: MapCanvasProps) {
  const frame = useRef<HTMLDivElement>(null);
  const surface = useRef<HTMLDivElement>(null);
  const [viewport, setViewport] = useState<Viewport | null>(null);
  const [fitScale, setFitScale] = useState(1);
  const [dragging, setDragging] = useState<Drag | null>(null);
  // Where the pointer is while a route is being drawn, for its last segment.
  const [hover, setHover] = useState<MapPoint | null>(null);
  // Where that pointer would join a neighboring region's border.
  const [joinsAt, setJoinsAt] = useState<MapPoint | null>(null);
  const drawing = editing?.drawing ?? null;
  // The last press on a route handle. Presses are counted here because the
  // frame captures the pointer, so the handle itself gets no dblclick.
  const lastHandlePress = useRef<{ key: string; time: number } | null>(null);
  const pointers = useRef(new Map<number, { x: number; y: number }>());
  const gesture = useRef<{
    startX: number;
    startY: number;
    moved: boolean;
    pinch: number | null;
    /** The region pressed on, selected when the press is a click. */
    regionId: string | null;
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

  const placing = (event: { altKey: boolean }): PointerPlacing => ({
    free: event.altKey,
    imagePixels: 1 / (viewport?.scale ?? fitScale),
  });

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
      // The frame captures the pointer, so the release doesn't say which
      // region is under it.
      regionId:
        event.target instanceof Element
          ? (event.target
              .closest("[data-region]")
              ?.getAttribute("data-region") ?? null)
          : null,
    };
  };

  const onPointerMove = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (
      (drawing?.from ||
        (!tracing?.complete &&
          (tracing?.start || tracing?.points.length || tracing?.region))) &&
      pointers.current.size === 0
    ) {
      const at = toImage(event.clientX, event.clientY);
      const joined = at && tracing?.region?.joining(at, placing(event));
      setJoinsAt(joined ?? null);
      setHover(joined ?? at);
    }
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
      if (!at) return;
      if (dragging.kind === "region") {
        if (!g.moved) return;
        if (!dragging.grabbed) regions?.handles?.onGrab(dragging.handle);
        regions?.handles?.onDrag(at, placing(event));
        setDragging({ ...dragging, grabbed: true, ...at });
        return;
      }
      setDragging({ ...dragging, ...at });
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
      if (g?.moved) finishDrag(dragging);
      setDragging(null);
      return;
    }
    if (g && !g.moved) {
      const at = toImage(event.clientX, event.clientY);
      if (tracing) {
        setJoinsAt(null);
        if (at && !tracing.complete) tracing.onAdd(at, placing(event));
      } else if (drawing) {
        if (drawing.from && at) {
          editing?.onDraw({
            from: drawing.from,
            waypoints: [...drawing.waypoints, at],
          });
        }
      } else if (editing?.placing) {
        if (at) editing.onPlace(editing.placing.slug, at.x, at.y);
      } else if (g.regionId !== null && regions) {
        regions.onSelect(g.regionId);
      } else {
        onSelectPin(null);
        onSelectRoute(null);
        regions?.onSelect(null);
      }
    }
  };

  const finishDrag = (drag: Drag) => {
    if (drag.kind === "region") {
      regions?.handles?.onDrop();
      return;
    }
    if (drag.kind === "pin") {
      editing?.onMove(drag.slug, drag.x, drag.y);
      return;
    }
    const route = routes.find((r) => r.id === drag.routeId);
    if (!route) return;
    editing?.onReshape(
      route.id,
      route.waypoints.map((point, index) =>
        index === drag.index ? { x: drag.x, y: drag.y } : point,
      ),
    );
  };

  /** Starts dragging from a pointer press on a pin or a route handle. */
  const startDrag = (event: ReactPointerEvent<Element>, drag: Drag): void => {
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
      regionId: null,
    };
    setDragging(drag);
  };

  /** A press on a region's corner drags it, and a second soon after removes it. */
  const pressRegionHandle = (
    event: ReactPointerEvent<Element>,
    handle: RegionHandle,
  ) => {
    event.stopPropagation();
    if (event.button !== 0) return;
    const key = `${handle.shapeId}:${handle.kind}:${handle.index}`;
    const last = lastHandlePress.current;
    if (
      handle.kind === "corner" &&
      last?.key === key &&
      event.timeStamp - last.time < DOUBLE_PRESS_MS
    ) {
      lastHandlePress.current = null;
      regions?.handles?.onRemove(handle);
      return;
    }
    lastHandlePress.current = { key, time: event.timeStamp };
    startDrag(event, { kind: "region", handle, grabbed: false, x: 0, y: 0 });
  };

  /** A press on a pin while a route is being drawn starts or ends it. */
  const drawFromPin = (pin: MapPin) => {
    if (!drawing || !editing) return;
    if (!drawing.from) {
      editing.onDraw({ from: pin, waypoints: [] });
    } else if (drawing.from.entityId !== pin.entityId) {
      editing.onFinishDraw(drawing.from, pin, drawing.waypoints);
    }
  };

  // Where each pin is drawn, following a pin being dragged.
  const pinPoint = (pin: MapPin): MapPoint =>
    dragging?.kind === "pin" && dragging.slug === pin.slug
      ? { x: dragging.x, y: dragging.y }
      : { x: pin.x, y: pin.y };
  const pinsById = new Map(pins.map((pin) => [pin.entityId, pin]));
  const routeLines = routes.flatMap((route) => {
    const from = pinsById.get(route.fromEntityId);
    const to = pinsById.get(route.toEntityId);
    if (!from || !to) return [];
    const waypoints = route.waypoints.map((point, index) =>
      dragging?.kind === "waypoint" &&
      dragging.routeId === route.id &&
      dragging.index === index
        ? { x: dragging.x, y: dragging.y }
        : point,
    );
    return [
      {
        route,
        waypoints,
        line: [pinPoint(from), ...waypoints, pinPoint(to)],
      },
    ];
  });
  const selectedLine = routeLines.find(
    (line) => line.route.id === selectedRouteId,
  );
  const tracedPoints = tracing
    ? [...(tracing.start ? [tracing.start] : []), ...tracing.points]
    : null;
  const draftLine = tracedPoints
    ? tracedPoints.length > 0
      ? [...tracedPoints, ...(hover && !tracing?.complete ? [hover] : [])]
      : null
    : drawing?.from
      ? [
          pinPoint(drawing.from),
          ...drawing.waypoints,
          ...(hover ? [hover] : []),
        ]
      : null;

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
          editing?.placing || drawing || (tracing && !tracing.complete)
            ? "cursor-crosshair"
            : "cursor-grab",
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
              className="pointer-events-none absolute inset-0 size-full overflow-visible"
              viewBox={`0 0 ${width} ${height}`}
            >
              <defs aria-hidden>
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
              {regions && (
                <RegionShapes
                  regions={regions}
                  size={{ width, height }}
                  inert={Boolean(drawing || tracing || editing?.placing)}
                />
              )}
              {routeLines.map(({ route, line }) => {
                const selected = route.id === selectedRouteId;
                const dimmed = !selected && dimmedRouteIds?.has(route.id);
                const points = svgPoints(line, width, height);
                return (
                  <g
                    key={route.id}
                    data-route={route.id}
                    data-dimmed={dimmed ? "" : undefined}
                    opacity={dimmed ? 0.3 : undefined}
                  >
                    <polyline
                      aria-hidden
                      points={points}
                      fill="none"
                      className="stroke-background/80"
                      strokeWidth={selected ? 6 : 4.5}
                      strokeLinecap="round"
                      strokeLinejoin="round"
                      vectorEffect="non-scaling-stroke"
                    />
                    <polyline
                      aria-hidden
                      points={points}
                      fill="none"
                      className={
                        selected ? "stroke-primary" : "stroke-foreground/55"
                      }
                      strokeWidth={selected ? 3 : 2}
                      strokeLinecap="round"
                      strokeLinejoin="round"
                      vectorEffect="non-scaling-stroke"
                    />
                    {/* A wide invisible line that takes clicks on the route. */}
                    <polyline
                      role="button"
                      aria-label={`Route ${route.name ?? "between two places"}`}
                      aria-pressed={selected}
                      // Reachable by Tab, and Enter or Space selects it, except
                      // while the map's clicks go to drawing or tracing.
                      tabIndex={drawing || tracing ? -1 : 0}
                      points={points}
                      fill="none"
                      stroke="transparent"
                      strokeWidth={14}
                      vectorEffect="non-scaling-stroke"
                      className="outline-none focus-visible:stroke-ring/50"
                      style={{
                        pointerEvents: drawing || tracing ? "none" : "stroke",
                        cursor: "pointer",
                      }}
                      onKeyDown={(event) => {
                        if (event.key !== "Enter" && event.key !== " ") return;
                        event.preventDefault();
                        onSelectRoute(route.id);
                      }}
                      onPointerDown={(event) => {
                        if (event.button !== 0) return;
                        event.stopPropagation();
                        if (editing && selected) {
                          const at = toImage(event.clientX, event.clientY);
                          if (!at) return;
                          const index = waypointInsertIndex(line, at, {
                            width,
                            height,
                          });
                          const waypoints = [...route.waypoints];
                          waypoints.splice(index, 0, at);
                          editing.onReshape(route.id, waypoints);
                          return;
                        }
                        onSelectRoute(route.id);
                      }}
                    />
                  </g>
                );
              })}
              {regions && (
                <RegionNames
                  regions={regions}
                  size={{ width, height }}
                  scale={scale}
                />
              )}
              {draftLine && (
                <polyline
                  aria-hidden
                  data-testid="route-draft"
                  points={svgPoints(draftLine, width, height)}
                  fill="none"
                  className="stroke-primary"
                  strokeWidth={2.5}
                  strokeDasharray="4 3"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  vectorEffect="non-scaling-stroke"
                />
              )}
              {paths.map((path, index) =>
                path.legs.map((leg, legIndex) => (
                  <polyline
                    aria-hidden
                    key={`${index}-${legIndex}`}
                    data-path-leg={index}
                    points={svgPoints(leg.points, width, height)}
                    fill="none"
                    stroke={path.color}
                    strokeWidth={2.5}
                    strokeDasharray="6 4"
                    strokeLinejoin="round"
                    vectorEffect="non-scaling-stroke"
                    markerEnd={`url(#map-arrow-${index})`}
                  />
                )),
              )}
            </svg>
            {pins.map((pin) => {
              const at = pinPoint(pin);
              const group = groupsByPin.get(pin.entityId);
              const selected = pin.entityId === selectedPinId;
              const active = activePlaceIds.has(pin.entityId);
              const onPinDown = (event: ReactPointerEvent<HTMLElement>) => {
                event.stopPropagation();
                if (tracing) {
                  if (event.button !== 0 || tracing.complete) return;
                  if (tracing.onPin) tracing.onPin(pin);
                  else tracing.onAdd({ x: pin.x, y: pin.y }, placing(event));
                  return;
                }
                if (drawing) {
                  if (event.button === 0) drawFromPin(pin);
                  return;
                }
                onSelectPin(pin.entityId);
                if (!editing?.movesPins || event.button !== 0) return;
                startDrag(event, {
                  kind: "pin",
                  slug: pin.slug,
                  x: pin.x,
                  y: pin.y,
                });
              };
              const label = `${pin.name}${group ? `, ${group.travelers.length} here` : ""}`;
              return (
                <div
                  key={pin.entityId}
                  className={cn(
                    "absolute",
                    tracing?.region && "pointer-events-none",
                  )}
                  style={{
                    left: `${at.x * 100}%`,
                    top: `${at.y * 100}%`,
                    transform: `scale(${1 / scale})`,
                    transformOrigin: "0 0",
                  }}
                >
                  {pin.waypoint ? (
                    // A waypoint is a small dot centred on its point, its
                    // name shown on hover and while selected.
                    <button
                      type="button"
                      data-pin={pin.name}
                      data-waypoint=""
                      aria-pressed={selected}
                      aria-label={label}
                      title={pin.name}
                      className={cn(
                        "group absolute -top-1.5 -left-1.5 flex items-center whitespace-nowrap",
                        drawing || tracing
                          ? "cursor-pointer"
                          : editing?.movesPins && "cursor-move",
                      )}
                      onPointerDown={onPinDown}
                      onClick={() => {
                        if (!drawing && !tracing) onSelectPin(pin.entityId);
                      }}
                    >
                      <span
                        aria-hidden
                        className={cn(
                          "size-3 shrink-0 rounded-full border-2 border-background shadow-sm",
                          active ? "bg-signal" : "bg-primary",
                        )}
                      />
                      <span
                        className={cn(
                          "ml-1 hidden rounded-sm border border-border/70 bg-background/95 px-1.5 text-xs font-medium text-foreground shadow-sm group-hover:block",
                          selected && "block ring-2 ring-primary",
                        )}
                      >
                        {pin.name}
                      </span>
                    </button>
                  ) : (
                    <button
                      type="button"
                      data-pin={pin.name}
                      aria-pressed={selected}
                      aria-label={label}
                      // The marker's tip is the pinned point; the name sits
                      // beside the marker's head, so nothing covers the place.
                      className={cn(
                        "group absolute bottom-0 -left-2.5 flex items-start gap-1 whitespace-nowrap",
                        drawing || tracing
                          ? "cursor-pointer"
                          : editing?.movesPins && "cursor-move",
                      )}
                      onPointerDown={onPinDown}
                      onClick={() => {
                        if (!drawing && !tracing) onSelectPin(pin.entityId);
                      }}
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
                      {(showPlaceNames || selected) && (
                        <span
                          className={cn(
                            "-mt-0.5 rounded-md border border-border/70 bg-background/95 px-2 py-0.5 text-sm font-semibold text-foreground shadow-md",
                            selected && "ring-2 ring-primary",
                          )}
                        >
                          {pin.name}
                        </span>
                      )}
                    </button>
                  )}
                  {group && showPeopleNames && (
                    <ul
                      aria-label={`At ${pin.name}`}
                      className="absolute top-1 left-0 flex -translate-x-1/2 flex-col items-center gap-0.5"
                    >
                      {group.travelers
                        .slice(0, LISTED_NAMES)
                        .map(({ traveler, dead }) => (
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
                      {group.travelers.length > LISTED_NAMES && (
                        <li className="rounded-sm border border-border/60 bg-background/95 px-1.5 text-xs leading-5 text-muted-foreground shadow-sm">
                          +{group.travelers.length - LISTED_NAMES} more
                        </li>
                      )}
                    </ul>
                  )}
                </div>
              );
            })}
            {movers.map((mover) => (
              <div
                key={mover.key}
                data-mover={mover.travelers.map((t) => t.name).join(", ")}
                className="pointer-events-none absolute"
                style={{
                  left: `${mover.point.x * 100}%`,
                  top: `${mover.point.y * 100}%`,
                  transform: `scale(${1 / scale})`,
                  transformOrigin: "0 0",
                }}
              >
                {/* A dot on the road, with the names above and beside it so
                    they leave the road point uncovered. */}
                <span
                  aria-hidden
                  className="absolute -top-1.5 -left-1.5 size-3 rounded-full border-2 border-background bg-primary shadow-sm"
                />
                {showPeopleNames && (
                  <ul
                    aria-label={`On the way: ${mover.travelers.map((t) => t.name).join(", ")}`}
                    className="absolute bottom-1.5 left-1.5 flex flex-col items-start gap-0.5"
                  >
                    {mover.travelers.slice(0, LISTED_NAMES).map((traveler) => (
                      <li
                        key={traveler.id}
                        data-moving={traveler.name}
                        className={cn(
                          "rounded-full border border-primary/60 bg-background/95 px-1.5 text-xs leading-5 font-medium whitespace-nowrap text-foreground shadow-sm",
                          traveler.dead && "text-muted-foreground line-through",
                        )}
                      >
                        {traveler.name}
                      </li>
                    ))}
                    {mover.travelers.length > LISTED_NAMES && (
                      <li className="rounded-full border border-primary/60 bg-background/95 px-1.5 text-xs leading-5 whitespace-nowrap text-muted-foreground shadow-sm">
                        +{mover.travelers.length - LISTED_NAMES} more
                      </li>
                    )}
                  </ul>
                )}
              </div>
            ))}
            {editing &&
              !drawing &&
              !tracing &&
              selectedLine?.waypoints.map((point, index) => (
                <div
                  key={index}
                  className="absolute"
                  style={{
                    left: `${point.x * 100}%`,
                    top: `${point.y * 100}%`,
                    transform: `scale(${1 / scale})`,
                    transformOrigin: "0 0",
                  }}
                >
                  <button
                    type="button"
                    aria-label={`Waypoint ${index + 1}`}
                    title="Drag to move; double-click to remove"
                    className="absolute -top-2 -left-2 size-4 cursor-move rounded-full border-2 border-primary bg-background shadow-sm"
                    onPointerDown={(event) => {
                      event.stopPropagation();
                      if (event.button !== 0) return;
                      const key = `${selectedLine.route.id}:${index}`;
                      const last = lastHandlePress.current;
                      if (
                        last?.key === key &&
                        event.timeStamp - last.time < DOUBLE_PRESS_MS
                      ) {
                        lastHandlePress.current = null;
                        editing.onReshape(
                          selectedLine.route.id,
                          selectedLine.route.waypoints.filter(
                            (_, other) => other !== index,
                          ),
                        );
                        return;
                      }
                      lastHandlePress.current = {
                        key,
                        time: event.timeStamp,
                      };
                      startDrag(event, {
                        kind: "waypoint",
                        routeId: selectedLine.route.id,
                        index,
                        x: point.x,
                        y: point.y,
                      });
                    }}
                  />
                </div>
              ))}
            <svg
              aria-hidden
              className="pointer-events-none absolute inset-0 size-full overflow-visible"
              viewBox={`0 0 ${width} ${height}`}
            >
              {regions?.handles && !drawing && !tracing && (
                <RegionHandles
                  handles={regions.handles}
                  size={{ width, height }}
                  scale={scale}
                  onPress={pressRegionHandle}
                />
              )}
              {tracing?.region && (
                <TracedCorners
                  points={tracing.points}
                  size={{ width, height }}
                  scale={scale}
                />
              )}
              <JoinRing
                point={
                  tracing?.region
                    ? joinsAt
                    : (regions?.handles?.joinedAt ?? null)
                }
                size={{ width, height }}
                scale={scale}
              />
            </svg>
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
