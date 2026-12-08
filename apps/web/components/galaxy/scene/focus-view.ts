import type { RingBasis, Vec3 } from "@/lib/galaxy/layout";
import { MIN_FREE_SIZE } from "./frame-rules";

/*
 * Where the camera goes when an entity is focused: how far away it stands
 * so every connection fits on screen, and which way it looks so connections
 * cover the focus and each other as little as possible. Plain numbers only,
 * so it runs in tests without WebGL.
 */

/**
 * The camera's axes looking along -`direction` with the world up kept up:
 * right and up across the screen and back toward the camera, as three's
 * lookAt makes them. Straight above or below the target, where the world up
 * gives no right, right is +x.
 */
export function cameraBasis(direction: Vec3): RingBasis {
  const length = Math.hypot(...direction);
  const back: Vec3 = [
    direction[0] / length,
    direction[1] / length,
    direction[2] / length,
  ];
  // The world up (0, 1, 0) crossed with back.
  const across = Math.hypot(back[2], back[0]);
  const right: Vec3 =
    across < 1e-9 ? [1, 0, 0] : [back[2] / across, 0, -back[0] / across];
  const up: Vec3 = [
    back[1] * right[2] - back[2] * right[1],
    back[2] * right[0] - back[0] * right[2],
    back[0] * right[1] - back[1] * right[0],
  ];
  return { right, up, back };
}

/**
 * How far the camera must stand from the centre of a sphere of `radius` for
 * all of it to show in the free area. The sphere's outline spans
 * asin(radius / distance) from the view's centre, which must fit within
 * half the field of view across the free area's narrower side.
 * `viewportHeight` is the canvas height in px. Sizes under MIN_FREE_SIZE
 * count as MIN_FREE_SIZE, so a hidden or squeezed view stays finite.
 */
export function focusFrameDistance(
  radius: number,
  fovDegrees: number,
  free: { width: number; height: number },
  viewportHeight: number,
): number {
  const tanHalf = Math.tan(((fovDegrees / 2) * Math.PI) / 180);
  const narrower =
    Math.max(Math.min(free.width, free.height), MIN_FREE_SIZE) /
    Math.max(viewportHeight, MIN_FREE_SIZE);
  return radius / Math.sin(Math.atan(tanHalf * narrower));
}

export interface OcclusionInput {
  /** Each connection's place relative to the focus, in world units. */
  points: readonly Vec3[];
  /** Each connection's icon radius, in world units. */
  radii: readonly number[];
  /** The focus's icon radius, ring included, in world units. */
  focusRadius: number;
  /** From the focus toward where the camera would look from now. */
  current: Vec3;
  /** The camera's distance from the focus. */
  distance: number;
}

// The candidates lie on cones this far from the current direction, each
// tried at CANDIDATE_TURNS evenly spaced turns starting from straight up.
const CANDIDATE_ANGLES = [20, 40];
const CANDIDATE_TURNS = 8;
// As when flying to a focus, the camera looks down on it at least this much
// (the direction's height as a share of its length).
const MIN_LIFT = 0.12;

/**
 * The camera direction, from the focus, that shows the fewest overlaps: a
 * connection's icon overlapping another's on screen counts once per pair,
 * and one overlapping the focus's icon counts once. It tries the current
 * direction, then 16 directions 20° and 40° from it that look down on the
 * focus, and keeps the first with the fewest overlaps, so the camera turns
 * only when that helps and then as little as it can. The result depends
 * only on the input.
 */
export function leastOccludedDirection(input: OcclusionInput): {
  direction: Vec3;
  overlaps: number;
} {
  const start = cameraBasis(input.current);
  const screen = new Float64Array(input.points.length * 3);
  let best = start.back;
  let bestOverlaps = countOverlaps(input, start, screen);
  for (const degrees of CANDIDATE_ANGLES) {
    const tilt = (degrees * Math.PI) / 180;
    for (let k = 0; k < CANDIDATE_TURNS && bestOverlaps > 0; k++) {
      const turn = (k / CANDIDATE_TURNS) * Math.PI * 2;
      const side = Math.sin(tilt) * Math.sin(turn);
      const lift = Math.sin(tilt) * Math.cos(turn);
      const direction: Vec3 = [0, 1, 2].map(
        (axis) =>
          Math.cos(tilt) * start.back[axis]! +
          lift * start.up[axis]! +
          side * start.right[axis]!,
      ) as Vec3;
      if (direction[1] < MIN_LIFT) continue;
      const overlaps = countOverlaps(input, cameraBasis(direction), screen);
      if (overlaps < bestOverlaps) {
        best = direction;
        bestOverlaps = overlaps;
      }
    }
  }
  return { direction: best, overlaps: bestOverlaps };
}

/** Projects every connection for a camera with these axes and counts the overlaps. */
function countOverlaps(
  input: OcclusionInput,
  basis: RingBasis,
  screen: Float64Array,
): number {
  const { points, radii, focusRadius, distance } = input;
  const { right, up, back } = basis;
  const focusOnScreen = focusRadius / distance;
  let overlaps = 0;
  for (let i = 0; i < points.length; i++) {
    const [x, y, z] = points[i]!;
    // Distance along the view from the camera; the focus is at `distance`.
    const depth = Math.max(
      distance - (x * back[0] + y * back[1] + z * back[2]),
      1e-6,
    );
    const sx = (x * right[0] + y * right[1] + z * right[2]) / depth;
    const sy = (x * up[0] + y * up[1] + z * up[2]) / depth;
    const sr = radii[i]! / depth;
    screen[i * 3] = sx;
    screen[i * 3 + 1] = sy;
    screen[i * 3 + 2] = sr;
    if (Math.hypot(sx, sy) < sr + focusOnScreen) overlaps++;
    for (let j = 0; j < i; j++) {
      const dx = sx - screen[j * 3]!;
      const dy = sy - screen[j * 3 + 1]!;
      if (Math.hypot(dx, dy) < sr + screen[j * 3 + 2]!) overlaps++;
    }
  }
  return overlaps;
}
