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

const ARROW = 7;

/** A path's line, with an arrowhead against the card it leads to. */
export const PathEdge = memo(function PathEdge({
  data,
  selected,
  sourceX,
  sourceY,
  targetX,
  targetY,
}: EdgeProps<PathEdgeType>) {
  const highlighted = selected || data?.open;
  const color = highlighted ? "var(--signal)" : "var(--muted-foreground)";
  const path = linePath(
    { x: sourceX, y: sourceY },
    { x: targetX - ARROW + 1, y: targetY },
    data?.lane,
  );
  return (
    <>
      <BaseEdge
        path={path}
        interactionWidth={20}
        style={{
          stroke: color,
          strokeWidth: highlighted ? 2 : 1.5,
          strokeDasharray: data?.dashed ? "6 5" : undefined,
        }}
      />
      <path
        d={`M ${targetX - ARROW} ${targetY - 4} L ${targetX} ${targetY} L ${targetX - ARROW} ${targetY + 4} Z`}
        fill={color}
      />
    </>
  );
});
