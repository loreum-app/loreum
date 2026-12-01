"use client";

import { useRef, useState } from "react";
import type { GanttEra, GridConfig } from "./gantt-types";
import { valueToCol, ERA_ROW_HEIGHT } from "./gantt-utils";

interface GanttEraBarProps {
  era: GanttEra;
  grid: GridConfig;
  gridTemplate: string;
  /** A click without a drag. */
  onSelect: (eraId: string) => void;
  /** The era was dragged by `deltaCols` columns from `startCol`. */
  onDragEnd: (eraId: string, startCol: number, deltaCols: number) => void;
}

/** Pixels moved before a press counts as a drag rather than a click. */
const DRAG_THRESHOLD = 3;

export function GanttEraBar({
  era,
  grid,
  gridTemplate,
  onSelect,
  onDragEnd,
}: GanttEraBarProps) {
  const startCol = valueToCol(era.start, grid);
  const endCol = Math.max(startCol + 1, valueToCol(era.end, grid));

  const dragRef = useRef<{ startX: number; cellWidth: number } | null>(null);
  const [deltaCols, setDeltaCols] = useState(0);

  // Keep the whole bar on the grid while it is dragged.
  const clampedDelta = Math.max(
    1 - startCol,
    Math.min(deltaCols, grid.cellCount + 1 - endCol),
  );
  const displayStartCol = startCol + clampedDelta;
  const displayEndCol = endCol + clampedDelta;

  const handlePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (e.button !== 0) return;
    e.preventDefault();
    e.stopPropagation();

    const rect = e.currentTarget.getBoundingClientRect();
    dragRef.current = {
      startX: e.clientX,
      cellWidth: Math.max(rect.width / (endCol - startCol), 1),
    };

    const deltaColsAt = (clientX: number) =>
      Math.round(
        (clientX - dragRef.current!.startX) / dragRef.current!.cellWidth,
      );

    const handlePointerMove = (ev: PointerEvent) => {
      if (!dragRef.current) return;
      setDeltaCols(deltaColsAt(ev.clientX));
    };

    const handlePointerUp = (ev: PointerEvent) => {
      document.removeEventListener("pointermove", handlePointerMove);
      document.removeEventListener("pointerup", handlePointerUp);
      document.body.style.cursor = "";
      document.body.style.userSelect = "";
      const current = dragRef.current;
      if (!current) return;
      const finalDelta = Math.max(
        1 - startCol,
        Math.min(deltaColsAt(ev.clientX), grid.cellCount + 1 - endCol),
      );
      dragRef.current = null;
      setDeltaCols(0);

      if (Math.abs(ev.clientX - current.startX) < DRAG_THRESHOLD) {
        onSelect(era.id);
        return;
      }
      if (finalDelta !== 0) onDragEnd(era.id, startCol, finalDelta);
    };

    document.body.style.cursor = "grabbing";
    document.body.style.userSelect = "none";
    document.addEventListener("pointermove", handlePointerMove);
    document.addEventListener("pointerup", handlePointerUp);
  };

  return (
    <div
      className="grid"
      style={{ gridTemplateColumns: gridTemplate, height: ERA_ROW_HEIGHT }}
      data-era-id={era.id}
    >
      <div
        role="button"
        tabIndex={0}
        aria-label={`Era ${era.name}`}
        title="Drag to move this era and its events. Click to edit."
        className={`eyebrow my-1 flex min-w-0 items-center rounded-md border-l-[3px] px-2 text-foreground select-none focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring ${
          deltaCols !== 0 ? "cursor-grabbing" : "cursor-grab"
        }`}
        style={{
          gridColumn: `${displayStartCol} / ${displayEndCol}`,
          backgroundColor: `color-mix(in oklch, ${era.color} 14%, var(--card))`,
          borderLeftColor: era.color,
        }}
        data-gantt-item
        onPointerDown={handlePointerDown}
        onKeyDown={(e) => {
          if (e.key === "Enter" || e.key === " ") {
            e.preventDefault();
            onSelect(era.id);
          }
        }}
      >
        <span className="pointer-events-none truncate">{era.name}</span>
      </div>
    </div>
  );
}
