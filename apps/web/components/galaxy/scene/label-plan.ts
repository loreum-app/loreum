import {
  intersectsViewport,
  overlaps,
  placeEdgeLabel,
  placeLabels,
  type LabelBox,
} from "@/lib/galaxy/labels";
import type { FocusArrangement } from "@/lib/galaxy/layout";
import type { GalaxyModel } from "@/lib/galaxy/model";
import { NODE_EXTENT, RING_EXTENT } from "./node-art";

/*
 * Which labels the galaxy shows and where, from screen positions and measured
 * sizes. It holds no DOM or Three.js state, so the label layer calls it with
 * numbers and it runs in tests without either.
 */

/** Gap between a node's icon and its label, in px. */
export const LABEL_GAP = 4;

// The focus and hover rings' size relative to their node (node-sprites.tsx),
// with room for the focus ring's pulse.
const FOCUS_RING_SCALE = 1.35;
const HOVER_RING_SCALE = 1.3;

/**
 * How far a node's icon reaches from its centre, as a share of its sprite's
 * width: the drawn node, or for the focused and hovered entities their ring.
 */
export function iconReach(
  id: string,
  focusId: string | null,
  hoveredId: string | null,
): number {
  const ring =
    id === focusId ? FOCUS_RING_SCALE : id === hoveredId ? HOVER_RING_SCALE : 0;
  return Math.max(NODE_EXTENT, ring * RING_EXTENT);
}

/** Where a label sits around its node's icon. */
export type LabelSide = "below" | "above" | "outside";

/** A node's icon on screen: its centre and radius, in px. */
export interface ScreenIcon {
  x: number;
  y: number;
  radius: number;
}

/**
 * The top-left corner of a label of the given size on one side of an icon:
 * centred under or over it, or beside it, centred vertically, on the
 * `outward` side. Writes to `out` when given, so a frame loop can reuse one.
 */
export function labelCorner(
  side: LabelSide,
  icon: ScreenIcon,
  width: number,
  height: number,
  outward: "left" | "right" | null,
  out: { x: number; y: number } = { x: 0, y: 0 },
): { x: number; y: number } {
  const reach = icon.radius + LABEL_GAP;
  if (side === "outside") {
    out.x = outward === "left" ? icon.x - reach - width : icon.x + reach;
    out.y = icon.y - height / 2;
  } else {
    out.x = icon.x - width / 2;
    out.y = side === "below" ? icon.y + reach : icon.y - reach - height;
  }
  return out;
}

/**
 * An entity label for the node whose icon is centred on (x, y). It goes below
 * the icon, or else above it, or else, for the focus's direct connections
 * (`outward` set), beside it on the side away from the focus.
 */
export interface EntityLabelCandidate extends ScreenIcon {
  id: string;
  width: number;
  height: number;
  outward: "left" | "right" | null;
}

/** A relationship label between the focus and `otherId`, centred on its line. */
export interface EdgeLabelCandidate {
  otherId: string;
  width: number;
  height: number;
  /** The screen point at `t` (0 at the focus, 1 at the other end) along the line. */
  pointAt: (t: number) => { x: number; y: number };
}

/**
 * How many of the most connected entities are landmarks in a canvas of this
 * size, while nothing is focused: one for each patch of about 170 px square,
 * between 4 and 12.
 */
export function landmarkCount(viewport: {
  width: number;
  height: number;
}): number {
  const patches = Math.round((viewport.width * viewport.height) / 30_000);
  return Math.min(12, Math.max(4, patches));
}

export interface LabelPlanInput {
  entities: EntityLabelCandidate[];
  /**
   * Entity ids in the order their labels claim space (orderLabelCandidates).
   * It orders the relationship labels too, by their other ends; an entity
   * label whose id is not listed is not shown.
   */
  ranked: readonly string[];
  /** The node icons (and rings) on screen; only a landmark's label covers any. */
  icons: LabelBox[];
  /**
   * Entities that keep their label even where it has to cover the icons of
   * others: the focus, the hovered entity, and with nothing focused the most
   * connected ones. In a dense middle every place beside a hub has some icon
   * in it, so without this the hubs were the entities left unnamed.
   */
  landmarks?: ReadonlySet<string>;
  edges: EdgeLabelCandidate[];
  viewport: { width: number; height: number };
}

export interface PlacedEntityLabel {
  id: string;
  side: LabelSide;
  box: LabelBox;
}

export interface PlacedEdgeLabel {
  otherId: string;
  /** Where along the line the label sits, so it can follow the line between placements. */
  t: number;
  x: number;
  y: number;
  box: LabelBox;
}

export interface LabelPlan {
  /** The entity labels shown, in rank order. */
  entities: PlacedEntityLabel[];
  /** The relationship labels shown, in rank order of their other ends. */
  edges: PlacedEdgeLabel[];
}

/**
 * Keeps each entity label, in rank order, below its node, else above it,
 * else (where `outward` is set) beside it, wherever it covers no icon and no
 * better-ranked label. Landmarks' labels go first, each on the side where it
 * covers the fewest icons, and never over another landmark's icon. Then each
 * relationship label, in its other end's rank order, takes the first stop
 * along its line that clears every icon and label placed so far, or is left
 * out.
 */
export function planLabels(input: LabelPlanInput): LabelPlan {
  // Each label's possible boxes, made once, so a kept box tells its side.
  const sideOf = new Map<LabelBox, LabelSide>();
  const boxesOf = new Map<string, LabelBox[]>();
  for (const label of input.entities) {
    const sides: LabelSide[] =
      label.outward === null
        ? ["below", "above"]
        : ["below", "above", "outside"];
    boxesOf.set(
      label.id,
      sides.map((side) => {
        const box: LabelBox = {
          id: label.id,
          ...labelCorner(side, label, label.width, label.height, label.outward),
          width: label.width,
          height: label.height,
        };
        sideOf.set(box, side);
        return box;
      }),
    );
  }
  const landmarks = input.landmarks ?? new Set<string>();
  const landmarkLabels = placeLandmarks(input, landmarks, boxesOf);
  const ordered: LabelBox[] = [];
  for (const id of input.ranked) {
    const boxes = boxesOf.get(id);
    if (boxes && !landmarks.has(id)) ordered.push(boxes[0]!);
  }
  const kept = [
    ...landmarkLabels,
    ...placeLabels(
      ordered,
      input.viewport,
      [...input.icons, ...landmarkLabels],
      (box) => boxesOf.get(box.id)!.slice(1),
    ),
  ];
  const entities = kept.map((box): PlacedEntityLabel => ({
    id: box.id,
    side: sideOf.get(box)!,
    box,
  }));

  const rank = new Map(input.ranked.map((id, index) => [id, index]));
  const edgeOrder = input.edges
    .map((edge, index) => ({ edge, index }))
    .sort(
      (a, b) =>
        (rank.get(a.edge.otherId) ?? Number.POSITIVE_INFINITY) -
          (rank.get(b.edge.otherId) ?? Number.POSITIVE_INFINITY) ||
        a.index - b.index,
    );
  const placed = [...input.icons, ...kept];
  const edges: PlacedEdgeLabel[] = [];
  for (const { edge } of edgeOrder) {
    const spot = placeEdgeLabel(edge.pointAt, edge, placed, input.viewport);
    if (!spot) continue;
    placed.push(spot.box);
    edges.push({ otherId: edge.otherId, ...spot });
  }
  return { entities, edges };
}

/**
 * The landmarks' labels, in rank order. An icon with a label of its own can be
 * covered; a landmark's icon, a label already placed, and any other box in
 * `icons` (the pointed line's label) can't.
 */
function placeLandmarks(
  input: LabelPlanInput,
  landmarks: ReadonlySet<string>,
  boxesOf: ReadonlyMap<string, LabelBox[]>,
): LabelBox[] {
  const coverable = (icon: LabelBox) =>
    boxesOf.has(icon.id) && !landmarks.has(icon.id);
  const blocking = input.icons.filter((icon) => !coverable(icon));
  const minor = input.icons.filter(coverable);
  const kept: LabelBox[] = [];
  for (const id of input.ranked) {
    if (!landmarks.has(id)) continue;
    let best: LabelBox | null = null;
    let fewest = Infinity;
    for (const box of boxesOf.get(id) ?? []) {
      const blocked = (other: LabelBox) => overlaps(box, other);
      if (
        !intersectsViewport(box, input.viewport) ||
        blocking.some(blocked) ||
        kept.some(blocked)
      ) {
        continue;
      }
      const covered = minor.filter(blocked).length;
      if (covered < fewest) {
        best = box;
        fewest = covered;
      }
    }
    if (best) kept.push(best);
  }
  return kept;
}

/**
 * What the nodes' places and opacities depend on. When any of it changes,
 * nodes ease to new places for a while, so labels are placed again until
 * they settle.
 */
export interface NodePlacementKey {
  model: GalaxyModel | null;
  visibleIds: Set<string> | null;
  matchIds: Set<string> | null;
  focusId: string | null;
  hoveredId: string | null;
  yearStep: number;
  arrangement: FocusArrangement;
  /** SceneRuntime.basisVersion: the focus shells or disc were reoriented. */
  basisVersion: number;
}

/** Whether anything the nodes' places depend on differs between the two keys. */
export function nodesMoving(
  previous: NodePlacementKey,
  next: NodePlacementKey,
): boolean {
  return (
    previous.model !== next.model ||
    previous.visibleIds !== next.visibleIds ||
    previous.matchIds !== next.matchIds ||
    previous.focusId !== next.focusId ||
    previous.hoveredId !== next.hoveredId ||
    previous.yearStep !== next.yearStep ||
    previous.arrangement !== next.arrangement ||
    previous.basisVersion !== next.basisVersion
  );
}
