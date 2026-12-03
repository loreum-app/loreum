export interface Point {
  x: number;
  y: number;
}

export interface Size {
  width: number;
  height: number;
}

/** Space between the pointer and the tooltip. */
const GAP = 16;
/** Space kept between the tooltip and the viewport's edges. */
const MARGIN = 8;

/**
 * Where a drag tooltip goes, in viewport pixels: centered above the pointer
 * so a finger doesn't cover it, moved sideways to stay inside the viewport,
 * and below the pointer when there is no room above it.
 */
export function dragTooltipPosition(
  pointer: Point,
  tooltip: Size,
  viewport: Size,
): { left: number; top: number } {
  const maxLeft = viewport.width - tooltip.width - MARGIN;
  const left = Math.max(
    MARGIN,
    Math.min(pointer.x - tooltip.width / 2, maxLeft),
  );
  const above = pointer.y - GAP - tooltip.height;
  const top = above >= MARGIN ? above : pointer.y + GAP;
  return { left, top };
}
