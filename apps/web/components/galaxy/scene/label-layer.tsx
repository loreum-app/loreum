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
  lineRelationships,
  orderLabelCandidates,
  pairLabelText,
  type LabelBox,
} from "@/lib/galaxy/labels";
import { focusNeighbors, type FocusArrangement } from "@/lib/galaxy/layout";
import { pairKey, type GalaxyModel } from "@/lib/galaxy/model";
import { yearStepFor } from "@/lib/galaxy/time";
import { galaxySteps } from "@/lib/galaxy/state";
import type { SceneTheme } from "@/lib/themes/scene";
import { curvePoint } from "./frame-rules";
import {
  iconReach,
  labelCorner,
  landmarkCount,
  nodesMoving,
  planLabels,
  type NodePlacementKey,
  type LabelSide,
  type EdgeLabelCandidate,
  type EntityLabelCandidate,
} from "./label-plan";
import {
  createIconScratch,
  projectIcon,
  type IconScratch,
} from "./project-icon";
import type { NodeRuntime, SceneRuntime } from "./scene-runtime";

export interface LabelLayerProps {
  /** The overlay element over the canvas that the labels are drawn in. */
  container: RefObject<HTMLDivElement | null>;
  model: GalaxyModel;
  visibleIds: Set<string> | null;
  focusId: string | null;
  hoverId: string | null;
  /** The pair key of the relationship line under the pointer. */
  hoverLine: string | null;
  locateId: string | null;
  year: number;
  matchIds: Set<string> | null;
  arrangement: FocusArrangement;
  scene: SceneTheme;
  runtime: SceneRuntime;
}

type LabelKind =
  "entity" | "landmark" | "connection" | "hover" | "focus" | "relationship";
const LABEL_KINDS: readonly LabelKind[] = [
  "entity",
  "landmark",
  "connection",
  "hover",
  "focus",
  "relationship",
];

// The halo is the theme's labelHalo, set on the overlay as --galaxy-label-halo.
// Flat, Fantasy, and Console restyle labels by data-kind in themes.css
// ("Theme touches").
// The overlay is one compositor layer (galaxy-scene.tsx) and its labels must
// not be layers of their own: with a layer each, the browser spent several
// milliseconds of every frame sorting them whenever a panel changed too, as
// the details do while the timeline plays.
const BASE =
  "absolute left-0 top-0 whitespace-nowrap [text-shadow:0_0_4px_var(--galaxy-label-halo),0_0_2px_var(--galaxy-label-halo),0_0_1px_var(--galaxy-label-halo)]";
const KIND_CLASS: Record<LabelKind, string> = {
  entity: `${BASE} font-sans text-[11px] leading-[1.2] font-medium text-muted-foreground`,
  landmark: `${BASE} font-sans text-[12.5px] leading-[1.2] font-semibold text-foreground`,
  connection: `${BASE} font-sans text-[12.5px] leading-[1.2] font-medium text-foreground`,
  hover: `${BASE} font-sans text-[12.5px] leading-[1.2] font-semibold text-foreground`,
  focus: `${BASE} font-display text-[15px] leading-[1.2] text-foreground`,
  relationship: `${BASE} font-sans text-[11.5px] leading-none font-medium text-signal-text`,
};

/** The pointed line's label's id among the boxes other labels keep clear of. */
const LINE_LABEL_ID = "line-label";
// Entities fainter than this get no label: those that aren't connected to the
// focus or the hovered entity, and those the filters leave out. Their names
// were too faint to read and crowded the ones that matter. A connection that
// isn't active at the slider year is drawn at 0.45, so it keeps its name.
const LABEL_OPACITY = 0.38;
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
  /**
   * The side of its icon the label can go beside: for a connection, away from
   * the entity it connects to; for a landmark, away from the middle.
   */
  outward: "left" | "right" | null;
}

interface EdgeLabel extends Label {
  /** The focus, or with nothing focused the hovered entity. */
  centreId: string;
  otherId: string;
  /** Where along the line from the centre the label is placed. */
  t: number;
}

/** The label of the line under the pointer, at the line's midpoint. */
interface LineLabel extends Label {
  /** The line's two ends; null while no line is labelled. */
  a: string | null;
  b: string | null;
}

/** What the last placement was made for; a change reruns it at once. */
interface PlacementInputs extends NodePlacementKey {
  hoverLine: string | null;
  width: number;
  height: number;
  scene: SceneTheme | null;
  viewEndVersion: number;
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
 * labels to their nodes' projected positions. Relationship labels show for
 * the focused entity (or, with nothing focused, the hovered one), read from
 * its side, and for the line under the pointer, whose label is placed at its
 * midpoint and takes priority over the other labels.
 */
export function LabelLayer(props: LabelLayerProps): null {
  const { runtime, container } = props;
  const latest = useRef(props);
  useLayoutEffect(() => {
    latest.current = props;
  });

  const labels = useRef(new Map<string, EntityLabel>());
  const edgeLabels = useRef<EdgeLabel[]>([]);
  const lineLabel = useRef<LineLabel | null>(null);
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
      arrangement: "sphere",
      hoverLine: null,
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
      ...createIconScratch(),
      point: new Vector3(),
      curve: new Float32Array(3),
      corner: { x: 0, y: 0 },
    }),
    [],
  );
  // What the nodes' places depend on this frame, refilled every frame.
  const nodeKey = useRef<NodePlacementKey>({
    model: null,
    visibleIds: null,
    matchIds: null,
    focusId: null,
    hoveredId: null,
    yearStep: Number.NaN,
    arrangement: "sphere",
    basisVersion: 0,
  });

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
    const line = lineLabel;
    return () => {
      for (const label of entityMap.values()) label.element.remove();
      for (const label of edges) label.element.remove();
      line.current?.element.remove();
      entityMap.clear();
      edges.length = 0;
      line.current = null;
    };
  }, []);

  const yearStepSize = useMemo(
    () => galaxySteps(props.model).small,
    [props.model],
  );

  useFrame((state) => {
    const root = container.current;
    const current = latest.current;
    const status = placement.current;
    if (!root) return;
    if (status.fontsFor !== current.scene) {
      hideAll(labels.current, edgeLabels.current);
      if (lineLabel.current?.shown) hide(lineLabel.current);
      loadLabelFonts(root, current.scene, status, sizes.current);
    }
    if (status.fonts !== "loaded") return;

    const { camera, size } = state;
    const now = state.clock.elapsedTime;
    camera.updateMatrixWorld();

    const inputs = status.inputs;
    const hoveredId = current.locateId ?? current.hoverId;
    const key = nodeKey.current;
    key.model = current.model;
    key.visibleIds = current.visibleIds;
    key.matchIds = current.matchIds;
    key.focusId = current.focusId;
    key.hoveredId = hoveredId;
    key.yearStep = yearStepFor(current.year, yearStepSize);
    key.arrangement = current.arrangement;
    key.basisVersion = runtime.basisVersion;
    const moved = nodesMoving(inputs, key);
    const changed =
      moved ||
      status.dirty ||
      inputs.hoverLine !== current.hoverLine ||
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
      Object.assign(inputs, key);
      inputs.hoverLine = current.hoverLine;
      inputs.width = size.width;
      inputs.height = size.height;
      inputs.scene = current.scene;
      inputs.viewEndVersion = runtime.viewEndVersion;
    }
    if (changed || (due && (viewMoved || now < status.settleUntil))) {
      status.viewVersion = runtime.viewVersion;
      status.fadeVersion = runtime.fadeVersion;
      status.lastAt = now;
      lineLabel.current ??= { ...createLabel(root), a: null, b: null };
      place(
        root,
        current,
        hoveredId,
        camera,
        size,
        labels.current,
        edgeLabels.current,
        lineLabel.current,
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
      lineLabel.current,
      scratch,
    );
  });

  return null;
}

interface Scratch extends IconScratch {
  /** A projected curve point, in px. */
  point: Vector3;
  curve: Float32Array;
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
 * its centre and radius in px to scratch.icon. `reach` is the icon's radius
 * as a share of the sprite's width. Returns false when the node is behind
 * the camera or past the far plane.
 */
function projectNodeIcon(
  node: NodeRuntime,
  reach: number,
  camera: Camera,
  size: ScreenSize,
  scratch: Scratch,
): boolean {
  return projectIcon(
    node.sprite.position,
    node.sprite.scale.x * reach,
    camera,
    size,
    scratch,
  );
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
  lineLabel: LineLabel,
  sizes: Map<string, { width: number; height: number }>,
  rankCache: RankCache,
  scratch: Scratch,
): void {
  const { model, focusId, year, scene, runtime, hoverLine } = props;
  const nodes = runtime.nodes;
  // The entity whose connections are named: the focus, or with nothing
  // focused the one the reader points at, whose active connections stand out.
  const centreId = focusId ?? hoveredId;
  const neighbors =
    centreId === null ? null : focusNeighbors(model, centreId, year);
  // Ranked whatever the year, so a playing timeline doesn't rank again.
  const connected = new Set(neighbors?.keys());
  if (neighbors && focusId === null) {
    for (const [id, state] of neighbors) {
      if (state === "inactive") neighbors.delete(id);
    }
  }
  const connectionIds = new Set(neighbors?.keys());

  // The centre's place on screen, to tell which way its connections face.
  const centreNode = centreId === null ? undefined : nodes.get(centreId);
  const centreX =
    labelVisible(centreNode) &&
    projectNodeIcon(centreNode, 0, camera, size, scratch)
      ? scratch.icon.x
      : null;

  const visible: string[] = [];
  for (const [id, node] of nodes) if (labelVisible(node)) visible.push(id);
  const ranked = rankedIds(
    rankCache,
    model,
    focusId,
    hoveredId,
    visible,
    connected,
  );
  const landmarks = new Set([focusId, hoveredId].filter((id) => id !== null));
  if (centreId === null) {
    for (const id of ranked.slice(0, landmarkCount(size))) {
      if ((model.degree.get(id) ?? 0) > 0) landmarks.add(id);
    }
  }

  // Entity labels and the icons they must not cover.
  const anchors: EntityLabelCandidate[] = [];
  const icons: LabelBox[] = [];
  const toMeasure: Label[] = [];
  for (const id of visible) {
    const node = nodes.get(id)!;
    const reach = iconReach(id, focusId, hoveredId);
    if (!projectNodeIcon(node, reach, camera, size, scratch)) continue;
    const { x, y, radius } = scratch.icon;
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
            : landmarks.has(id)
              ? "landmark"
              : "entity";
    const name = model.byId.get(id)?.name ?? "";
    if (prepare(label, name, kind, scene, sizes)) toMeasure.push(label);
    label.outward =
      centreX !== null && connectionIds.has(id)
        ? x >= centreX
          ? "right"
          : "left"
        : landmarks.has(id) && id !== focusId
          ? x >= size.width / 2
            ? "right"
            : "left"
          : null;
    anchors.push({
      id,
      x,
      y,
      radius,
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

  // The label of the line under the pointer. Its line can be faded, so it
  // only needs both ends drawn.
  const pointedEnds =
    hoverLine === null ? undefined : model.pairs.get(hoverLine)?.[0];
  // Only what holds at the slider year, as the focus's labels read.
  const pointedText =
    hoverLine === null
      ? ""
      : lineRelationships(model, hoverLine, focusId, { at: year })
          .map((relationship) => relationship.text)
          .join(" · ");
  lineLabel.a = null;
  lineLabel.b = null;
  if (
    pointedEnds &&
    pointedText !== "" &&
    nodes.get(pointedEnds.sourceEntityId)?.sprite.visible &&
    nodes.get(pointedEnds.targetEntityId)?.sprite.visible
  ) {
    lineLabel.a = pointedEnds.sourceEntityId;
    lineLabel.b = pointedEnds.targetEntityId;
    if (prepare(lineLabel, pointedText, "relationship", scene, sizes)) {
      toMeasure.push(lineLabel);
    }
  }

  // Relationship labels for the centre's connections, read from its side.
  // The line under the pointer has its own label.
  const edgeCandidates: { otherId: string; label: EdgeLabel }[] = [];
  if (centreId !== null && neighbors && labelVisible(centreNode)) {
    for (const otherId of neighbors.keys()) {
      if (!labelVisible(nodes.get(otherId))) continue;
      if (hoverLine === pairKey(centreId, otherId)) continue;
      const text = pairLabelText(model, centreId, otherId, year);
      if (text === null) continue;
      const label = (edges[edgeCandidates.length] ??= {
        ...createLabel(root),
        centreId,
        otherId,
        t: 0.5,
      });
      label.centreId = centreId;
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
  // The pointed line's label is placed first, and the others keep clear of it.
  if (
    lineLabel.a !== null &&
    lineLabel.b !== null &&
    projectCurve(
      nodes.get(lineLabel.a)!,
      nodes.get(lineLabel.b)!,
      0.5,
      camera,
      size,
      scratch,
    )
  ) {
    icons.push({
      id: LINE_LABEL_ID,
      x: scratch.point.x - lineLabel.width / 2,
      y: scratch.point.y - lineLabel.height / 2,
      width: lineLabel.width,
      height: lineLabel.height,
    });
    show(lineLabel);
  } else {
    hide(lineLabel);
  }
  const plan = planLabels({
    entities: anchors,
    ranked,
    icons,
    landmarks,
    edges: edgeCandidates.map(({ otherId, label }): EdgeLabelCandidate => ({
      otherId,
      width: label.width,
      height: label.height,
      pointAt: (t) => {
        const other = nodes.get(otherId)!;
        if (!projectCurve(centreNode!, other, t, camera, size, scratch)) {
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
  lineLabel: LineLabel | null,
  scratch: Scratch,
): void {
  const { focusId } = props;
  const nodes = props.runtime.nodes;
  for (const [id, label] of labels) {
    if (!label.shown) continue;
    const node = nodes.get(id);
    if (
      !labelVisible(node) ||
      !projectNodeIcon(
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
  for (const label of edges) {
    if (!label.shown) continue;
    const centre = nodes.get(label.centreId);
    const other = nodes.get(label.otherId);
    if (
      !labelVisible(centre) ||
      !labelVisible(other) ||
      !projectCurve(centre, other, label.t, camera, size, scratch)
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
  if (lineLabel?.shown) {
    const a = lineLabel.a === null ? undefined : nodes.get(lineLabel.a);
    const b = lineLabel.b === null ? undefined : nodes.get(lineLabel.b);
    if (
      !a?.sprite.visible ||
      !b?.sprite.visible ||
      !projectCurve(a, b, 0.5, camera, size, scratch)
    ) {
      hide(lineLabel);
    } else {
      write(
        lineLabel,
        scratch.point.x - lineLabel.width / 2,
        scratch.point.y - lineLabel.height / 2,
        1,
      );
    }
  }
}

function write(label: Label, x: number, y: number, opacity: number): void {
  if (
    !(Math.abs(x - label.x) < MOVE_EPSILON) ||
    !(Math.abs(y - label.y) < MOVE_EPSILON)
  ) {
    label.element.style.transform = `translate(${x}px, ${y}px)`;
    label.x = x;
    label.y = y;
  }
  if (!(Math.abs(opacity - label.opacity) < OPACITY_EPSILON)) {
    label.element.style.opacity = String(opacity);
    label.opacity = opacity;
  }
}
