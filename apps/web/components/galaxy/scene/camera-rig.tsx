"use client";

import { OrbitControls } from "@react-three/drei";
import { useFrame, useThree, type RootState } from "@react-three/fiber";
import {
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type ComponentRef,
} from "react";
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
  freeTangents,
  leastOccludedDirection,
  locateOffset,
  overviewFitDistance,
  type FramedPoint,
} from "./focus-view";
import {
  curveControlPoint,
  curvePoint,
  CURVE_SEGMENTS,
  EASE,
  easeFactor,
  FLIGHT_RATE,
  flightEase,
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
  /** The entities the scene draws; null when it draws them all. */
  visibleIds: Set<string> | null;
  year: number;
  focusId: string | null;
  hoverId: string | null;
  /** An entity the reader asked to be shown; the camera turns to it when it is out of view. */
  locateId: string | null;
  arrangement: FocusArrangement;
  /** Each increase turns the camera to face the disc (GalaxyState.faceViewRequest). */
  faceViewRequest: number;
  /** Each increase frames the focus, or the whole galaxy, again (GalaxyState.frameRequest). */
  frameRequest: number;
  /** The camera moves by the change in this count (GalaxyState.zoomSteps). */
  zoomSteps: number;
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

// The camera's distance from its target stays between these.
const MIN_DISTANCE = 80;
const MAX_DISTANCE = 1600;
// Where the overview looks from.
const OVERVIEW_DIRECTION: Vec3 = [0, 90, 560];
// The overview of a few entities close together still leaves space around them.
const OVERVIEW_MIN_DISTANCE = 300;
// Room for the names at the edges of the overview, in px.
const OVERVIEW_MARGIN = { x: 44, y: 28 };
// The distance the theme's fog density is set for.
const FOG_DISTANCE = 560;
// How far the camera is at least from a focused entity.
const FOCUS_MIN_DISTANCE = 240;
// One zoom step leaves this share of the distance.
const ZOOM_STEP = 0.75;
// The camera looks down on a focus at least this much (the direction's
// height as a share of its length).
const FOCUS_LIFT = 0.12;
// Nodes fainter than this cannot be picked or hovered.
const PICKABLE_OPACITY = 0.25;

/**
 * A camera move. The point it looks at goes from `fromTarget` to `toTarget`
 * while its direction from that point turns by `angle` about `axis` and its
 * distance changes from `fromLength` to `toLength`, so it swings around the
 * focus without passing through it.
 */
interface Flight {
  t: number;
  fromTarget: Vector3;
  toTarget: Vector3;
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
 * Orbit controls, camera flights on focus changes and on request, the view
 * offset that centres the galaxy in the area the panels leave free, fog that
 * thins as the camera backs away, and picking: a tap focuses the entity under
 * the pointer or picks the relationship line under it, and a mouse move
 * reports the hovered entity or line. An entity wins over a line under it.
 */
export function CameraRig(props: CameraRigProps) {
  const { focusId, arrangement, reducedMotion, runtime } = props;
  const { hoverId, locateId, frameRequest, zoomSteps } = props;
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

  // The galaxy turns slowly until the reader does anything with it. After
  // that it stays where they put it, so names don't move while they read.
  const [turning, setTurning] = useState(true);
  const inUse =
    focusId !== null ||
    hoverId !== null ||
    locateId !== null ||
    frameRequest > 0 ||
    zoomSteps !== 0;
  if (turning && inUse) setTurning(false);

  // Starts at the overview for the canvas the scene opens in.
  useLayoutEffect(() => {
    const { camera, gl } = get();
    if (!(camera instanceof PerspectiveCamera)) return;
    camera.position
      .set(...OVERVIEW_DIRECTION)
      .setLength(
        overviewDistance(
          latest.current,
          OVERVIEW_DIRECTION,
          camera,
          gl.domElement,
        ),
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
  // galaxy), and so does each request to frame it again. A focus's shells (or
  // disc) are oriented toward where the camera was heading; with shells, the
  // camera then turns to the nearby direction where connections cover the
  // focus and each other least. Framing the same focus again keeps its shells
  // and returns to the view they were made for, and framing the galaxy again
  // returns to where the overview opened.
  const framed = useRef({ focusId, frameRequest });
  useEffect(() => {
    const orbit = controls.current;
    const { camera, gl } = get();
    if (!orbit || !(camera instanceof PerspectiveCamera)) return;
    const canvas = gl.domElement;
    const current = latest.current;
    const again = framed.current.frameRequest !== frameRequest;
    const sameFocus = framed.current.focusId === focusId;
    framed.current = { focusId, frameRequest };
    const toward = camera.position.clone().sub(orbit.target);
    let distance: number;
    if (focusId === null) {
      if (again) toward.set(...OVERVIEW_DIRECTION);
      distance = overviewDistance(
        current,
        [toward.x, toward.y, toward.z],
        camera,
        canvas,
      );
    } else if (again && sameFocus) {
      const basis =
        current.arrangement === "disc" ? runtime.discBasis : runtime.basis;
      const view = focusView(current, focusId, basis, camera, canvas);
      distance = view.distance;
      toward.set(...view.direction);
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
  }, [focusId, frameRequest, get, runtime]);

  // An entity the reader locates outside the free area is brought into view.
  useEffect(() => {
    const orbit = controls.current;
    const { camera, gl } = get();
    if (locateId === null || !orbit) return;
    if (!(camera instanceof PerspectiveCamera)) return;
    const current = latest.current;
    const position = placeOf(current, locateId);
    if (!position || inFreeArea(position, current, camera, gl.domElement)) {
      return;
    }
    const offset = locateOffset(
      { position, radius: iconRadiusOf(current.model, locateId) },
      freeTangents(
        camera.fov,
        freeSize(current.freeRect),
        gl.domElement.clientHeight,
        OVERVIEW_MARGIN,
      ),
      FOCUS_MIN_DISTANCE,
    );
    startFlight(
      motion.current,
      orbit,
      camera,
      new Vector3(...offset).clampLength(MIN_DISTANCE, MAX_DISTANCE),
      current.reducedMotion,
    );
  }, [locateId, get]);

  // Zoom steps move the camera along its line of sight, counted from where a
  // flight under way will end, so quick presses add up.
  const zoomed = useRef(zoomSteps);
  useEffect(() => {
    const steps = zoomSteps - zoomed.current;
    zoomed.current = zoomSteps;
    const orbit = controls.current;
    const { camera } = get();
    if (steps === 0 || !orbit) return;
    const { target, offset } = flightEnd(motion.current, orbit, camera);
    startFlight(
      motion.current,
      orbit,
      camera,
      offset
        .multiplyScalar(ZOOM_STEP ** steps)
        .clampLength(MIN_DISTANCE, MAX_DISTANCE),
      latest.current.reducedMotion,
      target,
    );
  }, [zoomSteps, get]);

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

    const stopTurning = () => setTurning(false);
    const onDown = (event: PointerEvent) => {
      stopTurning();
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
      stopTurning();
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
      minDistance={MIN_DISTANCE}
      maxDistance={MAX_DISTANCE}
      autoRotate={turning && !reducedMotion}
      autoRotateSpeed={0.3}
    />
  );
}

/** Where the camera is going: the flight's end, or where it is with no flight. */
function flightEnd(
  { flight }: CameraMotion,
  orbit: Controls,
  camera: { position: Vector3 },
): { target: Vector3; offset: Vector3 } {
  if (!flight) {
    return {
      target: orbit.target.clone(),
      offset: camera.position.clone().sub(orbit.target),
    };
  }
  return {
    target: flight.toTarget.clone(),
    offset: flight.fromDirection
      .clone()
      .applyAxisAngle(flight.axis, flight.angle)
      .multiplyScalar(flight.toLength),
  };
}

/**
 * Flies the camera to `toOffset` from `toTarget` (the origin, where the focus
 * or the galaxy's centre is, unless given), or with reduced motion puts it
 * there at once.
 */
function startFlight(
  motion: CameraMotion,
  orbit: Controls,
  camera: { position: Vector3 },
  toOffset: Vector3,
  reducedMotion: boolean,
  toTarget: Vector3 = new Vector3(),
): void {
  if (reducedMotion) {
    motion.flight = null;
    orbit.target.copy(toTarget);
    camera.position.copy(toTarget).add(toOffset);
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
    toTarget,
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
  const iconRadius = (id: string) => iconRadiusOf(model, id, focusId);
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

/** An entity's icon radius in world units, larger with its ring when it is the focus. */
function iconRadiusOf(
  model: GalaxyModel,
  id: string,
  focusId: string | null = null,
): number {
  return (
    nodeBaseSize(model.degree.get(id) ?? 0) *
    (id === focusId ? 1.3 : 1) *
    iconReach(id, focusId, null)
  );
}

/** The distance that keeps every drawn entity in the free area as the view turns. */
function overviewDistance(
  { model, home, visibleIds, freeRect }: CameraRigProps,
  direction: Vec3,
  camera: PerspectiveCamera,
  canvas: HTMLCanvasElement,
): number {
  const points: FramedPoint[] = [];
  for (const [id, position] of home) {
    if (visibleIds && !visibleIds.has(id)) continue;
    points.push({ position, radius: iconRadiusOf(model, id) });
  }
  const distance = overviewFitDistance(
    points,
    direction,
    freeTangents(
      camera.fov,
      freeSize(freeRect),
      canvas.clientHeight,
      OVERVIEW_MARGIN,
    ),
  );
  return Math.min(MAX_DISTANCE, Math.max(OVERVIEW_MIN_DISTANCE, distance));
}

/** Where an entity is, or is easing to, with the current focus. */
function placeOf(
  { model, home, focusId, year, arrangement, runtime }: CameraRigProps,
  id: string,
): Vec3 | undefined {
  if (focusId === null) return home.get(id);
  return focusTargets(
    model,
    home,
    focusId,
    year,
    runtime.basis,
    null,
    arrangement,
    runtime.discBasis,
  ).get(id);
}

/** Whether a point is drawn inside the area the panels leave free. */
function inFreeArea(
  [x, y, z]: Vec3,
  { freeRect }: CameraRigProps,
  camera: PerspectiveCamera,
  canvas: HTMLCanvasElement,
): boolean {
  camera.updateMatrixWorld();
  const point = new Vector3(x, y, z).project(camera);
  if (point.z < -1 || point.z > 1) return false;
  const left = ((point.x + 1) / 2) * canvas.clientWidth;
  const top = ((1 - point.y) / 2) * canvas.clientHeight;
  const free = freeRect();
  return (
    left > free.left && left < free.right && top > free.top && top < free.bottom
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
    orbit.target.lerpVectors(flight.fromTarget, flight.toTarget, k);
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
      (props.fogDensity * FOG_DISTANCE) /
      Math.max(FOG_DISTANCE, camera.position.distanceTo(orbit.target));
  }
}
