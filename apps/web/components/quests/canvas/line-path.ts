import { getBezierPath, getSmoothStepPath, Position } from "@xyflow/react";

/**
 * The line from a card's right edge to another card's left edge. A line that
 * goes back to the left would run behind the cards between them, or behind
 * its own card. With `lane`, it goes round them: that far above or below the
 * card it leaves, on the side of the card it leads to.
 */
export function linePath(
  source: { x: number; y: number },
  target: { x: number; y: number },
  lane?: number,
): string {
  const ends = {
    sourceX: source.x,
    sourceY: source.y,
    sourcePosition: Position.Right,
    targetX: target.x,
    targetY: target.y,
    targetPosition: Position.Left,
  };
  if (lane === undefined || target.x > source.x) return getBezierPath(ends)[0];
  return getSmoothStepPath({
    ...ends,
    centerY: source.y + (target.y < source.y ? -lane : lane),
    borderRadius: 12,
  })[0];
}
