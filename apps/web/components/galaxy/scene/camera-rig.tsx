"use client";

import { OrbitControls } from "@react-three/drei";
import { useFrame, useThree, type RootState } from "@react-three/fiber";
import { useEffect, useLayoutEffect, useRef, type ComponentRef } from "react";
import { FogExp2, PerspectiveCamera, Vector3 } from "three";
import {
  FOCUS_RADIUS,
  focusNeighbors,
  focusTargets,
  type FocusArrangement,
  type RingBasis,
  type Vec3,
} from "@/lib/galaxy/layout";
import type { GalaxyModel } from "@/lib/galaxy/model";
import {
  cameraBasis,
  focusFrameDistance,
  leastOccludedDirection,
} from "./focus-view";
import {
  curveControlPoint,
  curvePoint,
  CURVE_SEGMENTS,
  EASE,
  easeFactor,
  FLIGHT_RATE,
  flightEase,
  frameDistance,
  isTap,
  lineMayBeInReach,
  lineReach,
  nodeBaseSize,
  pickPointerTarget,
  type LineCandidate,
  type PickCandidate,
  type PointerTarget,
  viewOffsetTarget,
} from "./frame-rules";
import { iconReach } from "./label-plan";
import type { SceneRuntime } from "./scene-runtime";

type FreeRect = () => {
  left: number;
  top: number;
  right: number;
  bottom: number;
};

export interface CameraRigProps {
  model: GalaxyModel;
  home: Map<string, Vec3>;
  year: number;
  focusId: string | null;
  arrangement: FocusArrangement;
  /** Each increase turns the camera to face the disc (GalaxyState.faceViewRequest). */
  faceViewRequest: number;
  reducedMotion: boolean;
  freeRect: FreeRect;
  /** The theme's fog density at the overview distance. */
  fogDensity: number;
  runtime: SceneRuntime;
  /** The pair key of the line under the pointer (GalaxyState.hoverLine). */
  hoverLine: string | null;
  onPick: (id: string | null) => void;
  onHover: (id: string | null) => void;
  onHoverLine: (key: string | null) => void;
  /**
   * Called for a click or tap on a relationship line, with the pointer's
   * place in the viewport. Without it, a line is picked like empty space.
   */
  onPickLine?: (key: string, at: { x: number; y: number }) => void;
}

// How far the camera sits to frame the whole galaxy, and at least how far
// from a focused entity.
const OVERVIEW_RADIUS = 400;
const OVERVIEW_MIN_DISTANCE = 560;
const FOCUS_MIN_DISTANCE = 240;
// The camera looks down on a focus at least this much (the direction's
// height as a share of its length).
const FOCUS_LIFT = 0.12;
// Nodes fainter than this cannot be picked or hovered.
const PICKABLE_OPACITY = 0.25;

/**
 * A camera move to the origin. The camera's direction from its target turns
 * by `angle` about `axis` while its distance changes from `fromLength` to
 * `toLength`, so it swings around the focus without passing through it.
 */
interface Flight {
  t: number;
  fromTarget: Vector3;
  fromDirection: Vector3;
  axis: Vector3;
  angle: number;
  fromLength: number;
  toLength: number;
}

/** Mutable camera state the frame loop advances. */
interface CameraMotion {
  flight: Flight | null;
  /** The eased view offset, in px. */
  offset: { x: number; y: number };
  offsetTarget: { x: number; y: number };
  scratch: Vector3;
}

type Controls = ComponentRef<typeof OrbitControls>;

/**
 * Orbit controls, camera flights on focus changes, the view offset that
 * centres the galaxy in the area the panels leave free, fog that thins as the
 * camera backs away, and picking: a tap focuses the entity under the pointer
 * or picks the relationship line under it, and a mouse move reports the
 * hovered entity or line. An entity wins over a line under it.
 */
export function CameraRig(props: CameraRigProps) {
  const { focusId, arrangement, reducedMotion, runtime } = props;
  const get = useThree((state) => state.get);
  const controls = useRef<Controls>(null);
  const latest = useRef(props);
  useLayoutEffect(() => {
    latest.current = props;
  });
  const motion = useRef<CameraMotion>({
    flight: null,
    offset: { x: 0, y: 0 },
    offsetTarget: { x: 0, y: 0 },
    scratch: new Vector3(),
  });

  // Starts at the overview distance for the canvas the scene opens in.
  useLayoutEffect(() => {
    const { camera, gl } = get();
    if (!(camera instanceof PerspectiveCamera)) return;
    camera.position.setLength(
      overviewDistance(camera, gl.domElement, latest.current.freeRect),
    );
  }, [get]);

  // Choosing the disc lays it out facing the camera as it is now. Declared
  // before the focus effect, which sets the disc's basis itself on a focus
  // change.
  useEffect(() => {
    const orbit = controls.current;
    if (!orbit || arrangement !== "disc") return;
    const { camera } = get();
    const direction = camera.position.clone().sub(orbit.target);
    runtime.setDiscBasis(cameraBasis([direction.x, direction.y, direction.z]));
  }, [arrangement, get, runtime]);

  // Each focus change flies the camera to frame the focus (or the whole
  // galaxy). A focus's shells (or disc) are oriented toward where the camera
  // was heading; with shells, the camera then turns to the nearby direction
  // where connections cover the focus and each other least.
  useEffect(() => {
    const orbit = controls.current;
    const { camera, gl } = get();
    if (!orbit || !(camera instanceof PerspectiveCamera)) return;
    const canvas = gl.domElement;
    const current = latest.current;
    const toward = camera.position.clone().sub(orbit.target);
    let distance: number;
    if (focusId === null) {
      distance = overviewDistance(camera, canvas, current.freeRect);
    } else {
      toward.y = Math.max(toward.y, toward.length() * FOCUS_LIFT);
      const basis = cameraBasis([toward.x, toward.y, toward.z]);
      runtime.setBasis(basis);
      if (current.arrangement === "disc") runtime.setDiscBasis(basis);
      const view = focusView(current, focusId, basis, camera, canvas);
      distance = view.distance;
      toward.set(...view.direction);
    }
    startFlight(
      motion.current,
      orbit,
      camera,
      toward.setLength(distance),
      current.reducedMotion,
    );
  }, [focusId, get, runtime]);

  // A face-view request turns the camera in front of the disc, keeping its
  // distance.
  const faced = useRef(props.faceViewRequest);
  useEffect(() => {
    if (props.faceViewRequest === faced.current) return;
    faced.current = props.faceViewRequest;
    const orbit = controls.current;
    const { camera } = get();
    const current = latest.current;
    if (!orbit || current.focusId === null || current.arrangement !== "disc") {
      return;
    }
    const [x, y, z] = runtime.discBasis.back;
    startFlight(
      motion.current,
      orbit,
      camera,
      new Vector3(x, y, z).multiplyScalar(
        camera.position.distanceTo(orbit.target),
      ),
      current.reducedMotion,
    );
  }, [props.faceViewRequest, get, runtime]);

  // Grabbing the view ends a flight, so the user's drag is not fought.
  useEffect(() => {
    const orbit = controls.current;
    if (!orbit) return;
    const state = motion.current;
    const stop = () => {
      state.flight = null;
    };
    orbit.addEventListener("start", stop);
    return () => orbit.removeEventListener("start", stop);
  }, []);

  // Tells the label layer when the view moves and when the user lets go.
  useEffect(() => {
    const orbit = controls.current;
    if (!orbit) return;
    const changed = () => {
      runtime.viewVersion++;
    };
    const ended = () => {
      runtime.viewEndVersion++;
    };
    orbit.addEventListener("change", changed);
    orbit.addEventListener("end", ended);
    return () => {
      orbit.removeEventListener("change", changed);
      orbit.removeEventListener("end", ended);
    };
  }, [runtime]);

  useFrame((state, delta) => {
    const orbit = controls.current;
    if (!orbit) return;
    stepCamera(
      state,
      orbit,
      motion.current,
      Math.min(delta, 0.05),
      latest.current,
    );
  }, -4);

  // A tap (released within a few px of where it went down, with one
  // pointer) picks; a mouse move with no button pressed hovers.
  useEffect(() => {
    const { gl } = get();
    const canvas = gl.domElement;
    // Reused on every pointer event, so hovering allocates nothing.
    const candidates: PickCandidate[] = [];
    const lineCandidates: LineCandidate[] = [];
    const curve = new Float32Array(3);
    const hull = new Float32Array(6);
    const centre = new Vector3();
    const rim = new Vector3();
    const right = new Vector3();
    const pressed = new Map<number, { x: number; y: number }>();
    let gesturePointers = 0;
    let hovered: string | null = null;

    // The entity or line under the pointer. Nodes are measured by their
    // projected centre and drawn radius on screen (pickNearest gives small
    // nodes a fingertip's reach), lines by their projected curve.
    const targetAt = (event: PointerEvent): PointerTarget => {
      const rect = canvas.getBoundingClientRect();
      if (rect.width === 0 || rect.height === 0) return null;
      const camera = get().camera;
      right.setFromMatrixColumn(camera.matrixWorld, 0);
      const toScreenX = (ndc: number) => ((ndc + 1) / 2) * rect.width;
      const toScreenY = (ndc: number) => ((1 - ndc) / 2) * rect.height;
      let count = 0;
      for (const [id, node] of runtime.nodes) {
        if (!node.sprite.visible || node.opacity <= PICKABLE_OPACITY) continue;
        centre.copy(node.sprite.position).project(camera);
        // Behind the camera or past the far plane.
        if (centre.z < -1 || centre.z > 1) continue;
        rim
          .copy(right)
          .multiplyScalar(node.sprite.scale.x / 2)
          .add(node.sprite.position)
          .project(camera);
        const x = toScreenX(centre.x);
        const y = toScreenY(centre.y);
        const candidate = (candidates[count] ??= { id, x, y, radius: 0 });
        candidate.id = id;
        candidate.x = x;
        candidate.y = y;
        candidate.radius = Math.hypot(
          toScreenX(rim.x) - x,
          toScreenY(rim.y) - y,
        );
        count++;
      }
      const x = event.clientX - rect.left;
      const y = event.clientY - rect.top;
      const reach = lineReach(event.pointerType);
      // Projects a point to hull[at], with a NaN x behind the camera.
      const projectTo = (out: Float32Array, at: number) => {
        centre.project(camera);
        const behind = centre.z < -1 || centre.z > 1;
        out[at] = behind ? Number.NaN : toScreenX(centre.x);
        out[at + 1] = toScreenY(centre.y);
      };
      let lineCount = 0;
      for (const line of runtime.lines) {
        if (!line.pickable) continue;
        const a = runtime.nodes.get(line.a)?.sprite.position;
        const b = runtime.nodes.get(line.b)?.sprite.position;
        if (!a || !b) continue;
        // Three projections rule out most lines before the curve's 13.
        centre.copy(a);
        projectTo(hull, 0);
        curveControlPoint(a.x, a.y, a.z, b.x, b.y, b.z, curve, 0);
        centre.set(curve[0]!, curve[1]!, curve[2]!);
        projectTo(hull, 2);
        centre.copy(b);
        projectTo(hull, 4);
        if (!lineMayBeInReach(x, y, hull, reach)) continue;
        const candidate = (lineCandidates[lineCount] ??= {
          key: line.key,
          points: new Float32Array((CURVE_SEGMENTS + 1) * 2),
        });
        candidate.key = line.key;
        for (let s = 0; s <= CURVE_SEGMENTS; s++) {
          curvePoint(
            a.x,
            a.y,
            a.z,
            b.x,
            b.y,
            b.z,
            s / CURVE_SEGMENTS,
            curve,
            0,
          );
          centre.set(curve[0]!, curve[1]!, curve[2]!);
          projectTo(candidate.points, s * 2);
        }
        lineCount++;
      }
      return pickPointerTarget(
        x,
        y,
        candidates,
        count,
        lineCandidates,
        lineCount,
        reach,
      );
    };
    const setHovered = (target: PointerTarget) => {
      const id = target?.kind === "entity" ? target.id : null;
      const line = target?.kind === "line" ? target.key : null;
      const { hoverLine, onHover, onHoverLine, onPickLine } = latest.current;
      // Only an editor's lines respond to a click, so only theirs show the
      // pointer cursor.
      const cursor =
        id !== null || (line !== null && onPickLine) ? "pointer" : "";
      if (canvas.style.cursor !== cursor) canvas.style.cursor = cursor;
      if (id !== hovered) {
        hovered = id;
        onHover(id);
      }
      if (line !== hoverLine) onHoverLine(line);
    };

    const onDown = (event: PointerEvent) => {
      if (pressed.size === 0) gesturePointers = 0;
      pressed.set(event.pointerId, { x: event.clientX, y: event.clientY });
      gesturePointers = Math.max(gesturePointers, pressed.size);
    };
    const onUp = (event: PointerEvent) => {
      const down = pressed.get(event.pointerId);
      pressed.delete(event.pointerId);
      // A pinch is not a tap, even when one finger barely moved.
      if (!down || gesturePointers > 1) return;
      if (!isTap(down, { x: event.clientX, y: event.clientY })) return;
      const target = targetAt(event);
      const { onPick, onPickLine } = latest.current;
      if (target?.kind === "line" && onPickLine) {
        onPickLine(target.key, { x: event.clientX, y: event.clientY });
        return;
      }
      onPick(target?.kind === "entity" ? target.id : null);
    };
    const onCancel = (event: PointerEvent) => {
      pressed.delete(event.pointerId);
    };
    const onMove = (event: PointerEvent) => {
      if (event.pointerType !== "mouse" || event.buttons !== 0) return;
      setHovered(targetAt(event));
    };
    const onLeave = () => setHovered(null);

    canvas.addEventListener("pointerdown", onDown);
    canvas.addEventListener("pointerup", onUp);
    canvas.addEventListener("pointercancel", onCancel);
    // A pointer whose capture is lost may never send pointerup; forgetting it
    // keeps it from turning the next tap into a "pinch".
    canvas.addEventListener("lostpointercapture", onCancel);
    canvas.addEventListener("pointermove", onMove);
    canvas.addEventListener("pointerleave", onLeave);
    return () => {
      canvas.removeEventListener("pointerdown", onDown);
      canvas.removeEventListener("pointerup", onUp);
      canvas.removeEventListener("pointercancel", onCancel);
      canvas.removeEventListener("lostpointercapture", onCancel);
      canvas.removeEventListener("pointermove", onMove);
      canvas.removeEventListener("pointerleave", onLeave);
      canvas.style.cursor = "";
    };
  }, [get, runtime]);

  return (
    <OrbitControls
      ref={controls}
      makeDefault
      enableDamping
      dampingFactor={0.07}
      minDistance={80}
      maxDistance={1600}
      autoRotate={focusId === null && !reducedMotion}
      autoRotateSpeed={0.3}
    />
  );
}

/**
 * Flies the camera to `toOffset` from the origin, or with reduced motion
 * puts it there at once.
 */
function startFlight(
  motion: CameraMotion,
  orbit: Controls,
  camera: { position: Vector3 },
  toOffset: Vector3,
  reducedMotion: boolean,
): void {
  if (reducedMotion) {
    motion.flight = null;
    orbit.target.set(0, 0, 0);
    camera.position.copy(toOffset);
    orbit.update();
    return;
  }
  const fromOffset = camera.position.clone().sub(orbit.target);
  const fromDirection = fromOffset.clone().normalize();
  const toDirection = toOffset.clone().normalize();
  const axis = fromDirection.clone().cross(toDirection);
  if (axis.lengthSq() < 1e-12) {
    // Straight ahead or straight behind: turn about the camera's up.
    const [x, y, z] = cameraBasis([
      fromDirection.x,
      fromDirection.y,
      fromDirection.z,
    ]).up;
    axis.set(x, y, z);
  }
  motion.flight = {
    t: 0,
    fromTarget: orbit.target.clone(),
    fromDirection,
    axis: axis.normalize(),
    angle: fromDirection.angleTo(toDirection),
    fromLength: fromOffset.length(),
    toLength: toOffset.length(),
  };
}

/**
 * Where the camera looks from at a focus, and how far away it stands. The
 * distance fits the outer ring of connections, plus the largest connection
 * icon, in the free area. With shells, the direction is the one near the
 * basis's back where connections overlap least; with a disc, it is the
 * basis's back, facing the disc.
 */
function focusView(
  props: CameraRigProps,
  focusId: string,
  basis: RingBasis,
  camera: PerspectiveCamera,
  canvas: HTMLCanvasElement,
): { direction: Vec3; distance: number } {
  const { model, home, year, arrangement } = props;
  const neighbors = focusNeighbors(model, focusId, year);
  const ids = [...neighbors.keys()].filter((id) => home.has(id));
  const iconRadius = (id: string) =>
    nodeBaseSize(model.degree.get(id) ?? 0) *
    (id === focusId ? 1.3 : 1) *
    iconReach(id, focusId, null);
  const outer = ids.some((id) => neighbors.get(id) === "inactive")
    ? FOCUS_RADIUS.inactive
    : FOCUS_RADIUS.active;
  const largestIcon = Math.max(0, ...ids.map(iconRadius));
  const distance = Math.max(
    FOCUS_MIN_DISTANCE,
    focusFrameDistance(
      outer + largestIcon,
      camera.fov,
      freeSize(props.freeRect),
      canvas.clientHeight,
    ),
  );
  if (arrangement === "disc" || ids.length === 0) {
    return { direction: basis.back, distance };
  }
  const targets = focusTargets(model, home, focusId, year, basis, neighbors);
  const { direction } = leastOccludedDirection({
    points: ids.map((id) => targets.get(id)!),
    radii: ids.map(iconRadius),
    focusRadius: iconRadius(focusId),
    current: basis.back,
    distance,
  });
  return { direction, distance };
}

function freeSize(freeRect: FreeRect): { width: number; height: number } {
  const free = freeRect();
  return { width: free.right - free.left, height: free.bottom - free.top };
}

function overviewDistance(
  camera: PerspectiveCamera,
  canvas: HTMLCanvasElement,
  freeRect: FreeRect,
): number {
  return Math.max(
    OVERVIEW_MIN_DISTANCE,
    frameDistance(
      OVERVIEW_RADIUS,
      camera.fov,
      freeSize(freeRect),
      canvas.clientHeight,
    ),
  );
}

/** Advances a flight, the view offset, and the fog for one frame. */
function stepCamera(
  state: RootState,
  orbit: Controls,
  motion: CameraMotion,
  dt: number,
  props: CameraRigProps,
): void {
  const { camera, gl, scene } = state;
  if (!(camera instanceof PerspectiveCamera)) return;

  const flight = motion.flight;
  if (flight) {
    flight.t = Math.min(1, flight.t + dt * FLIGHT_RATE);
    const k = flightEase(flight.t);
    // Every flight ends at the origin, where the focus (or the galaxy's
    // centre) is.
    orbit.target.copy(flight.fromTarget).multiplyScalar(1 - k);
    camera.position.copy(orbit.target).add(
      motion.scratch
        .copy(flight.fromDirection)
        .applyAxisAngle(flight.axis, flight.angle * k)
        .multiplyScalar(
          flight.fromLength + (flight.toLength - flight.fromLength) * k,
        ),
    );
    if (flight.t >= 1) motion.flight = null;
  }

  const canvas = gl.domElement;
  const width = canvas.clientWidth;
  const height = canvas.clientHeight;
  if (width > 0 && height > 0) {
    viewOffsetTarget(props.freeRect(), width, height, motion.offsetTarget);
    const step = props.reducedMotion ? 1 : easeFactor(EASE.viewOffset, dt);
    motion.offset.x += (motion.offsetTarget.x - motion.offset.x) * step;
    motion.offset.y += (motion.offsetTarget.y - motion.offset.y) * step;
    camera.setViewOffset(
      width,
      height,
      -motion.offset.x,
      -motion.offset.y,
      width,
      height,
    );
  }

  // Fog thins as the camera backs away, so a far camera (on a small screen)
  // does not wash the galaxy out.
  if (scene.fog instanceof FogExp2) {
    scene.fog.density =
      (props.fogDensity * OVERVIEW_MIN_DISTANCE) /
      Math.max(OVERVIEW_MIN_DISTANCE, camera.position.distanceTo(orbit.target));
  }
}
