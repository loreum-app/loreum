/*
 * The per-frame rules of the galaxy scene, ported from the approved prototype
 * (galaxy-v5.html, the frame loop). They take plain numbers so the scene can
 * call them for every node and edge without allocating, and so they run in
 * tests without WebGL.
 */

/**
 * The share of the remaining gap to close this frame, so an eased value moves
 * the same way at any frame rate: after one second, `leftAfterOneSecond` of
 * the original gap remains.
 */
export function easeFactor(leftAfterOneSecond: number, dt: number): number {
  return 1 - Math.pow(leftAfterOneSecond, dt);
}

/** What is left of each eased value's gap after one second. */
export const EASE = {
  position: 0.02,
  opacity: 0.01,
  life: 0.01,
  hover: 0.001,
  edge: 0.004,
  viewOffset: 0.002,
} as const;

/** How an entity relates to the focus: an active or inactive connection, or neither. */
export type Neighbor = "active" | "inactive" | null;

export interface NodeOpacityInput {
  /** The entity's life has started at the slider year. */
  started: boolean;
  isFocus: boolean;
  /** Some entity is focused. */
  focused: boolean;
  neighbor: Neighbor;
  /** The entity passes the active filters (true when none are active). */
  matches: boolean;
  /** The entity is hovered or being located. */
  hovered: boolean;
  /** Nothing is focused, and some entity is hovered or being located. */
  pointing: boolean;
  /** While `pointing`, the entity has an active relationship with that one. */
  linked: boolean;
}

/** Nodes this faint or fainter can't be picked or hovered. */
export const PICKABLE_OPACITY = 0.25;
/**
 * The share of its opacity an entity keeps while the reader points at another
 * one it isn't connected to: enough above PICKABLE_OPACITY that the reader
 * can move straight on to it.
 */
export const UNLINKED_NODE_FADE = PICKABLE_OPACITY + 0.1;
/** The same share for a line between two such entities, a little fainter. */
export const UNLINKED_LINE_FADE = UNLINKED_NODE_FADE - 0.05;
/** The opacity of a connection of the focus that doesn't hold at the slider year. */
export const INACTIVE_NODE_OPACITY = PICKABLE_OPACITY + 0.2;
/**
 * Entities fainter than this get no name. It is halfway between
 * UNLINKED_NODE_FADE and INACTIVE_NODE_OPACITY, so a connection of the focus
 * keeps its name at every year, and an entity faded for not being connected
 * loses it.
 */
export const LABEL_OPACITY = (UNLINKED_NODE_FADE + INACTIVE_NODE_OPACITY) / 2;

/** The opacity a node eases toward. */
export function nodeOpacityTarget(input: NodeOpacityInput): number {
  const { started, isFocus, focused, neighbor, matches, hovered } = input;
  const { pointing, linked } = input;
  let want = started || isFocus ? 1 : 0;
  if (focused && !isFocus) {
    want *=
      neighbor === "active"
        ? 1
        : neighbor === "inactive"
          ? INACTIVE_NODE_OPACITY
          : 0.12;
  }
  if (!matches && !isFocus) want *= neighbor !== null ? 0.4 : 0.12;
  if (pointing && !linked) want *= UNLINKED_NODE_FADE;
  if (hovered) want = Math.max(want, 0.95);
  return want;
}

/** The share of its opacity a node covering the focus is drawn with. */
export const OCCLUDER_FADE = 0.25;

/**
 * The share of its opacity a node is drawn with while something is focused:
 * OCCLUDER_FADE when its icon overlaps the focus's icon on screen (their
 * centres are `distance` px apart, closer than the two radii added) and it
 * is not hovered, else 1. A faded node still picks and hovers.
 */
export function occluderFade(
  distance: number,
  radius: number,
  focusRadius: number,
  hovered: boolean,
): number {
  return !hovered && distance < radius + focusRadius ? OCCLUDER_FADE : 1;
}

/** A node's size before life, visibility, focus, and hover scale it, in world units. */
export function nodeBaseSize(degree: number): number {
  return 15 + Math.sqrt(degree) * 6.5;
}

/**
 * A node's drawn size. `life` eases from 1 (living) to 0 (ended), `opacity`
 * is its eased opacity, and `hover` eases from 0 to 1 while it is hovered.
 */
export function nodeScale(
  base: number,
  life: number,
  opacity: number,
  hover: number,
  isFocus: boolean,
): number {
  return (
    base *
    (0.7 + 0.3 * life) *
    (isFocus ? 1.3 : 1) *
    (0.45 + 0.55 * Math.min(1, opacity)) *
    (1 + 0.3 * hover)
  );
}

/**
 * The opacity a connected pair's line eases toward. `mine` means the pair
 * includes the focus, and `endsMatch` that both ends pass the filters.
 * `pointing` means nothing is focused and an entity is hovered, and
 * `hoverTouches` that the pair includes that entity.
 */
export function edgeOpacityTarget(
  active: boolean,
  focused: boolean,
  mine: boolean,
  endsMatch: boolean,
  pointing: boolean,
  hoverTouches: boolean,
  baseOpacity: number,
): number {
  if (!active) return 0;
  let want = focused ? (mine ? 0.95 : 0.05) : baseOpacity;
  if (!mine && !endsMatch) want *= 0.15;
  if (pointing) want = hoverTouches ? 0.9 : want * UNLINKED_LINE_FADE;
  return want;
}

/** The opacity the line under the pointer eases toward: the focus's 0.95 while a relationship on it holds, and hidden otherwise. */
export function pointedLineOpacityTarget(active: boolean): number {
  return active ? 0.95 : 0;
}

/** Below this opacity a line isn't drawn. */
export const HIDDEN_LINE_OPACITY = 0.005;

/**
 * Whether the pointer can hover or pick a line: both its ends are drawn and
 * so is the line, at its eased opacity before the occluder fade. A line that
 * isn't drawn, such as one whose relationships don't hold at the slider
 * year, never responds.
 */
export function linePickable(
  opacity: number,
  aVisible: boolean,
  bVisible: boolean,
): boolean {
  return aVisible && bVisible && opacity > HIDDEN_LINE_OPACITY;
}

/** Cubic ease-out for camera flights, from 0 at the start to 1 on arrival. */
export function flightEase(t: number): number {
  return 1 - Math.pow(1 - t, 3);
}

/** The flight's progress per second, so a flight takes about 0.9 s. */
export const FLIGHT_RATE = 1.1;

/** A free area (or canvas) smaller than this, in px, frames as this size, so a hidden view stays finite. */
export const MIN_FREE_SIZE = 120;

/**
 * How far the centre of the free area is from the canvas centre, in px,
 * written into `out` so the scene can call it every frame.
 */
export function viewOffsetTarget(
  free: { left: number; top: number; right: number; bottom: number },
  width: number,
  height: number,
  out: { x: number; y: number },
): void {
  out.x = (free.left + free.right) / 2 - width / 2;
  out.y = (free.top + free.bottom) / 2 - height / 2;
}

// Scratch for curvePoint's control point, so drawing allocates nothing.
const control = new Float32Array(3);

/** Straight segments each relationship curve is drawn and picked with. */
export const CURVE_SEGMENTS = 12;

/**
 * The point at `k` (0 to 1) along a relationship's curve from a to b, written
 * to out[offset..offset + 2]. The curve is a quadratic Bézier whose control
 * point is the midpoint pushed away from the galaxy centre by 18% of the
 * distance plus 4 units, so lines between neighbours do not lie on top of
 * each other.
 */
export function curvePoint(
  ax: number,
  ay: number,
  az: number,
  bx: number,
  by: number,
  bz: number,
  k: number,
  out: Float32Array,
  offset: number,
): void {
  curveControlPoint(ax, ay, az, bx, by, bz, control, 0);
  const cx = control[0]!;
  const cy = control[1]!;
  const cz = control[2]!;
  const u = 1 - k;
  const a = u * u;
  const c = 2 * u * k;
  const b = k * k;
  out[offset] = a * ax + c * cx + b * bx;
  out[offset + 1] = a * ay + c * cy + b * by;
  out[offset + 2] = a * az + c * cz + b * bz;
}

/**
 * The control point of the curve from a to b (see curvePoint), written to
 * out[offset..offset + 2]. The curve lies inside the triangle of a, b, and
 * this point.
 */
export function curveControlPoint(
  ax: number,
  ay: number,
  az: number,
  bx: number,
  by: number,
  bz: number,
  out: Float32Array,
  offset: number,
): void {
  const mx = (ax + bx) / 2;
  const my = (ay + by) / 2;
  const mz = (az + bz) / 2;
  const midLength = Math.hypot(mx, my, mz);
  const push =
    midLength === 0
      ? 0
      : (Math.hypot(bx - ax, by - ay, bz - az) * 0.18 + 4) / midLength;
  out[offset] = mx + mx * push;
  out[offset + 1] = my + my * push;
  out[offset + 2] = mz + mz * push;
}

/**
 * A cheap test before a line's curve is sampled: false when the pointer is
 * outside the box around the curve's start, control point, and end on screen
 * (`hull`: x, y pairs in px), padded by `reach`. A curve stays inside the
 * projection of that triangle, so a rejected line is never in reach. A point
 * behind the camera (NaN x) leaves the box unknown, so the line is kept.
 */
export function lineMayBeInReach(
  x: number,
  y: number,
  hull: Float32Array,
  reach: number,
): boolean {
  let left = Infinity;
  let right = -Infinity;
  let top = Infinity;
  let bottom = -Infinity;
  for (let i = 0; i + 1 < hull.length; i += 2) {
    const px = hull[i]!;
    const py = hull[i + 1]!;
    if (Number.isNaN(px)) return true;
    left = Math.min(left, px);
    right = Math.max(right, px);
    top = Math.min(top, py);
    bottom = Math.max(bottom, py);
  }
  return (
    x >= left - reach &&
    x <= right + reach &&
    y >= top - reach &&
    y <= bottom + reach
  );
}

/** A node as the picker sees it: its centre and drawn radius on screen, in px. */
export interface PickCandidate {
  id: string;
  x: number;
  y: number;
  radius: number;
}

// Half of the 44 px minimum tap target, so a node drawn smaller still picks.
const MIN_PICK_RADIUS = 22;

/**
 * The node a tap at (x, y) picks: the one whose centre is nearest among those
 * within max(drawn radius, 22 px). Reads the first `count` candidates, so the
 * caller can reuse a pooled array. Null when none is in reach.
 */
export function pickNearest(
  x: number,
  y: number,
  candidates: readonly PickCandidate[],
  count: number,
): string | null {
  let best: string | null = null;
  let bestDistance = Infinity;
  for (let i = 0; i < count; i++) {
    const candidate = candidates[i]!;
    const distance = Math.hypot(candidate.x - x, candidate.y - y);
    if (distance > Math.max(candidate.radius, MIN_PICK_RADIUS)) continue;
    if (distance < bestDistance) {
      best = candidate.id;
      bestDistance = distance;
    }
  }
  return best;
}

/**
 * A relationship line as the picker sees it: its curve on screen as x, y
 * pairs in px. A point behind the camera has a NaN x, and the segments
 * touching it are skipped.
 */
export interface LineCandidate {
  key: string;
  points: Float32Array;
}

/** What a pointer is over: a node, a relationship line, or nothing. */
export type PointerTarget =
  { kind: "entity"; id: string } | { kind: "line"; key: string } | null;

/**
 * How far from a line, in px either side, a pointer still picks it. Lines are
 * drawn 1 to 3 px wide, so the reach sets the hit area at every zoom.
 */
export function lineReach(pointerType: string): number {
  return pointerType === "touch" ? 16 : 8;
}

function segmentDistance(
  x: number,
  y: number,
  ax: number,
  ay: number,
  bx: number,
  by: number,
): number {
  const dx = bx - ax;
  const dy = by - ay;
  const lengthSq = dx * dx + dy * dy;
  const t =
    lengthSq === 0
      ? 0
      : Math.min(1, Math.max(0, ((x - ax) * dx + (y - ay) * dy) / lengthSq));
  return Math.hypot(x - (ax + t * dx), y - (ay + t * dy));
}

/**
 * What a pointer at (x, y) is over. A node in reach (pickNearest) wins over
 * any line under it; otherwise the nearest line within `reach` px. Reads the
 * first `nodeCount` nodes and `lineCount` lines, so the caller can reuse
 * pooled arrays.
 */
export function pickPointerTarget(
  x: number,
  y: number,
  nodes: readonly PickCandidate[],
  nodeCount: number,
  lines: readonly LineCandidate[],
  lineCount: number,
  reach: number,
): PointerTarget {
  const id = pickNearest(x, y, nodes, nodeCount);
  if (id !== null) return { kind: "entity", id };
  let best: string | null = null;
  let bestDistance = Infinity;
  for (let i = 0; i < lineCount; i++) {
    const { key, points } = lines[i]!;
    for (let p = 2; p + 1 < points.length; p += 2) {
      const ax = points[p - 2]!;
      const bx = points[p]!;
      if (Number.isNaN(ax) || Number.isNaN(bx)) continue;
      const distance = segmentDistance(
        x,
        y,
        ax,
        points[p - 1]!,
        bx,
        points[p + 1]!,
      );
      if (distance <= reach && distance < bestDistance) {
        best = key;
        bestDistance = distance;
      }
    }
  }
  return best === null ? null : { kind: "line", key: best };
}

// A pointer that moves further than this between down and up is a drag.
const TAP_SLOP = 6;

/** Whether a pointer released at `up` after pressing at `down` was a tap. */
export function isTap(
  down: { x: number; y: number },
  up: { x: number; y: number },
): boolean {
  return Math.hypot(up.x - down.x, up.y - down.y) <= TAP_SLOP;
}
