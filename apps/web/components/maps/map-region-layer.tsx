import type { PointerEvent as ReactPointerEvent } from "react";
import type { MapPoint, MapRegionColor } from "@loreum/types";
import { REGION_COLOR_VALUES } from "@/lib/maps/region-colors";
import {
  areaOf,
  namePoint,
  pixelDistance,
  type ImageSize,
} from "@/lib/maps/region-geometry";
import type { RegionHandle } from "@/lib/maps/region-shapes";
import type { PointerPlacing } from "./use-region-editor";

/*
 * The parts of the map canvas that draw regions, inside its SVG. Sizes given
 * in screen pixels are divided by the canvas's scale, so they stay the same
 * at every zoom.
 */

/** A region as the map draws it at one time. */
export interface DrawnRegion {
  id: string;
  name: string;
  color: MapRegionColor;
  points: readonly MapPoint[];
  selected: boolean;
  /** Changes along with the selected region, so its outline is as strong. */
  changing: boolean;
}

export interface CanvasRegions {
  drawn: readonly DrawnRegion[];
  /** Null for a click where there is no region. */
  onSelect: (regionId: string | null) => void;
  /** Present while the selected region's corners can be moved. */
  handles: {
    shapeId: string;
    color: MapRegionColor;
    points: readonly MapPoint[];
    /** Where the corner being dragged joined a neighbor. */
    joinedAt: MapPoint | null;
    onGrab: (handle: RegionHandle) => void;
    onDrag: (point: MapPoint, placing: PointerPlacing) => void;
    onDrop: () => void;
    onRemove: (handle: RegionHandle) => void;
  } | null;
}

/** Sides drawn shorter than this get no handle, which would cover a corner. */
const SHORTEST_SIDE_WITH_HANDLE = 32;

const pointsText = (points: readonly MapPoint[], size: ImageSize) =>
  points.map((p) => `${p.x * size.width},${p.y * size.height}`).join(" ");

/**
 * The tinted areas, larger ones first so that one inside another can be
 * clicked. A press isn't stopped here: the canvas selects the region when the
 * press ends as a click, and otherwise pans the map.
 */
export function RegionShapes({
  regions,
  size,
  inert,
}: {
  regions: CanvasRegions;
  size: ImageSize;
  /** While the map's clicks go to drawing or placing something. */
  inert: boolean;
}) {
  const bySize = regions.drawn
    .map((region) => ({ region, area: areaOf(region.points, size) }))
    .sort((a, b) => b.area - a.area);
  return bySize.map(({ region }) => (
    <polygon
      key={region.id}
      data-region={region.id}
      role="button"
      aria-label={`Region ${region.name}`}
      aria-pressed={region.selected}
      tabIndex={inert ? -1 : 0}
      points={pointsText(region.points, size)}
      fill={REGION_COLOR_VALUES[region.color]}
      fillOpacity={region.selected ? 0.34 : 0.2}
      stroke={REGION_COLOR_VALUES[region.color]}
      strokeWidth={region.selected || region.changing ? 4 : 2.5}
      strokeLinejoin="round"
      vectorEffect="non-scaling-stroke"
      className="outline-none focus-visible:[stroke-dasharray:6_4]"
      style={{ pointerEvents: inert ? "none" : "all", cursor: "pointer" }}
      onKeyDown={(event) => {
        if (event.key !== "Enter" && event.key !== " ") return;
        event.preventDefault();
        regions.onSelect(region.id);
      }}
    />
  ));
}

export function RegionNames({
  regions,
  size,
  scale,
}: {
  regions: CanvasRegions;
  size: ImageSize;
  scale: number;
}) {
  return regions.drawn.map((region) => {
    const at = namePoint(region.points);
    return (
      <text
        key={region.id}
        aria-hidden
        x={at.x * size.width}
        y={at.y * size.height}
        textAnchor="middle"
        dominantBaseline="middle"
        className="fill-foreground stroke-background font-display font-semibold [paint-order:stroke]"
        style={{ fontSize: 16 / scale, strokeWidth: 4 / scale }}
        strokeLinejoin="round"
      >
        {region.name}
      </text>
    );
  });
}

/** A round handle for each corner, and a smaller one between two corners. */
export function RegionHandles({
  handles,
  size,
  scale,
  onPress,
}: {
  handles: NonNullable<CanvasRegions["handles"]>;
  size: ImageSize;
  scale: number;
  onPress: (event: ReactPointerEvent<Element>, handle: RegionHandle) => void;
}) {
  const { points, shapeId } = handles;
  const color = REGION_COLOR_VALUES[handles.color];
  return (
    <>
      {points.map((point, index) => {
        const next = points[(index + 1) % points.length]!;
        if (
          pixelDistance(point, next, size) * scale <
          SHORTEST_SIDE_WITH_HANDLE
        ) {
          return null;
        }
        return (
          <circle
            key={`side-${index}`}
            data-region-side={index}
            cx={((point.x + next.x) / 2) * size.width}
            cy={((point.y + next.y) / 2) * size.height}
            r={5.5 / scale}
            stroke={color}
            strokeWidth={2 / scale}
            className="fill-background"
            style={{ pointerEvents: "all", cursor: "copy" }}
            onPointerDown={(event) =>
              onPress(event, { kind: "side", shapeId, index })
            }
          />
        );
      })}
      {points.map((point, index) => (
        <circle
          key={`corner-${index}`}
          data-region-corner={index}
          cx={point.x * size.width}
          cy={point.y * size.height}
          r={8 / scale}
          fill={color}
          strokeWidth={2.5 / scale}
          className="stroke-background"
          style={{ pointerEvents: "all", cursor: "move" }}
          onPointerDown={(event) =>
            onPress(event, { kind: "corner", shapeId, index })
          }
        />
      ))}
    </>
  );
}

/** The corners of a region being drawn; clicking the larger first one closes it. */
export function TracedCorners({
  points,
  size,
  scale,
}: {
  points: readonly MapPoint[];
  size: ImageSize;
  scale: number;
}) {
  return points.map((point, index) => (
    <circle
      key={index}
      data-traced-corner={index}
      cx={point.x * size.width}
      cy={point.y * size.height}
      r={(index === 0 ? 9 : 5) / scale}
      strokeWidth={2.5 / scale}
      className="fill-primary stroke-background"
    />
  ));
}

/** Shows that a corner joins a neighboring region's border here. */
export function JoinRing({
  point,
  size,
  scale,
}: {
  point: MapPoint | null;
  size: ImageSize;
  scale: number;
}) {
  return point ? (
    <circle
      data-testid="region-join"
      cx={point.x * size.width}
      cy={point.y * size.height}
      r={13 / scale}
      fill="none"
      strokeWidth={3 / scale}
      className="stroke-foreground"
    />
  ) : null;
}
