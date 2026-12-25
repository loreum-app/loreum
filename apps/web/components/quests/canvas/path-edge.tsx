"use client";

import { memo } from "react";
import {
  BaseEdge,
  getBezierPath,
  type Edge,
  type EdgeProps,
} from "@xyflow/react";

export type PathEdgeType = Edge<{ open: boolean; dashed?: boolean }, "path">;

const ARROW = 7;

/** A path's line, with an arrowhead against the card it leads to. */
export const PathEdge = memo(function PathEdge({
  data,
  selected,
  sourceX,
  sourceY,
  sourcePosition,
  targetX,
  targetY,
  targetPosition,
}: EdgeProps<PathEdgeType>) {
  const highlighted = selected || data?.open;
  const color = highlighted ? "var(--signal)" : "var(--muted-foreground)";
  const [path] = getBezierPath({
    sourceX,
    sourceY,
    sourcePosition,
    targetX: targetX - ARROW + 1,
    targetY,
    targetPosition,
  });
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
