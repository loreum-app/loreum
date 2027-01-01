import { relationshipSentence } from "@/components/relationships/relationship-text";
import { isActiveAt, pairKey, type GalaxyModel } from "./model";

/** A label's screen-space box in pixels; x and y are the top-left corner. */
export interface LabelBox {
  id: string;
  x: number;
  y: number;
  width: number;
  height: number;
}

interface Viewport {
  width: number;
  height: number;
}

/** Positions along a relationship line to try, nearest the middle first. */
export const EDGE_LABEL_STOPS = [0.5, 0.42, 0.58, 0.34, 0.66, 0.26, 0.74];

/** The id placeEdgeLabel gives the boxes it returns. */
const EDGE_LABEL_ID = "edge-label";
/**
 * The least space between two relationship labels, in px: across, and as a
 * share of the label's height above and below. Around a hub, the lines are
 * close together, and labels that merely touched stacked into a column that
 * read as one block, with no telling which line each belonged to.
 */
const EDGE_LABEL_GAP_X = 8;
const EDGE_LABEL_GAP_Y = 0.5;

/**
 * Labels in the order they claim screen space: the focus, the hovered entity,
 * the connections (of the focus, or of the hovered entity while nothing is
 * focused), then everything else. Within each group the entity with more
 * relationships comes first, then by name and id when `nameOf` is given, and
 * otherwise in input order.
 */
export function orderLabelCandidates(
  ids: string[],
  ctx: {
    focusId: string | null;
    connectionIds: Set<string>;
    hoverId: string | null;
    degree: Map<string, number>;
    /** Breaks ties between equal counts, as byConnections does; without it ties keep input order. */
    nameOf?: (id: string) => string;
  },
): string[] {
  const group = (id: string) =>
    id === ctx.focusId
      ? 0
      : id === ctx.hoverId
        ? 1
        : ctx.connectionIds.has(id)
          ? 2
          : 3;
  return ids
    .map((id, index) => ({ id, index }))
    .sort(
      (a, b) =>
        group(a.id) - group(b.id) ||
        (ctx.degree.get(b.id) ?? 0) - (ctx.degree.get(a.id) ?? 0) ||
        (ctx.nameOf
          ? ctx.nameOf(a.id).localeCompare(ctx.nameOf(b.id)) ||
            a.id.localeCompare(b.id)
          : 0) ||
        a.index - b.index,
    )
    .map(({ id }) => id);
}

export function overlaps(a: LabelBox, b: LabelBox): boolean {
  return (
    a.x < b.x + b.width &&
    b.x < a.x + a.width &&
    a.y < b.y + b.height &&
    b.y < a.y + a.height
  );
}

export function intersectsViewport(box: LabelBox, viewport: Viewport): boolean {
  return (
    box.x + box.width > 0 &&
    box.y + box.height > 0 &&
    box.x < viewport.width &&
    box.y < viewport.height
  );
}

const CELL_SIZE = 64;

/** Buckets boxes by the grid cells they cover, so a lookup only meets nearby boxes. */
class BoxGrid {
  private readonly cells = new Map<string, LabelBox[]>();

  private readonly lastX: number;
  private readonly lastY: number;

  constructor(viewport: Viewport) {
    this.lastX = Math.floor(viewport.width / CELL_SIZE);
    this.lastY = Math.floor(viewport.height / CELL_SIZE);
  }

  /** Cells a box covers, clipped to the viewport so an oversized box can't fill the map. */
  private cellRange(box: LabelBox) {
    const clip = (cell: number, last: number) =>
      Math.min(Math.max(cell, 0), last);
    return {
      x0: clip(Math.floor(box.x / CELL_SIZE), this.lastX),
      x1: clip(Math.floor((box.x + box.width) / CELL_SIZE), this.lastX),
      y0: clip(Math.floor(box.y / CELL_SIZE), this.lastY),
      y1: clip(Math.floor((box.y + box.height) / CELL_SIZE), this.lastY),
    };
  }

  hits(box: LabelBox): boolean {
    const { x0, x1, y0, y1 } = this.cellRange(box);
    for (let cx = x0; cx <= x1; cx++) {
      for (let cy = y0; cy <= y1; cy++) {
        const bucket = this.cells.get(`${cx},${cy}`);
        if (bucket?.some((other) => overlaps(box, other))) return true;
      }
    }
    return false;
  }

  add(box: LabelBox): void {
    const { x0, x1, y0, y1 } = this.cellRange(box);
    for (let cx = x0; cx <= x1; cx++) {
      for (let cy = y0; cy <= y1; cy++) {
        const key = `${cx},${cy}`;
        const bucket = this.cells.get(key);
        if (bucket) bucket.push(box);
        else this.cells.set(key, [box]);
      }
    }
  }
}

/**
 * Places boxes greedily in the given order and drops any box that overlaps an
 * earlier one or lies wholly outside the viewport. When a box is blocked, the
 * boxes `alternatives` gives for it (other anchors, for example) are tried in
 * order before the label is dropped. `placed` holds boxes that already
 * claim space, such as node icons; they are never returned. Returns the kept
 * boxes, each at the position it was kept at, in input order.
 */
export function placeLabels(
  ordered: LabelBox[],
  viewport: Viewport,
  placed: LabelBox[] = [],
  alternatives: (box: LabelBox) => LabelBox[] = () => [],
): LabelBox[] {
  const grid = new BoxGrid(viewport);
  for (const box of placed) grid.add(box);
  const fits = (box: LabelBox) =>
    intersectsViewport(box, viewport) && !grid.hits(box);
  const kept: LabelBox[] = [];
  for (const box of ordered) {
    const chosen = fits(box) ? box : (alternatives(box).find(fits) ?? null);
    if (!chosen) continue;
    grid.add(chosen);
    kept.push(chosen);
  }
  return kept;
}

/**
 * Finds the first stop along a relationship line where a label of the given
 * size, centered on that point, clears every placed box and touches the
 * viewport. Returns the stop chosen (t), its center, and the placed box, or
 * null when no stop is clear. Call it after the node labels are placed, then append the returned
 * box to `placed` before the next edge label so edge labels avoid each other
 * and the node labels. Relationship labels also keep a gap from each other
 * (EDGE_LABEL_GAP_X and EDGE_LABEL_GAP_Y).
 */
export function placeEdgeLabel(
  pointAt: (t: number) => { x: number; y: number },
  size: { width: number; height: number },
  placed: LabelBox[],
  viewport: Viewport,
): { t: number; x: number; y: number; box: LabelBox } | null {
  for (const t of EDGE_LABEL_STOPS) {
    const center = pointAt(t);
    const box: LabelBox = {
      id: EDGE_LABEL_ID,
      x: center.x - size.width / 2,
      y: center.y - size.height / 2,
      width: size.width,
      height: size.height,
    };
    const gapY = size.height * EDGE_LABEL_GAP_Y;
    const spaced: LabelBox = {
      ...box,
      x: box.x - EDGE_LABEL_GAP_X,
      y: box.y - gapY,
      width: box.width + 2 * EDGE_LABEL_GAP_X,
      height: box.height + 2 * gapY,
    };
    if (
      intersectsViewport(box, viewport) &&
      !placed.some((other) =>
        overlaps(other.id === EDGE_LABEL_ID ? spaced : box, other),
      )
    ) {
      return { t, x: center.x, y: center.y, box };
    }
  }
  return null;
}

/**
 * The labels of every relationship active at `at` between the focus and
 * another entity, read from the focus's side as the details panel reads
 * them, and joined in relationship order. A relationship saved with only the
 * source's label reads "<source> → <label> → <target>" when the focus is its
 * target. Null when none is active.
 */
export function pairLabelText(
  model: GalaxyModel,
  focusId: string,
  otherId: string,
  at: number,
): string | null {
  const rows = new Map(
    (model.rowsOf.get(focusId) ?? []).map((row) => [row.id, row]),
  );
  const texts = (model.pairs.get(pairKey(focusId, otherId)) ?? [])
    .filter((rel) => isActiveAt(model, rel, at))
    .map((rel) => {
      const row = rows.get(rel.id)!;
      return row.oneWay
        ? relationshipSentence(row, { period: false, age: false })
        : row.label;
    });
  return texts.length > 0 ? texts.join(" · ") : null;
}

/**
 * Every relationship on one line (a pair of entities, by pairKey), in payload
 * order, each with the sentence the details panel's connection menu gives it.
 * A line of the focus reads from the focus's side; any other line reads from
 * its first relationship's source, so all of a line's sentences share one
 * subject. With `at`, only the relationships that hold at that year are
 * kept, as pairLabelText keeps them. Empty when none is left.
 */
export function lineRelationships(
  model: GalaxyModel,
  key: string,
  focusId: string | null,
  options: { at?: number } = {},
): { id: string; text: string }[] {
  const all = model.pairs.get(key) ?? [];
  const first = all[0];
  if (!first) return [];
  const viewer =
    focusId === first.sourceEntityId || focusId === first.targetEntityId
      ? focusId
      : first.sourceEntityId;
  const rows = model.rowsOf.get(viewer) ?? [];
  const { at } = options;
  const relationships =
    at === undefined ? all : all.filter((rel) => isActiveAt(model, rel, at));
  return relationships.flatMap((rel) => {
    const row = rows.find((candidate) => candidate.id === rel.id);
    return row
      ? [
          {
            id: rel.id,
            text: relationshipSentence(row, { period: false, age: false }),
          },
        ]
      : [];
  });
}
