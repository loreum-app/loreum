"use client";

import { useRef, useState } from "react";
import type { GanttEvent, GridConfig, DragMode } from "./gantt-types";
import {
  getBarColor,
  valueToCol,
  ROW_HEIGHT,
  SIGNIFICANCE_COLORS,
} from "./gantt-utils";

interface GanttBarProps {
  event: GanttEvent;
  grid: GridConfig;
  gridTemplate: string;
  isSelected: boolean;
  onSelect: (eventId: string) => void;
  /**
   * A finished drag: the bar (or one edge) moved `deltaCols` columns from
   * column `fromCol`, after keeping the bar on the grid and one column wide.
   */
  onDragEnd: (
    eventId: string,
    mode: DragMode,
    deltaCols: number,
    fromCol: number,
  ) => void;
}

/** Pixels moved before a press counts as a drag rather than a click. */
const DRAG_THRESHOLD = 3;

/** Applies a drag of `deltaCols` columns to a bar's span, keeping it at least one column wide and on the grid. */
function draggedSpan(
  mode: DragMode,
  startCol: number,
  endCol: number,
  deltaCols: number,
  cellCount: number,
): { startCol: number; endCol: number } {
  let start = startCol;
  let end = endCol;
  switch (mode) {
    case "move":
      start += deltaCols;
      end += deltaCols;
      break;
    case "resize-start":
      start = Math.min(start + deltaCols, end - 1);
      break;
    case "resize-end":
      end = Math.max(end + deltaCols, start + 1);
      break;
  }
  start = Math.max(1, Math.min(start, cellCount));
  end = Math.max(start + 1, Math.min(end, cellCount + 1));
  return { startCol: start, endCol: end };
}

export function GanttBar({
  event,
  grid,
  gridTemplate,
  isSelected,
  onSelect,
  onDragEnd,
}: GanttBarProps) {
  const startCol = valueToCol(event.start, grid);
  const endCol = Math.max(valueToCol(event.end, grid), startCol + 1);
  const color = getBarColor(event);

  const dragRef = useRef<{
    mode: DragMode;
    startX: number;
    cellWidth: number;
  } | null>(null);
  const [drag, setDrag] = useState<{
    mode: DragMode;
    deltaCols: number;
  } | null>(null);

  const display = draggedSpan(
    drag?.mode ?? "move",
    startCol,
    endCol,
    drag?.deltaCols ?? 0,
    grid.cellCount,
  );

  const handlePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (e.button !== 0) return;
    e.preventDefault();
    // Keeps the press from reaching the rows area, where it would count as
    // a click on empty space.
    e.stopPropagation();

    const bar = e.currentTarget;
    const edge = (e.target as HTMLElement).closest<HTMLElement>("[data-edge]")
      ?.dataset.edge;
    const mode: DragMode =
      edge === "start"
        ? "resize-start"
        : edge === "end"
          ? "resize-end"
          : "move";
    const cellWidth = bar.getBoundingClientRect().width / (endCol - startCol);
    dragRef.current = {
      mode,
      startX: e.clientX,
      cellWidth: Math.max(cellWidth, 1),
    };

    const deltaColsAt = (clientX: number) =>
      Math.round(
        (clientX - dragRef.current!.startX) / dragRef.current!.cellWidth,
      );

    const handlePointerMove = (ev: PointerEvent) => {
      if (!dragRef.current) return;
      setDrag({
        mode: dragRef.current.mode,
        deltaCols: deltaColsAt(ev.clientX),
      });
    };

    const handlePointerUp = (ev: PointerEvent) => {
      document.removeEventListener("pointermove", handlePointerMove);
      document.removeEventListener("pointerup", handlePointerUp);
      document.body.style.cursor = "";
      document.body.style.userSelect = "";
      const current = dragRef.current;
      dragRef.current = null;
      setDrag(null);
      if (!current) return;

      if (Math.abs(ev.clientX - current.startX) < DRAG_THRESHOLD) {
        onSelect(event.id);
        return;
      }
      const next = draggedSpan(
        current.mode,
        startCol,
        endCol,
        Math.round((ev.clientX - current.startX) / current.cellWidth),
        grid.cellCount,
      );
      if (current.mode === "resize-end") {
        if (next.endCol !== endCol) {
          onDragEnd(event.id, current.mode, next.endCol - endCol, endCol);
        }
      } else if (next.startCol !== startCol) {
        onDragEnd(event.id, current.mode, next.startCol - startCol, startCol);
      }
    };

    document.body.style.cursor = mode === "move" ? "grabbing" : "ew-resize";
    document.body.style.userSelect = "none";
    document.addEventListener("pointermove", handlePointerMove);
    document.addEventListener("pointerup", handlePointerUp);
  };

  return (
    <div
      className="grid"
      style={{ gridTemplateColumns: gridTemplate, height: ROW_HEIGHT }}
      data-era-id={event.eraId}
    >
      <div
        role="button"
        tabIndex={0}
        aria-label={`${event.name}, ${event.displayStart}${
          event.displayEnd !== event.displayStart
            ? ` to ${event.displayEnd}`
            : ""
        }`}
        className={`group relative my-1.5 flex min-w-0 items-center gap-1.5 rounded-md border px-2 text-[11px] font-medium text-foreground select-none transition-shadow hover:shadow-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring ${
          isSelected ? "ring-2 ring-signal" : ""
        } ${drag?.mode === "move" ? "cursor-grabbing" : "cursor-grab"}`}
        style={{
          gridColumn: `${display.startCol} / ${display.endCol}`,
          backgroundColor: `color-mix(in oklch, ${color} 22%, var(--card))`,
          borderColor: `color-mix(in oklch, ${color} 55%, transparent)`,
        }}
        data-gantt-item
        onPointerDown={handlePointerDown}
        onKeyDown={(e) => {
          if (e.key === "Enter" || e.key === " ") {
            e.preventDefault();
            onSelect(event.id);
          }
        }}
      >
        <EdgeHandle edge="start" />
        <span
          aria-hidden
          className="size-1.5 shrink-0 rounded-full"
          style={{ backgroundColor: SIGNIFICANCE_COLORS[event.significance] }}
        />
        <span className="pointer-events-none truncate">{event.name}</span>
        <EdgeHandle edge="end" />
      </div>
    </div>
  );
}

/**
 * A strip on one end of a bar that resizes it. The grip line shows on hover
 * so the edges read as draggable.
 */
function EdgeHandle({ edge }: { edge: "start" | "end" }) {
  return (
    <div
      data-edge={edge}
      title={
        edge === "start" ? "Drag to change the start" : "Drag to change the end"
      }
      className={`absolute inset-y-0 z-10 flex w-2 cursor-ew-resize items-center justify-center ${
        edge === "start" ? "left-0" : "right-0"
      }`}
    >
      <span className="h-3 w-0.5 rounded-full bg-foreground/50 opacity-0 transition-opacity group-hover:opacity-100" />
    </div>
  );
}
