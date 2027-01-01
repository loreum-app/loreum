import { PerspectiveCamera, Vector3 } from "three";
import type { Vec3 } from "@/lib/galaxy/layout";
import {
  cameraBasis,
  freeTangents,
  locateOffset,
  type FramedPoint,
} from "./focus-view";
import { flightEase, MIN_FREE_SIZE } from "./frame-rules";

/*
 * The camera's decisions, apart from React and WebGL so they run in tests:
 * where a flight goes, how far a zoom step moves, whether locating an entity
 * moves the camera, and when a view the reader hasn't changed is framed again.
 */

/** The camera's distance from its target is at least this. */
export const MIN_DISTANCE = 80;
/** The camera can always back away this far, and further where the view needs it (distanceLimit). */
export const MAX_DISTANCE = 1600;
// No view is framed from further away, so everything stays inside the
// camera's far plane (galaxy-scene.tsx) even one zoom step further out.
const MAX_FRAMED_DISTANCE = 4000;
// One zoom step leaves this share of the distance.
const ZOOM_STEP = 0.75;
// Distances this close count as equal, since easing never quite arrives.
const DISTANCE_SLACK = 0.5;

/** The distance a view that needs `needed` is framed from, at least `least`. */
export function framedDistance(needed: number, least: number): number {
  return Math.min(MAX_FRAMED_DISTANCE, Math.max(least, needed));
}

/**
 * How far the camera may back away from a view framed at `framed`. A narrow
 * screen frames a large world from beyond MAX_DISTANCE, and there is always
 * room for one zoom step out.
 */
export function distanceLimit(framed: number): number {
  return Math.max(MAX_DISTANCE, framed / ZOOM_STEP);
}

/** The distance after `steps` zoom steps: positive steps go in, negative out. */
export function zoomedDistance(
  distance: number,
  steps: number,
  limit: number,
): number {
  return Math.min(
    limit,
    Math.max(MIN_DISTANCE, distance * Math.pow(ZOOM_STEP, steps)),
  );
}

/** The direction in which the camera can't zoom any further, if there is one. */
export function zoomLimitAt(
  distance: number,
  limit: number,
): "in" | "out" | null {
  if (distance <= MIN_DISTANCE + DISTANCE_SLACK) return "in";
  return distance >= limit - DISTANCE_SLACK ? "out" : null;
}

/**
 * A camera move. The point it looks at goes from `fromTarget` to `toTarget`
 * while its direction from that point turns by `angle` about `axis` and its
 * distance changes from `fromLength` to `toLength`, so it swings around the
 * focus without passing through it.
 */
export interface Flight {
  /** From 0 at the start to 1 on arrival. */
  t: number;
  fromTarget: Vector3;
  toTarget: Vector3;
  fromDirection: Vector3;
  axis: Vector3;
  angle: number;
  fromLength: number;
  toLength: number;
}

/** The point the camera looks at, and the camera's offset from it. */
export interface CameraPlace {
  target: Vector3;
  offset: Vector3;
}

export function planFlight(from: CameraPlace, to: CameraPlace): Flight {
  const fromDirection = from.offset.clone().normalize();
  const toDirection = to.offset.clone().normalize();
  const axis = fromDirection.clone().cross(toDirection);
  if (axis.lengthSq() < 1e-12) {
    // Straight ahead or straight behind: turn about the camera's up.
    const { x, y, z } = fromDirection;
    axis.set(...cameraBasis([x, y, z]).up);
  }
  return {
    t: 0,
    fromTarget: from.target.clone(),
    toTarget: to.target.clone(),
    fromDirection,
    axis: axis.normalize(),
    angle: fromDirection.angleTo(toDirection),
    fromLength: from.offset.length(),
    toLength: to.offset.length(),
  };
}

/** Writes where the camera is at the flight's `t`, eased, into `out`. */
export function flightPlace(flight: Flight, out: CameraPlace): CameraPlace {
  const k = flightEase(flight.t);
  out.target.lerpVectors(flight.fromTarget, flight.toTarget, k);
  out.offset
    .copy(flight.fromDirection)
    .applyAxisAngle(flight.axis, flight.angle * k)
    .multiplyScalar(
      flight.fromLength + (flight.toLength - flight.fromLength) * k,
    );
  return out;
}

/** Where the camera is going: the flight's end, or where it is now with no flight. */
export function flightEnd(
  flight: Flight | null,
  now: { target: Vector3; position: Vector3 },
): CameraPlace {
  if (flight) {
    return flightPlace(
      { ...flight, t: 1 },
      { target: new Vector3(), offset: new Vector3() },
    );
  }
  return {
    target: now.target.clone(),
    offset: now.position.clone().sub(now.target),
  };
}

export interface FreeArea {
  left: number;
  top: number;
  right: number;
  bottom: number;
}

export interface Size {
  width: number;
  height: number;
}

/** Whether a point is in the camera's view and inside the area the panels leave free. */
export function inFreeArea(
  position: Vec3,
  camera: PerspectiveCamera,
  canvas: Size,
  free: FreeArea,
): boolean {
  camera.updateMatrixWorld();
  const point = new Vector3(...position).project(camera);
  if (point.z < -1 || point.z > 1) return false;
  const left = ((point.x + 1) / 2) * canvas.width;
  const top = ((1 - point.y) / 2) * canvas.height;
  return (
    left > free.left && left < free.right && top > free.top && top < free.bottom
  );
}

/**
 * The camera's offset from the origin that shows a located entity, or null
 * when the reader can already see it, so the camera stays where it is.
 */
export function locateMove(
  point: FramedPoint,
  camera: PerspectiveCamera,
  canvas: Size,
  free: FreeArea,
  margin: { x: number; y: number },
  minDistance: number,
): Vec3 | null {
  if (inFreeArea(point.position, camera, canvas, free)) return null;
  const size = {
    width: free.right - free.left,
    height: free.bottom - free.top,
  };
  return locateOffset(
    point,
    freeTangents(camera.fov, size, canvas.height, margin),
    minDistance,
  );
}

/**
 * Whether the reader has moved the camera away from the view Loreum framed.
 * Pressing the map isn't enough: a tap moves nothing. After a move the view
 * is the reader's until something frames it again.
 */
export interface CameraHold {
  /** The reader pressed the map or turned the wheel. */
  pressed(): void;
  /** The camera moved. */
  moved(): void;
  /** The reader let go. */
  released(): void;
  /** The reader moved the camera in another way, with a zoom step or Locate. */
  take(): void;
  /** Loreum framed the view. */
  framed(): void;
  readonly held: boolean;
}

export function createCameraHold(): CameraHold {
  let pressing = false;
  let held = false;
  return {
    pressed: () => {
      pressing = true;
    },
    moved: () => {
      if (pressing) held = true;
    },
    released: () => {
      pressing = false;
    },
    take: () => {
      held = true;
    },
    framed: () => {
      held = false;
    },
    get held() {
      return held;
    },
  };
}

/** The free area's size, and the canvas height that sets the view's scale, in px. */
export interface ViewSize extends Size {
  canvas: number;
}

// A smaller change than this, in px, leaves the view alone: the timeline's
// text can change the height of its panel at any step.
const REFRAME_CHANGE = 24;
// How long the free area must keep its size first, in seconds, so the camera
// moves once after a panel or a window has finished changing.
const REFRAME_REST = 0.15;

function sizeChange(a: ViewSize, b: ViewSize): number {
  return Math.max(
    Math.abs(a.width - b.width),
    Math.abs(a.height - b.height),
    Math.abs(a.canvas - b.canvas),
  );
}

/** Watches the free area's size for changes that need the view framed again. */
export interface SizeWatch {
  /** The view was framed for this size. */
  framed(size: ViewSize): void;
  /**
   * Whether the size has settled on one that differs from the framed one. A
   * free area under MIN_FREE_SIZE, such as under a phone's full-height
   * drawer, hides the map, so the view waits until it can be seen.
   */
  due(size: ViewSize, now: number): boolean;
}

export function createSizeWatch(): SizeWatch {
  const framed = { width: 0, height: 0, canvas: 0 };
  const latest = { width: 0, height: 0, canvas: 0 };
  let since = 0;
  return {
    framed: (size) => {
      Object.assign(framed, size);
    },
    due: (size, now) => {
      if (sizeChange(size, latest) >= 1) {
        Object.assign(latest, size);
        since = now;
        return false;
      }
      return (
        now - since >= REFRAME_REST &&
        Math.min(size.width, size.height) >= MIN_FREE_SIZE &&
        sizeChange(size, framed) >= REFRAME_CHANGE
      );
    },
  };
}
