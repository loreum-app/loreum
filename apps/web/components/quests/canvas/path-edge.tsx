"use client";

import { memo } from "react";
import { BaseEdge, type Edge, type EdgeProps } from "@xyflow/react";
import { linePath } from "./line-path";

export type PathEdgeType = Edge<
  {
    open: boolean;
    dashed?: boolean;
    /** Leads a line that goes back round the cards (see linePath). */
    lane?: number;
  },
  "path"
>;

export const ARROW = 7;

/** A line on a flowchart, with an arrowhead that ends at `x` and `y`. */
export function ArrowLine({
  path,
  x,
  y,
  highlighted,
  dashed = false,
}: {
  path: string;
  x: number;
  y: number;
  highlighted: boolean;
  dashed?: boolean;
}) {
  const color = highlighted ? "var(--signal)" : "var(--muted-foreground)";
  return (
    <>
      <BaseEdge
        path={path}
        interactionWidth={20}
        style={{
          stroke: color,
          strokeWidth: highlighted ? 2 : 1.5,
          strokeDasharray: dashed ? "6 5" : undefined,
        }}
      />
      <path
        d={`M ${x - ARROW} ${y - 4} L ${x} ${y} L ${x - ARROW} ${y + 4} Z`}
        fill={color}
      />
    </>
  );
}

/** A path's line, with an arrowhead against the card it leads to. */
export const PathEdge = memo(function PathEdge({
  data,
  selected,
  sourceX,
  sourceY,
  targetX,
  targetY,
}: EdgeProps<PathEdgeType>) {
  const path = linePath(
    { x: sourceX, y: sourceY },
    { x: targetX - ARROW + 1, y: targetY },
    data?.lane,
  );
  return (
    <ArrowLine
      path={path}
      x={targetX}
      y={targetY}
      highlighted={selected || data?.open || false}
      dashed={data?.dashed}
    />
  );
});
