"use client";

import { OrbitControls } from "@react-three/drei";
import { useFrame, useThree, type RootState } from "@react-three/fiber";
import { useEffect, useLayoutEffect, useRef, type ComponentRef } from "react";
import { FogExp2, PerspectiveCamera, Vector3 } from "three";
import {
  EASE,
  easeFactor,
  FLIGHT_RATE,
  flightEase,
  frameDistance,
  isTap,
  pickNearest,
  type PickCandidate,
  viewOffsetTarget,
} from "./frame-rules";
import type { SceneRuntime } from "./scene-runtime";

type FreeRect = () => {
  left: number;
  top: number;
  right: number;
  bottom: number;
};

export interface CameraRigProps {
  focusId: string | null;
  reducedMotion: boolean;
  freeRect: FreeRect;
  /** The theme's fog density at the overview distance. */
  fogDensity: number;
  runtime: SceneRuntime;
  onPick: (id: string | null) => void;
  onHover: (id: string | null) => void;
}

// How far the camera sits to frame the whole galaxy, and to frame a focused
// entity with its connections.
const OVERVIEW_RADIUS = 400;
const OVERVIEW_MIN_DISTANCE = 560;
const FOCUS_RADIUS = 195;
const FOCUS_RADIUS_NARROW = 165;
const FOCUS_MIN_DISTANCE = 240;
// Below this canvas width the focus is framed tighter, as on phones.
const NARROW_WIDTH = 768;
// Nodes fainter than this cannot be picked or hovered.
const PICKABLE_OPACITY = 0.25;

interface Flight {
  t: number;
  fromTarget: Vector3;
  fromOffset: Vector3;
  toOffset: Vector3;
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
 * and a mouse move reports the hovered one.
 */
export function CameraRig(props: CameraRigProps) {
  const { focusId, reducedMotion, runtime } = props;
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

  // Each focus change flies the camera to frame the focus (or the whole
  // galaxy) and orients the focus shells toward where the camera will end up.
  useEffect(() => {
    const orbit = controls.current;
    const { camera, gl } = get();
    if (!orbit || !(camera instanceof PerspectiveCamera)) return;
    const canvas = gl.domElement;
    const focused = focusId !== null;
    const distance = focused
      ? Math.max(
          FOCUS_MIN_DISTANCE,
          frameDistance(
            canvas.clientWidth < NARROW_WIDTH
              ? FOCUS_RADIUS_NARROW
              : FOCUS_RADIUS,
            camera.fov,
            freeSize(latest.current.freeRect),
            canvas.clientHeight,
          ),
        )
      : overviewDistance(camera, canvas, latest.current.freeRect);
    const direction = camera.position.clone().sub(orbit.target);
    // Looks down on a focus a little, so its ring never lies edge-on.
    if (focused) direction.y = Math.max(direction.y, direction.length() * 0.12);
    const toOffset = direction.clone().setLength(distance);

    const back = direction.clone().normalize();
    const right = new Vector3(0, 1, 0).cross(back).normalize();
    const up = back.clone().cross(right);
    runtime.setBasis({
      right: [right.x, right.y, right.z],
      up: [up.x, up.y, up.z],
      back: [back.x, back.y, back.z],
    });

    if (latest.current.reducedMotion) {
      motion.current.flight = null;
      orbit.target.set(0, 0, 0);
      camera.position.copy(toOffset);
      orbit.update();
      return;
    }
    motion.current.flight = {
      t: 0,
      fromTarget: orbit.target.clone(),
      fromOffset: camera.position.clone().sub(orbit.target),
      toOffset,
    };
  }, [focusId, get, runtime]);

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
    const centre = new Vector3();
    const rim = new Vector3();
    const right = new Vector3();
    const pressed = new Map<number, { x: number; y: number }>();
    let gesturePointers = 0;
    let hovered: string | null = null;

    // The entity under the pointer, by each node's projected centre and
    // drawn radius on screen (pickNearest gives small nodes a fingertip's
    // reach).
    const entityAt = (event: PointerEvent): string | null => {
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
      return pickNearest(
        event.clientX - rect.left,
        event.clientY - rect.top,
        candidates,
        count,
      );
    };
    const setHovered = (id: string | null) => {
      if (id === hovered) return;
      hovered = id;
      canvas.style.cursor = id ? "pointer" : "";
      latest.current.onHover(id);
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
      latest.current.onPick(entityAt(event));
    };
    const onCancel = (event: PointerEvent) => {
      pressed.delete(event.pointerId);
    };
    const onMove = (event: PointerEvent) => {
      if (event.pointerType !== "mouse" || event.buttons !== 0) return;
      setHovered(entityAt(event));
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
    camera.position
      .copy(orbit.target)
      .add(motion.scratch.copy(flight.fromOffset).lerp(flight.toOffset, k));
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
