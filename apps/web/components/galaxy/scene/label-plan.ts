import {
  placeEdgeLabel,
  placeLabels,
  type LabelBox,
} from "@/lib/galaxy/labels";

/*
 * Which labels the galaxy shows and where, from screen positions and measured
 * sizes. It holds no DOM or Three.js state, so the label layer calls it with
 * numbers and it runs in tests without either.
 */

/**
 * An entity label, centred on x. It goes below its node's icon (top edge at
 * `below`) or, when that is blocked, above it (bottom edge at `above`).
 */
export interface EntityLabelCandidate {
  id: string;
  x: number;
  below: number;
  above: number;
  width: number;
  height: number;
}

/** A relationship label between the focus and `otherId`, centred on its line. */
export interface EdgeLabelCandidate {
  otherId: string;
  width: number;
  height: number;
  /** The screen point at `t` (0 at the focus, 1 at the other end) along the line. */
  pointAt: (t: number) => { x: number; y: number };
}

export interface LabelPlanInput {
  entities: EntityLabelCandidate[];
  /**
   * Entity ids in the order their labels claim space (orderLabelCandidates).
   * It orders the relationship labels too, by their other ends; an entity
   * label whose id is not listed is not shown.
   */
  ranked: readonly string[];
  /** The node icons (and rings) on screen; labels never cover them. */
  icons: LabelBox[];
  edges: EdgeLabelCandidate[];
  viewport: { width: number; height: number };
}

export interface PlacedEntityLabel {
  id: string;
  side: "below" | "above";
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
 * Keeps each entity label, in rank order, below its node or else above it,
 * where it covers no icon and no better-ranked label. Then each relationship
 * label, in its other end's rank order, takes the first stop along its line
 * that clears every icon and label placed so far, or is left out.
 */
export function planLabels(input: LabelPlanInput): LabelPlan {
  const byId = new Map(input.entities.map((label) => [label.id, label]));
  const ordered: LabelBox[] = [];
  for (const id of input.ranked) {
    const label = byId.get(id);
    if (!label) continue;
    ordered.push({
      id,
      x: label.x - label.width / 2,
      y: label.below,
      width: label.width,
      height: label.height,
    });
  }
  const kept = placeLabels(ordered, input.viewport, input.icons, (box) => {
    const label = byId.get(box.id)!;
    return { ...box, y: label.above - label.height };
  });
  const entities = kept.map((box): PlacedEntityLabel => ({
    id: box.id,
    side: box.y === byId.get(box.id)!.below ? "below" : "above",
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

/** The slider year rounded to the slider's small step, so placement reruns once per step. */
export function yearStepFor(year: number, smallStep: number): number {
  return Math.round(year / smallStep) * smallStep;
}
