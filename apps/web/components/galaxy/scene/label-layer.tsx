"use client";

import { useFrame } from "@react-three/fiber";
import {
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  type RefObject,
} from "react";
import { Vector3, type Camera } from "three";
import {
  orderLabelCandidates,
  pairLabelText,
  type LabelBox,
} from "@/lib/galaxy/labels";
import { focusNeighbors } from "@/lib/galaxy/layout";
import type { GalaxyModel } from "@/lib/galaxy/model";
import { sliderSteps } from "@/lib/galaxy/time";
import type { SceneTheme } from "@/lib/themes/scene";
import { curvePoint } from "./frame-rules";
import {
  iconReach,
  labelCorner,
  planLabels,
  yearStepFor,
  type LabelSide,
  type EdgeLabelCandidate,
  type EntityLabelCandidate,
} from "./label-plan";
import type { NodeRuntime, SceneRuntime } from "./scene-runtime";

export interface LabelLayerProps {
  /** The overlay element over the canvas that the labels are drawn in. */
  container: RefObject<HTMLDivElement | null>;
  model: GalaxyModel;
  visibleIds: Set<string> | null;
  focusId: string | null;
  hoverId: string | null;
  locateId: string | null;
  year: number;
  matchIds: Set<string> | null;
  scene: SceneTheme;
  runtime: SceneRuntime;
}

type LabelKind = "entity" | "connection" | "hover" | "focus" | "relationship";
const LABEL_KINDS: readonly LabelKind[] = [
  "entity",
  "connection",
  "hover",
  "focus",
  "relationship",
];

// The halo is the theme's labelHalo, set on the overlay as --galaxy-label-halo.
// Flat, Fantasy, and Console restyle labels by data-kind in themes.css
// ("Theme touches").
const BASE =
  "absolute left-0 top-0 whitespace-nowrap will-change-transform [text-shadow:0_0_4px_var(--galaxy-label-halo),0_0_2px_var(--galaxy-label-halo),0_0_1px_var(--galaxy-label-halo)]";
const KIND_CLASS: Record<LabelKind, string> = {
  entity: `${BASE} font-sans text-[11px] leading-[1.2] font-medium text-muted-foreground`,
  connection: `${BASE} font-sans text-[12.5px] leading-[1.2] font-medium text-foreground`,
  hover: `${BASE} font-sans text-[11px] leading-[1.2] font-semibold text-foreground`,
  focus: `${BASE} font-display text-[15px] leading-[1.2] text-foreground`,
  relationship: `${BASE} font-sans text-[11.5px] leading-none font-medium text-signal-text`,
};

// Entities fainter than this get no label, as in the prototype.
const LABEL_OPACITY = 0.08;
// Placement reruns at most this often while the view moves.
const PLACEMENT_INTERVAL = 0.15;
// After a focus, year, hover, or filter change, nodes ease to their new
// places and opacities for about this long, so placement keeps rerunning
// (throttled) until they settle.
const SETTLE_SECONDS = 1.5;
// Smallest change worth a style write, in px and in opacity.
const MOVE_EPSILON = 0.05;
const OPACITY_EPSILON = 0.01;

/** One label element, reused across placements. */
interface Label {
  element: HTMLDivElement;
  text: string;
  kind: LabelKind | null;
  width: number;
  height: number;
  shown: boolean;
  /** The last values written to the element's style. */
  x: number;
  y: number;
  opacity: number;
}

interface EntityLabel extends Label {
  /** Where the label sits around its node's icon. */
  side: LabelSide;
  /** For a focus connection, the side of its icon away from the focus. */
  outward: "left" | "right" | null;
}

interface EdgeLabel extends Label {
  otherId: string;
  /** Where along the line from the focus the label sits. */
  t: number;
}

/** What the last placement was made for; a change reruns it at once. */
interface PlacementInputs {
  model: GalaxyModel | null;
  visibleIds: Set<string> | null;
  matchIds: Set<string> | null;
  focusId: string | null;
  hoveredId: string | null;
  yearStep: number;
  width: number;
  height: number;
  scene: SceneTheme | null;
  viewEndVersion: number;
  /** The runtime's basisVersion: the focus shells or disc moved. */
  basisVersion: number;
}

type FontStatus = "unloaded" | "loading" | "loaded";

interface PlacementState {
  inputs: PlacementInputs;
  /** The theme the label fonts were loaded for, and how far that got. */
  fontsFor: SceneTheme | null;
  fonts: FontStatus;
  /** A font load failed, so faces that arrive later trigger a new measurement. */
  fontsFailed: boolean;
  /** Set when sizes must be measured again (a late font arrived). */
  dirty: boolean;
  viewVersion: number;
  fadeVersion: number;
  lastAt: number;
  settleUntil: number;
}

/** The ranked label order, kept while its inputs are unchanged. */
interface RankCache {
  model: GalaxyModel | null;
  focusId: string | null;
  hoveredId: string | null;
  /** The label-visible entities it was ranked for, in runtime order. */
  ids: string[];
  ranked: string[];
}

/**
 * Entity and relationship labels in a DOM overlay over the canvas. Labels
 * never cover a node's icon or the focus ring: each goes below its node,
 * else above it, else (for the focus's connections) beside it away from the
 * focus, or is hidden. Placement (ranking, measuring,
 * and dropping overlapping labels) reruns when the focus, hover, slider step,
 * visible set, or canvas size changes, at most every 150 ms while the view
 * moves, and once when the user lets go. Each frame only moves the placed
 * labels to their nodes' projected positions. Relationship labels show only
 * for the focused entity, read from its side.
 */
export function LabelLayer(props: LabelLayerProps): null {
  const { runtime, container } = props;
  const latest = useRef(props);
  useLayoutEffect(() => {
    latest.current = props;
  });

  const labels = useRef(new Map<string, EntityLabel>());
  const edgeLabels = useRef<EdgeLabel[]>([]);
  const sizes = useRef(new Map<string, { width: number; height: number }>());
  const rankCache = useRef<RankCache>({
    model: null,
    focusId: null,
    hoveredId: null,
    ids: [],
    ranked: [],
  });
  const placement = useRef<PlacementState>({
    inputs: {
      model: null,
      visibleIds: null,
      matchIds: null,
      focusId: null,
      hoveredId: null,
      yearStep: Number.NaN,
      width: 0,
      height: 0,
      scene: null,
      viewEndVersion: 0,
      basisVersion: 0,
    },
    fontsFor: null,
    fonts: "unloaded",
    fontsFailed: false,
    dirty: false,
    viewVersion: 0,
    fadeVersion: 0,
    lastAt: Number.NEGATIVE_INFINITY,
    settleUntil: 0,
  });
  const scratch = useMemo<Scratch>(
    () => ({
      point: new Vector3(),
      rim: new Vector3(),
      right: new Vector3(),
      curve: new Float32Array(3),
      icon: { x: 0, y: 0, radius: 0, depth: 0 },
      corner: { x: 0, y: 0 },
    }),
    [],
  );

  // After a failed font load, a face that arrives later changes label sizes,
  // so they are measured again.
  useEffect(() => {
    const status = placement.current;
    const measureAgain = () => {
      if (!status.fontsFailed) return;
      sizes.current.clear();
      status.dirty = true;
    };
    document.fonts.addEventListener("loadingdone", measureAgain);
    return () =>
      document.fonts.removeEventListener("loadingdone", measureAgain);
  }, []);

  // Removes every label element when the layer unmounts.
  useEffect(() => {
    const entityMap = labels.current;
    const edges = edgeLabels.current;
    return () => {
      for (const label of entityMap.values()) label.element.remove();
      for (const label of edges) label.element.remove();
      entityMap.clear();
      edges.length = 0;
    };
  }, []);

  const yearStepSize = useMemo(
    () => (props.model.range ? sliderSteps(props.model.range).small : 1),
    [props.model],
  );

  useFrame((state) => {
    const root = container.current;
    const current = latest.current;
    const status = placement.current;
    if (!root) return;
    if (status.fontsFor !== current.scene) {
      hideAll(labels.current, edgeLabels.current);
      loadLabelFonts(root, current.scene, status, sizes.current);
    }
    if (status.fonts !== "loaded") return;

    const { camera, size } = state;
    const now = state.clock.elapsedTime;
    camera.updateMatrixWorld();

    const inputs = status.inputs;
    const hoveredId = current.locateId ?? current.hoverId;
    const yearStep = yearStepFor(current.year, yearStepSize);
    const moved =
      inputs.focusId !== current.focusId ||
      inputs.hoveredId !== hoveredId ||
      inputs.yearStep !== yearStep ||
      inputs.visibleIds !== current.visibleIds ||
      inputs.matchIds !== current.matchIds ||
      inputs.model !== current.model ||
      inputs.basisVersion !== runtime.basisVersion;
    const changed =
      moved ||
      status.dirty ||
      inputs.width !== size.width ||
      inputs.height !== size.height ||
      inputs.scene !== current.scene ||
      inputs.viewEndVersion !== runtime.viewEndVersion;
    const viewMoved =
      status.viewVersion !== runtime.viewVersion ||
      status.fadeVersion !== runtime.fadeVersion;
    const due = now - status.lastAt >= PLACEMENT_INTERVAL;

    if (moved) status.settleUntil = now + SETTLE_SECONDS;
    if (changed) {
      status.dirty = false;
      inputs.model = current.model;
      inputs.visibleIds = current.visibleIds;
      inputs.matchIds = current.matchIds;
      inputs.focusId = current.focusId;
      inputs.hoveredId = hoveredId;
      inputs.yearStep = yearStep;
      inputs.width = size.width;
      inputs.height = size.height;
      inputs.scene = current.scene;
      inputs.viewEndVersion = runtime.viewEndVersion;
      inputs.basisVersion = runtime.basisVersion;
    }
    if (changed || (due && (viewMoved || now < status.settleUntil))) {
      status.viewVersion = runtime.viewVersion;
      status.fadeVersion = runtime.fadeVersion;
      status.lastAt = now;
      place(
        root,
        current,
        hoveredId,
        camera,
        size,
        labels.current,
        edgeLabels.current,
        sizes.current,
        rankCache.current,
        scratch,
      );
    }
    follow(
      current,
      hoveredId,
      camera,
      size,
      labels.current,
      edgeLabels.current,
      scratch,
    );
  });

  return null;
}

interface Scratch {
  point: Vector3;
  rim: Vector3;
  right: Vector3;
  curve: Float32Array;
  /** A node's projected centre and drawn radius, in px, and its centre's normalised device depth. */
  icon: { x: number; y: number; radius: number; depth: number };
  corner: { x: number; y: number };
}

interface ScreenSize {
  width: number;
  height: number;
}

/**
 * Loads every face the labels use for this theme, read from probe labels of
 * each kind so theme touches (Console's mono, Fantasy's italic) are covered,
 * then clears the size cache. Fonts load lazily (preload: false), so labels
 * are measured only once this finishes. A failed load still shows labels in
 * the fallback face; the loadingdone listener measures them again if the
 * face arrives later.
 */
function loadLabelFonts(
  root: HTMLDivElement,
  scene: SceneTheme,
  status: PlacementState,
  sizes: Map<string, { width: number; height: number }>,
): void {
  status.fontsFor = scene;
  status.fonts = "loading";
  status.fontsFailed = false;
  const probes = LABEL_KINDS.map((kind) => {
    const probe = createLabel(root);
    applyKind(probe, kind, scene);
    probe.element.textContent = "Ag";
    probe.element.style.display = "";
    probe.element.style.visibility = "hidden";
    return probe.element;
  });
  const fonts = new Set(
    probes.map((probe) => {
      const style = getComputedStyle(probe);
      return `${style.fontStyle} ${style.fontWeight} ${style.fontSize} ${style.fontFamily}`;
    }),
  );
  for (const probe of probes) probe.remove();
  Promise.all([...fonts].map((font) => document.fonts.load(font)))
    .catch((error: unknown) => {
      console.warn("Galaxy label fonts did not load:", error);
      if (status.fontsFor === scene) status.fontsFailed = true;
    })
    .then(() => {
      if (status.fontsFor !== scene) return;
      sizes.clear();
      status.fonts = "loaded";
      status.dirty = true;
    });
}

/**
 * Whether a node gets a label and counts as an obstacle for other labels:
 * it is drawn, not too faint, and not faded for covering the focus.
 */
function labelVisible(node: NodeRuntime | undefined): node is NodeRuntime {
  return (
    node !== undefined &&
    node.sprite.visible &&
    node.opacity >= LABEL_OPACITY &&
    !node.faded
  );
}

/**
 * Projects a node's icon (its ring, when it has one) to the screen, writing
 * its centre and radius in px and its depth to scratch.icon. `reach` is the icon's radius
 * as a share of the sprite's width. Returns false when the node is behind
 * the camera or past the far plane.
 */
function projectIcon(
  node: NodeRuntime,
  reach: number,
  camera: Camera,
  size: ScreenSize,
  scratch: Scratch,
): boolean {
  const centre = scratch.point.copy(node.sprite.position).project(camera);
  if (centre.z < -1 || centre.z > 1) return false;
  scratch.right.setFromMatrixColumn(camera.matrixWorld, 0);
  const rim = scratch.rim
    .copy(scratch.right)
    .multiplyScalar(node.sprite.scale.x * reach)
    .add(node.sprite.position)
    .project(camera);
  const x = ((centre.x + 1) / 2) * size.width;
  const y = ((1 - centre.y) / 2) * size.height;
  scratch.icon.x = x;
  scratch.icon.y = y;
  scratch.icon.depth = centre.z;
  scratch.icon.radius = Math.hypot(
    ((rim.x + 1) / 2) * size.width - x,
    ((1 - rim.y) / 2) * size.height - y,
  );
  return true;
}

/** Projects the point at `t` along the curve from node a to node b into scratch.point. */
function projectCurve(
  a: NodeRuntime,
  b: NodeRuntime,
  t: number,
  camera: Camera,
  size: ScreenSize,
  scratch: Scratch,
): boolean {
  const pa = a.sprite.position;
  const pb = b.sprite.position;
  curvePoint(pa.x, pa.y, pa.z, pb.x, pb.y, pb.z, t, scratch.curve, 0);
  const out = scratch.point;
  out.set(scratch.curve[0]!, scratch.curve[1]!, scratch.curve[2]!);
  out.project(camera);
  if (out.z < -1 || out.z > 1) return false;
  out.set(((out.x + 1) / 2) * size.width, ((1 - out.y) / 2) * size.height, 0);
  return true;
}

function createLabel(root: HTMLDivElement): Label {
  const element = document.createElement("div");
  element.dataset.slot = "galaxy-label";
  element.style.display = "none";
  root.appendChild(element);
  return {
    element,
    text: "",
    kind: null,
    width: 0,
    height: 0,
    shown: false,
    x: Number.NaN,
    y: Number.NaN,
    opacity: Number.NaN,
  };
}

function applyKind(label: Label, kind: LabelKind, scene: SceneTheme): void {
  label.element.className = KIND_CLASS[kind];
  label.element.dataset.kind = kind;
  label.element.style.fontWeight =
    kind === "focus" ? String(scene.labelWeight) : "";
  label.kind = kind;
}

/** Writes a label's text and kind; returns true when its size is not cached yet. */
function prepare(
  label: Label,
  text: string,
  kind: LabelKind,
  scene: SceneTheme,
  sizes: Map<string, { width: number; height: number }>,
): boolean {
  if (label.text !== text) {
    label.element.textContent = text;
    label.text = text;
  }
  if (label.kind !== kind) applyKind(label, kind, scene);
  const cached = sizes.get(sizeKey(kind, text));
  if (cached) {
    label.width = cached.width;
    label.height = cached.height;
    return false;
  }
  // Laid out but invisible, so it can be measured.
  label.element.style.display = "";
  label.element.style.visibility = "hidden";
  return true;
}

function sizeKey(kind: LabelKind, text: string): string {
  return `${kind}\n${text}`;
}

function measure(
  label: Label,
  sizes: Map<string, { width: number; height: number }>,
): void {
  label.width = label.element.offsetWidth;
  label.height = label.element.offsetHeight;
  sizes.set(sizeKey(label.kind!, label.text), {
    width: label.width,
    height: label.height,
  });
}

function show(label: Label): void {
  label.shown = true;
  // A shown label can have been made measurable (hidden) by a kind change.
  const style = label.element.style;
  if (style.display !== "") style.display = "";
  if (style.visibility !== "") style.visibility = "";
}

function hide(label: Label): void {
  if (!label.shown && label.element.style.display === "none") return;
  label.shown = false;
  label.element.style.display = "none";
  label.x = Number.NaN;
  label.y = Number.NaN;
  label.opacity = Number.NaN;
}

function hideAll(labels: Map<string, EntityLabel>, edges: EdgeLabel[]): void {
  for (const label of labels.values()) if (label.shown) hide(label);
  for (const label of edges) if (label.shown) hide(label);
}

function sameIds(a: string[], b: string[]): boolean {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return false;
  return true;
}

/**
 * The label-visible entities in rank order, reused until the model, focus,
 * hover, or set of label-visible entities changes.
 */
function rankedIds(
  cache: RankCache,
  model: GalaxyModel,
  focusId: string | null,
  hoveredId: string | null,
  ids: string[],
  connectionIds: Set<string>,
): string[] {
  if (
    cache.model === model &&
    cache.focusId === focusId &&
    cache.hoveredId === hoveredId &&
    sameIds(cache.ids, ids)
  ) {
    return cache.ranked;
  }
  cache.model = model;
  cache.focusId = focusId;
  cache.hoveredId = hoveredId;
  cache.ids = ids;
  cache.ranked = orderLabelCandidates(ids, {
    focusId,
    connectionIds,
    hoverId: hoveredId,
    degree: model.degree,
    nameOf: (id) => model.byId.get(id)?.name ?? id,
  });
  return cache.ranked;
}

/**
 * Chooses the labels to show and where. DOM writes (text, class, and making
 * unmeasured labels measurable) come first, then every measurement is read
 * in one layout, then the shown labels are written.
 */
function place(
  root: HTMLDivElement,
  props: LabelLayerProps,
  hoveredId: string | null,
  camera: Camera,
  size: ScreenSize,
  labels: Map<string, EntityLabel>,
  edges: EdgeLabel[],
  sizes: Map<string, { width: number; height: number }>,
  rankCache: RankCache,
  scratch: Scratch,
): void {
  const { model, focusId, year, scene, runtime } = props;
  const nodes = runtime.nodes;
  const neighbors =
    focusId === null ? null : focusNeighbors(model, focusId, year);
  const connectionIds = new Set(neighbors?.keys());

  // The focus's place on screen, to tell which way its connections face.
  const focusNode = focusId === null ? undefined : nodes.get(focusId);
  const focusX =
    labelVisible(focusNode) && projectIcon(focusNode, 0, camera, size, scratch)
      ? scratch.icon.x
      : null;

  // Entity labels and the icons they must not cover.
  const visible: string[] = [];
  const anchors: EntityLabelCandidate[] = [];
  const icons: LabelBox[] = [];
  const toMeasure: Label[] = [];
  for (const [id, node] of nodes) {
    if (!labelVisible(node)) continue;
    visible.push(id);
    const reach = iconReach(id, focusId, hoveredId);
    if (!projectIcon(node, reach, camera, size, scratch)) continue;
    const { x, y, radius, depth } = scratch.icon;
    icons.push({
      id,
      x: x - radius,
      y: y - radius,
      width: radius * 2,
      height: radius * 2,
    });
    let label = labels.get(id);
    if (!label) {
      label = { ...createLabel(root), side: "below", outward: null };
      labels.set(id, label);
    }
    const kind: LabelKind =
      id === focusId
        ? "focus"
        : connectionIds.has(id)
          ? "connection"
          : id === hoveredId
            ? "hover"
            : "entity";
    const name = model.byId.get(id)?.name ?? "";
    if (prepare(label, name, kind, scene, sizes)) toMeasure.push(label);
    label.outward =
      focusX !== null && connectionIds.has(id)
        ? x >= focusX
          ? "right"
          : "left"
        : null;
    anchors.push({
      id,
      x,
      y,
      radius,
      depth,
      width: 0,
      height: 0,
      outward: label.outward,
    });
  }
  // Labels of entities that left the scene.
  for (const [id, label] of labels) {
    if (!nodes.has(id)) {
      label.element.remove();
      labels.delete(id);
    }
  }

  // Relationship labels for the focus's connections, read from its side.
  const edgeCandidates: { otherId: string; label: EdgeLabel }[] = [];
  if (focusId !== null && neighbors && labelVisible(focusNode)) {
    for (const otherId of neighbors.keys()) {
      if (!labelVisible(nodes.get(otherId))) continue;
      const text = pairLabelText(model, focusId, otherId, year);
      if (text === null) continue;
      const label = (edges[edgeCandidates.length] ??= {
        ...createLabel(root),
        otherId,
        t: 0.5,
      });
      label.otherId = otherId;
      if (prepare(label, text, "relationship", scene, sizes)) {
        toMeasure.push(label);
      }
      edgeCandidates.push({ otherId, label });
    }
  }

  // One layout for every new measurement.
  for (const label of toMeasure) measure(label, sizes);

  for (const anchor of anchors) {
    const label = labels.get(anchor.id)!;
    anchor.width = label.width;
    anchor.height = label.height;
  }
  const plan = planLabels({
    entities: anchors,
    focusId,
    ranked: rankedIds(
      rankCache,
      model,
      focusId,
      hoveredId,
      visible,
      connectionIds,
    ),
    icons,
    edges: edgeCandidates.map(({ otherId, label }): EdgeLabelCandidate => ({
      otherId,
      width: label.width,
      height: label.height,
      pointAt: (t) => {
        const other = nodes.get(otherId)!;
        if (!projectCurve(focusNode!, other, t, camera, size, scratch)) {
          // Behind the camera: off screen, so the stop is skipped.
          return { x: Number.NEGATIVE_INFINITY, y: 0 };
        }
        return { x: scratch.point.x, y: scratch.point.y };
      },
    })),
    viewport: size,
  });

  const sides = new Map(plan.entities.map((placed) => [placed.id, placed]));
  for (const [id, label] of labels) {
    const placed = sides.get(id);
    if (placed) {
      label.side = placed.side;
      show(label);
    } else {
      hide(label);
    }
  }
  const placedEdges = new Map(plan.edges.map((edge) => [edge.otherId, edge]));
  for (let i = 0; i < edges.length; i++) {
    const label = edges[i]!;
    const spot =
      i < edgeCandidates.length ? placedEdges.get(label.otherId) : null;
    if (spot) {
      label.t = spot.t;
      show(label);
    } else {
      hide(label);
    }
  }
}

/** Moves each shown label to its node's (or its line's) current position on screen. */
function follow(
  props: LabelLayerProps,
  hoveredId: string | null,
  camera: Camera,
  size: ScreenSize,
  labels: Map<string, EntityLabel>,
  edges: EdgeLabel[],
  scratch: Scratch,
): void {
  const { focusId } = props;
  const nodes = props.runtime.nodes;
  for (const [id, label] of labels) {
    if (!label.shown) continue;
    const node = nodes.get(id);
    if (
      !labelVisible(node) ||
      !projectIcon(
        node,
        iconReach(id, focusId, hoveredId),
        camera,
        size,
        scratch,
      )
    ) {
      hide(label);
      continue;
    }
    const corner = labelCorner(
      label.side,
      scratch.icon,
      label.width,
      label.height,
      label.outward,
      scratch.corner,
    );
    write(label, corner.x, corner.y, Math.min(1, node.opacity * 1.1));
  }
  const focusNode = focusId === null ? undefined : nodes.get(focusId);
  for (const label of edges) {
    if (!label.shown) continue;
    const other = nodes.get(label.otherId);
    if (
      !labelVisible(focusNode) ||
      !labelVisible(other) ||
      !projectCurve(focusNode, other, label.t, camera, size, scratch)
    ) {
      hide(label);
      continue;
    }
    write(
      label,
      scratch.point.x - label.width / 2,
      scratch.point.y - label.height / 2,
      Math.min(1, other.opacity),
    );
  }
}

function write(label: Label, x: number, y: number, opacity: number): void {
  if (
    !(Math.abs(x - label.x) < MOVE_EPSILON) ||
    !(Math.abs(y - label.y) < MOVE_EPSILON)
  ) {
    label.element.style.transform = `translate3d(${x}px, ${y}px, 0)`;
    label.x = x;
    label.y = y;
  }
  if (!(Math.abs(opacity - label.opacity) < OPACITY_EPSILON)) {
    label.element.style.opacity = String(opacity);
    label.opacity = opacity;
  }
}
