"use client";

import { OrbitControls } from "@react-three/drei";
import { useFrame, useThree, type RootState } from "@react-three/fiber";
import {
  useCallback,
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
  createCameraHold,
  createSizeWatch,
  distanceLimit,
  flightEnd,
  flightPlace,
  framedDistance,
  locateMove,
  MIN_DISTANCE,
  planFlight,
  zoomedDistance,
  zoomLimitAt,
  type CameraHold,
  type CameraPlace,
  type Flight,
  type FreeArea,
  type SizeWatch,
  type ViewSize,
} from "./camera-moves";
import {
  cameraBasis,
  focusFrameDistance,
  freeTangents,
  leastOccludedDirection,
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
  isTap,
  lineMayBeInReach,
  lineReach,
  nodeBaseSize,
  PICKABLE_OPACITY,
  pickPointerTarget,
  type LineCandidate,
  type PickCandidate,
  type PointerTarget,
  viewOffsetTarget,
} from "./frame-rules";
import { iconReach } from "./label-plan";
import type { SceneRuntime } from "./scene-runtime";

type FreeRect = () => FreeArea;

export interface CameraRigProps {
  model: GalaxyModel;
  home: Map<string, Vec3>;
  /** The entities the overview keeps in view; null for the whole world. */
  framedIds: Set<string> | null;
  year: number;
  focusId: string | null;
  /** An entity the reader asked to be shown; the camera turns to it when it is out of view. */
  locateId: string | null;
  /** Grows each time the reader asks (GalaxyState.locateRequest). */
  locateRequest: number;
  arrangement: FocusArrangement;
  /** Each increase turns the camera to face the disc (GalaxyState.faceViewRequest). */
  faceViewRequest: number;
  /** Each increase frames the focus, or the whole galaxy, again (GalaxyState.frameRequest). */
  frameRequest: number;
  /** The camera moves by the change in this count (GalaxyState.zoomSteps). */
  zoomSteps: number;
  /** Called when the camera reaches or leaves the end of its range. */
  onZoomLimit: (limit: "in" | "out" | null) => void;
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
// The camera looks down on a focus at least this much (the direction's
// height as a share of its length).
const FOCUS_LIFT = 0.12;

/** Mutable camera state the frame loop advances. */
interface CameraMotion {
  flight: Flight | null;
  /** The eased view offset, in px. */
  offset: { x: number; y: number };
  offsetTarget: { x: number; y: number };
  scratch: CameraPlace;
  hold: CameraHold;
  sizes: SizeWatch;
  size: ViewSize;
  /** The furthest the camera may be from its target. */
  limit: number;
  zoomLimit: "in" | "out" | null;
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
  const { focusId, arrangement, runtime } = props;
  const { locateId, locateRequest, frameRequest, framedIds, zoomSteps } = props;
  const get = useThree((state) => state.get);
  const controls = useRef<Controls>(null);
  const latest = useRef(props);
  useLayoutEffect(() => {
    latest.current = props;
  });
  const [initialMotion] = useState(createMotion);
  const motion = useRef(initialMotion);

  // Starts at the overview for the canvas the scene opens in.
  useLayoutEffect(() => {
    const orbit = controls.current;
    const { camera, gl } = get();
    if (!orbit || !(camera instanceof PerspectiveCamera)) return;
    const distance = overviewDistance(
      latest.current,
      OVERVIEW_DIRECTION,
      camera,
      gl.domElement,
    );
    camera.position.set(...OVERVIEW_DIRECTION).setLength(distance);
    noteFraming(motion.current, orbit, distance, latest.current, gl.domElement);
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

  // Frames the focus or the whole galaxy, from the camera's own side unless
  // `reset` returns it to where the view opens. A new focus's shells (or disc)
  // are oriented toward where the camera was heading; with shells, the camera
  // then turns to the nearby direction where connections cover the focus and
  // each other least. `keepShells` leaves them as they are and returns to the
  // view they were made for.
  const frame = useCallback(
    ({ reset = false, keepShells = false }) => {
      const orbit = controls.current;
      const { camera, gl } = get();
      if (!orbit || !(camera instanceof PerspectiveCamera)) return;
      const canvas = gl.domElement;
      const current = latest.current;
      const { focusId: focus } = current;
      const { offset: toward } = flightEnd(motion.current.flight, {
        target: orbit.target,
        position: camera.position,
      });
      let distance: number;
      if (focus === null) {
        if (reset) toward.set(...OVERVIEW_DIRECTION);
        distance = overviewDistance(
          current,
          [toward.x, toward.y, toward.z],
          camera,
          canvas,
        );
      } else {
        let basis =
          current.arrangement === "disc" ? runtime.discBasis : runtime.basis;
        if (!keepShells) {
          toward.y = Math.max(toward.y, toward.length() * FOCUS_LIFT);
          basis = cameraBasis([toward.x, toward.y, toward.z]);
          runtime.setBasis(basis);
          if (current.arrangement === "disc") runtime.setDiscBasis(basis);
        }
        const view = focusView(current, focus, basis, camera, canvas);
        distance = view.distance;
        toward.set(...view.direction);
      }
      noteFraming(motion.current, orbit, distance, current, canvas);
      startFlight(
        motion.current,
        orbit,
        camera,
        toward.setLength(distance),
        current.reducedMotion,
      );
    },
    [get, runtime],
  );

  // Each focus change flies the camera to frame the focus (or the whole
  // galaxy), and so does each request to frame it again.
  const framed = useRef({ focusId, frameRequest });
  useEffect(() => {
    const reset = framed.current.frameRequest !== frameRequest;
    const keepShells = reset && framed.current.focusId === focusId;
    framed.current = { focusId, frameRequest };
    frame({ reset, keepShells });
  }, [focusId, frameRequest, frame]);

  // Entities that a search adds to a large world can be outside the view, so
  // the camera backs away to show them unless the reader has moved it.
  useEffect(() => {
    const orbit = controls.current;
    const { camera, gl } = get();
    const current = latest.current;
    if (!orbit || !(camera instanceof PerspectiveCamera)) return;
    if (current.focusId !== null || motion.current.hold.held) return;
    const { offset } = flightEnd(motion.current.flight, {
      target: orbit.target,
      position: camera.position,
    });
    const needed = overviewDistance(
      current,
      [offset.x, offset.y, offset.z],
      camera,
      gl.domElement,
    );
    if (needed > offset.length() + 1) frame({});
  }, [framedIds, frame, get]);

  // An entity the reader locates outside the free area is brought into view,
  // again each time they ask.
  useEffect(() => {
    const orbit = controls.current;
    const { camera, gl } = get();
    if (locateId === null || !orbit) return;
    if (!(camera instanceof PerspectiveCamera)) return;
    const current = latest.current;
    const position = placeOf(current, locateId);
    if (!position) return;
    const canvas = gl.domElement;
    const offset = locateMove(
      { position, radius: iconRadiusOf(current.model, locateId) },
      camera,
      { width: canvas.clientWidth, height: canvas.clientHeight },
      current.freeRect(),
      OVERVIEW_MARGIN,
      FOCUS_MIN_DISTANCE,
    );
    if (!offset) return;
    motion.current.hold.take();
    const toOffset = new Vector3(...offset);
    startFlight(
      motion.current,
      orbit,
      camera,
      toOffset.setLength(
        zoomedDistance(toOffset.length(), 0, motion.current.limit),
      ),
      current.reducedMotion,
    );
  }, [locateId, locateRequest, get]);

  // Zoom steps move the camera along its line of sight, counted from where a
  // flight under way will end, so quick presses add up.
  const zoomed = useRef(zoomSteps);
  useEffect(() => {
    const steps = zoomSteps - zoomed.current;
    zoomed.current = zoomSteps;
    const orbit = controls.current;
    const { camera } = get();
    if (steps === 0 || !orbit) return;
    const { target, offset } = flightEnd(motion.current.flight, {
      target: orbit.target,
      position: camera.position,
    });
    motion.current.hold.take();
    startFlight(
      motion.current,
      orbit,
      camera,
      offset.setLength(
        zoomedDistance(offset.length(), steps, motion.current.limit),
      ),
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

  // Grabbing the view ends a flight, so the user's drag is not fought, and
  // moving it makes the view theirs.
  useEffect(() => {
    const orbit = controls.current;
    if (!orbit) return;
    const state = motion.current;
    const start = () => {
      state.flight = null;
      state.hold.pressed();
    };
    orbit.addEventListener("start", start);
    orbit.addEventListener("change", state.hold.moved);
    orbit.addEventListener("end", state.hold.released);
    return () => {
      orbit.removeEventListener("start", start);
      orbit.removeEventListener("change", state.hold.moved);
      orbit.removeEventListener("end", state.hold.released);
    };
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
    // The view is framed again when the panels or the window change size.
    const { size, sizes, hold } = motion.current;
    if (sizes.due(size, state.clock.elapsedTime) && !hold.held) {
      frame({ keepShells: true });
    }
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
      minDistance={MIN_DISTANCE}
    />
  );
}

function createMotion(): CameraMotion {
  return {
    flight: null,
    offset: { x: 0, y: 0 },
    offsetTarget: { x: 0, y: 0 },
    scratch: { target: new Vector3(), offset: new Vector3() },
    hold: createCameraHold(),
    sizes: createSizeWatch(),
    size: { width: 0, height: 0, canvas: 0 },
    limit: distanceLimit(0),
    zoomLimit: null,
  };
}

/** Records that Loreum framed the view, from `distance` and for the free area as it is now. */
function noteFraming(
  motion: CameraMotion,
  orbit: Controls,
  distance: number,
  { freeRect }: CameraRigProps,
  canvas: HTMLCanvasElement,
): void {
  motion.hold.framed();
  motion.sizes.framed({ ...freeSize(freeRect), canvas: canvas.clientHeight });
  motion.limit = distanceLimit(distance);
  // The controls pull a camera beyond their limit in at once, so on its way
  // in from further out it keeps the room it has.
  orbit.maxDistance = Math.max(
    motion.limit,
    orbit.object.position.distanceTo(orbit.target),
  );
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
  motion.flight = planFlight(
    {
      target: orbit.target,
      offset: camera.position.clone().sub(orbit.target),
    },
    { target: toTarget, offset: toOffset },
  );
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
  const distance = framedDistance(
    focusFrameDistance(
      outer + largestIcon,
      camera.fov,
      freeSize(props.freeRect),
      canvas.clientHeight,
    ),
    FOCUS_MIN_DISTANCE,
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

/** The distance that keeps the overview's entities in the free area, from any side. */
function overviewDistance(
  { model, home, framedIds, freeRect }: CameraRigProps,
  direction: Vec3,
  camera: PerspectiveCamera,
  canvas: HTMLCanvasElement,
): number {
  const points: FramedPoint[] = [];
  for (const [id, position] of home) {
    if (framedIds && !framedIds.has(id)) continue;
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
  return framedDistance(distance, OVERVIEW_MIN_DISTANCE);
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
    const { target, offset } = flightPlace(flight, motion.scratch);
    orbit.target.copy(target);
    camera.position.copy(target).add(offset);
    if (flight.t >= 1) motion.flight = null;
  }

  const canvas = gl.domElement;
  const width = canvas.clientWidth;
  const height = canvas.clientHeight;
  if (width > 0 && height > 0) {
    const free = props.freeRect();
    motion.size.width = free.right - free.left;
    motion.size.height = free.bottom - free.top;
    motion.size.canvas = height;
    viewOffsetTarget(free, width, height, motion.offsetTarget);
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

  const distance = motion.flight
    ? motion.flight.toLength
    : camera.position.distanceTo(orbit.target);
  const zoomLimit = zoomLimitAt(distance, motion.limit);
  if (zoomLimit !== motion.zoomLimit) {
    motion.zoomLimit = zoomLimit;
    props.onZoomLimit(zoomLimit);
  }

  // Fog thins as the camera backs away, so a far camera (on a small screen)
  // does not wash the galaxy out.
  if (scene.fog instanceof FogExp2) {
    scene.fog.density =
      (props.fogDensity * FOG_DISTANCE) /
      Math.max(FOG_DISTANCE, camera.position.distanceTo(orbit.target));
  }
}
