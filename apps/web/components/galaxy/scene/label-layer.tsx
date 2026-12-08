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
import { pairLabelText } from "@/lib/galaxy/labels";
import { focusNeighbors } from "@/lib/galaxy/layout";
import type { GalaxyModel } from "@/lib/galaxy/model";
import { sliderSteps } from "@/lib/galaxy/time";
import { readThemeFont, type SceneTheme } from "@/lib/themes/scene";
import { curvePoint } from "./frame-rules";
import {
  planLabels,
  yearStepFor,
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

// The halo is the theme's labelHalo, set on the overlay as --galaxy-label-halo.
// Flat draws labels as pills instead (themes.css, "Theme touches").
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
// Gap between a node's lower edge and its label, in px.
const LABEL_GAP = 4;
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
}

interface PlacementState {
  inputs: PlacementInputs;
  /** The theme whose fonts have loaded; labels wait until it is the current one. */
  fontsFor: SceneTheme | null;
  viewVersion: number;
  lastAt: number;
  settleUntil: number;
}

/**
 * Entity and relationship labels in a DOM overlay over the canvas. Placement
 * (ranking, measuring, and dropping overlapping labels) reruns when the
 * focus, hover, slider step, visible set, or canvas size changes, at most
 * every 150 ms while the view moves, and once when the user lets go. Each
 * frame only moves the placed labels to their nodes' projected positions.
 * Relationship labels show only for the focused entity, read from its side.
 */
export function LabelLayer(props: LabelLayerProps): null {
  const { scene, runtime, container } = props;
  const latest = useRef(props);
  useLayoutEffect(() => {
    latest.current = props;
  });

  const labels = useRef(new Map<string, Label>());
  const edgeLabels = useRef<EdgeLabel[]>([]);
  const sizes = useRef(new Map<string, { width: number; height: number }>());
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
    },
    fontsFor: null,
    viewVersion: 0,
    lastAt: Number.NEGATIVE_INFINITY,
    settleUntil: 0,
  });
  const scratch = useMemo(
    () => ({ point: new Vector3(), curve: new Float32Array(3) }),
    [],
  );

  // Fonts load lazily (preload: false), so labels are measured only once
  // the theme's faces are in. A failed load still shows labels, measured in
  // the fallback face.
  useEffect(() => {
    let cancelled = false;
    const body = readThemeFont("body");
    const display = readThemeFont("display");
    Promise.all([
      document.fonts.load(`500 12px ${body}`),
      document.fonts.load(`600 12px ${body}`),
      document.fonts.load(`${scene.labelWeight} 15px ${display}`),
    ])
      .catch((error: unknown) => {
        console.warn("Galaxy label fonts did not load:", error);
      })
      .then(() => {
        if (cancelled) return;
        sizes.current.clear();
        placement.current.fontsFor = scene;
      });
    return () => {
      cancelled = true;
    };
  }, [scene]);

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
    if (!root || status.fontsFor !== current.scene) {
      hideAll(labels.current, edgeLabels.current);
      return;
    }
    const { camera, size } = state;
    const now = state.clock.elapsedTime;
    camera.updateMatrixWorld();

    const inputs = status.inputs;
    const hoveredId = current.locateId ?? current.hoverId;
    const yearStep = yearStepFor(current.year, yearStepSize);
    const changed =
      inputs.model !== current.model ||
      inputs.visibleIds !== current.visibleIds ||
      inputs.matchIds !== current.matchIds ||
      inputs.focusId !== current.focusId ||
      inputs.hoveredId !== hoveredId ||
      inputs.yearStep !== yearStep ||
      inputs.width !== size.width ||
      inputs.height !== size.height ||
      inputs.scene !== current.scene ||
      inputs.viewEndVersion !== runtime.viewEndVersion;
    const viewMoved = status.viewVersion !== runtime.viewVersion;
    const due = now - status.lastAt >= PLACEMENT_INTERVAL;

    if (changed) {
      if (
        inputs.focusId !== current.focusId ||
        inputs.hoveredId !== hoveredId ||
        inputs.yearStep !== yearStep ||
        inputs.visibleIds !== current.visibleIds ||
        inputs.matchIds !== current.matchIds ||
        inputs.model !== current.model
      ) {
        status.settleUntil = now + SETTLE_SECONDS;
      }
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
    }
    if (changed || (due && (viewMoved || now < status.settleUntil))) {
      status.viewVersion = runtime.viewVersion;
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
        scratch,
      );
    }
    follow(current, camera, size, labels.current, edgeLabels.current, scratch);
  });

  return null;
}

interface Scratch {
  point: Vector3;
  curve: Float32Array;
}

interface ScreenSize {
  width: number;
  height: number;
}

function labelVisible(node: NodeRuntime | undefined): node is NodeRuntime {
  return (
    node !== undefined && node.sprite.visible && node.opacity >= LABEL_OPACITY
  );
}

/**
 * Projects the point just below a node, where its label's top edge goes.
 * Returns false when the point is behind the camera or past the far plane.
 */
function projectAnchor(
  node: NodeRuntime,
  camera: Camera,
  size: ScreenSize,
  out: Vector3,
): boolean {
  out.copy(node.sprite.position);
  out.y -= node.sprite.scale.x * 0.52;
  out.project(camera);
  if (out.z < -1 || out.z > 1) return false;
  out.set(
    ((out.x + 1) / 2) * size.width,
    ((1 - out.y) / 2) * size.height + LABEL_GAP,
    out.z,
  );
  return true;
}

/** Projects the point at `t` along the curve from node a to node b. */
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
  if (label.kind !== kind) {
    label.element.className = KIND_CLASS[kind];
    label.element.dataset.kind = kind;
    label.element.style.fontWeight =
      kind === "focus" ? String(scene.labelWeight) : "";
    label.kind = kind;
  }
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

function hideAll(labels: Map<string, Label>, edges: EdgeLabel[]): void {
  for (const label of labels.values()) if (label.shown) hide(label);
  for (const label of edges) if (label.shown) hide(label);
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
  labels: Map<string, Label>,
  edges: EdgeLabel[],
  sizes: Map<string, { width: number; height: number }>,
  scratch: Scratch,
): void {
  const { model, focusId, year, scene, runtime } = props;
  const nodes = runtime.nodes;
  const neighbors =
    focusId === null ? null : focusNeighbors(model, focusId, year);
  const connectionIds = new Set(neighbors?.keys());

  // Entity labels.
  const anchors: EntityLabelCandidate[] = [];
  const toMeasure: Label[] = [];
  for (const [id, node] of nodes) {
    if (!labelVisible(node)) continue;
    if (!projectAnchor(node, camera, size, scratch.point)) continue;
    let label = labels.get(id);
    if (!label) {
      label = createLabel(root);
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
    anchors.push({
      id,
      x: scratch.point.x,
      y: scratch.point.y,
      width: 0,
      height: 0,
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
  const focusNode = focusId === null ? undefined : nodes.get(focusId);
  const edgeTexts: { otherId: string; label: EdgeLabel }[] = [];
  if (focusId !== null && neighbors && labelVisible(focusNode)) {
    for (const otherId of neighbors.keys()) {
      if (!labelVisible(nodes.get(otherId))) continue;
      const text = pairLabelText(model, focusId, otherId, year);
      if (text === null) continue;
      const label = (edges[edgeTexts.length] ??= {
        ...createLabel(root),
        otherId,
        t: 0.5,
      });
      label.otherId = otherId;
      if (prepare(label, text, "relationship", scene, sizes)) {
        toMeasure.push(label);
      }
      edgeTexts.push({ otherId, label });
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
    edges: edgeTexts.map(({ otherId, label }): EdgeLabelCandidate => ({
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
    focusId,
    hoverId: hoveredId,
    connectionIds,
    degree: model.degree,
    nameOf: (id) => model.byId.get(id)?.name ?? id,
    viewport: size,
  });

  const shownIds = new Set(plan.entities.map((box) => box.id));
  for (const [id, label] of labels) {
    if (shownIds.has(id)) show(label);
    else hide(label);
  }
  const placedEdges = new Map(plan.edges.map((edge) => [edge.otherId, edge]));
  for (let i = 0; i < edges.length; i++) {
    const label = edges[i]!;
    const spot = i < edgeTexts.length ? placedEdges.get(label.otherId) : null;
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
  camera: Camera,
  size: ScreenSize,
  labels: Map<string, Label>,
  edges: EdgeLabel[],
  scratch: Scratch,
): void {
  const nodes = props.runtime.nodes;
  for (const [id, label] of labels) {
    if (!label.shown) continue;
    const node = nodes.get(id);
    if (
      !labelVisible(node) ||
      !projectAnchor(node, camera, size, scratch.point)
    ) {
      hide(label);
      continue;
    }
    write(
      label,
      scratch.point.x - label.width / 2,
      scratch.point.y,
      Math.min(1, node.opacity * 1.1),
    );
  }
  const focusNode =
    props.focusId === null ? undefined : nodes.get(props.focusId);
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
