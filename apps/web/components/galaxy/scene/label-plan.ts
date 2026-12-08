import {
  orderLabelCandidates,
  placeEdgeLabel,
  placeLabels,
  type LabelBox,
} from "@/lib/galaxy/labels";

/*
 * Which labels the galaxy shows and where, from screen positions and measured
 * sizes. It holds no DOM or Three.js state, so the label layer calls it with
 * numbers and it runs in tests without either.
 */

/** An entity label: centred on x, its top edge at y, in px. */
export interface EntityLabelCandidate {
  id: string;
  x: number;
  y: number;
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
  edges: EdgeLabelCandidate[];
  focusId: string | null;
  hoverId: string | null;
  connectionIds: Set<string>;
  degree: Map<string, number>;
  nameOf: (id: string) => string;
  viewport: { width: number; height: number };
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
  entities: LabelBox[];
  /** The relationship labels shown, in rank order of their other ends. */
  edges: PlacedEdgeLabel[];
}

/**
 * Ranks the entity labels (focus, its connections, the hovered entity, then
 * the rest by connection count and name) and keeps each one that does not
 * overlap a better-ranked label. Then each relationship label, in its other
 * end's rank order, takes the first stop along its line that clears every
 * label placed so far, or is left out.
 */
export function planLabels(input: LabelPlanInput): LabelPlan {
  const byId = new Map(input.entities.map((label) => [label.id, label]));
  const ranked = orderLabelCandidates([...byId.keys()], {
    focusId: input.focusId,
    connectionIds: input.connectionIds,
    hoverId: input.hoverId,
    degree: input.degree,
    nameOf: input.nameOf,
  });
  const entities = placeLabels(
    ranked.map((id) => {
      const label = byId.get(id)!;
      return {
        id,
        x: label.x - label.width / 2,
        y: label.y,
        width: label.width,
        height: label.height,
      };
    }),
    input.viewport,
  );

  const edgeOrder = orderLabelCandidates(
    input.edges.map((edge) => edge.otherId),
    {
      focusId: input.focusId,
      connectionIds: input.connectionIds,
      hoverId: input.hoverId,
      degree: input.degree,
      nameOf: input.nameOf,
    },
  );
  const edgeById = new Map(input.edges.map((edge) => [edge.otherId, edge]));
  const placed = [...entities];
  const edges: PlacedEdgeLabel[] = [];
  for (const otherId of edgeOrder) {
    const edge = edgeById.get(otherId)!;
    // placeEdgeLabel stops at the first clear stop, so the last t it asked
    // for is the one it chose.
    let t = 0;
    const spot = placeEdgeLabel(
      (stop) => {
        t = stop;
        return edge.pointAt(stop);
      },
      edge,
      placed,
      input.viewport,
    );
    if (!spot) continue;
    placed.push(spot.box);
    edges.push({ otherId, t, x: spot.x, y: spot.y, box: spot.box });
  }
  return { entities, edges };
}

/** The slider year rounded to the slider's small step, so placement reruns once per step. */
export function yearStepFor(year: number, smallStep: number): number {
  return Math.round(year / smallStep) * smallStep;
}
