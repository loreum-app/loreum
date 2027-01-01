"use client";

import { useReactFlow, useViewport } from "@xyflow/react";
import { Maximize, Minus, Plus } from "lucide-react";
import { Button } from "@loreum/ui/button";

/** Keeps the whole flowchart clear of the toolbars. */
export const FIT_EDGES = { top: 84, right: 36, bottom: 84, left: 36 };
export const FIT = {
  maxZoom: 1,
  padding: {
    top: `${FIT_EDGES.top}px`,
    right: `${FIT_EDGES.right}px`,
    bottom: `${FIT_EDGES.bottom}px`,
    left: `${FIT_EDGES.left}px`,
  },
} as const;

/** How long a view change takes: none for people who asked for less motion. */
export const duration = () =>
  window.matchMedia("(prefers-reduced-motion: reduce)").matches ? 0 : 250;

/** Zooms a flowchart, and shows how far it is zoomed. */
export function ZoomButtons({
  fitLabel,
  onFit,
}: {
  fitLabel: string;
  onFit: () => void;
}) {
  const flow = useReactFlow();
  const { zoom } = useViewport();
  return (
    <>
      <Button
        variant="ghost"
        size="icon"
        aria-label="Zoom out"
        onClick={() => void flow.zoomOut({ duration: duration() })}
      >
        <Minus />
      </Button>
      <span className="w-[42px] text-center text-[13px] tabular-nums">
        {Math.round(zoom * 100)}%
      </span>
      <Button
        variant="ghost"
        size="icon"
        aria-label="Zoom in"
        onClick={() => void flow.zoomIn({ duration: duration() })}
      >
        <Plus />
      </Button>
      <Button variant="ghost" size="icon" aria-label={fitLabel} onClick={onFit}>
        <Maximize />
      </Button>
    </>
  );
}
