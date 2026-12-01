"use client";

import { useRef, useEffect, useState } from "react";
import { Plus } from "lucide-react";
import type { GanttRow, GridConfig, HeaderCell } from "./gantt-types";
import { GanttTimeAxis } from "./gantt-time-axis";
import { GanttBar } from "./gantt-bar";
import { GanttEraBar } from "./gantt-era-bar";
import { pointToValue } from "./gantt-utils";

interface GanttCanvasProps {
  rows: GanttRow[];
  grid: GridConfig;
  gridTemplate: string;
  headerRows: HeaderCell[][];
  snapEnabled: boolean;
  selectedId: string | null;
  onSelect: (id: string) => void;
  onEventDragEnd: (eventId: string, newStart: number, newEnd: number) => void;
  onEraDragEnd: (eraId: string, delta: number) => void;
  /** Click on empty chart space: create an event starting at `value`. */
  onCreateAt?: (value: number) => void;
  /** Formats a timeline value for the hover guide, e.g. "Year 35421". */
  formatValue: (value: number) => string;
  scrollTop: number;
  onScroll: (scrollTop: number) => void;
}

export function GanttCanvas({
  rows,
  grid,
  gridTemplate,
  headerRows,
  snapEnabled,
  selectedId,
  onSelect,
  onEventDragEnd,
  onEraDragEnd,
  onCreateAt,
  formatValue,
  scrollTop,
  onScroll,
}: GanttCanvasProps) {
  const scrollRef = useRef<HTMLDivElement>(null);
  const rowsRef = useRef<HTMLDivElement>(null);
  const isSyncing = useRef(false);
  // Where a press on empty chart space began. Bars stop pointerdown from
  // reaching the rows area, so a bar drag that ends over empty space leaves
  // this null and its click is not taken as click-to-add.
  const pressX = useRef<number | null>(null);
  // Hover guide for click-to-add: x offset within the rows area, and the
  // timeline value a click there would use. Null over bars or outside.
  const [guide, setGuide] = useState<{ x: number; value: number } | null>(null);

  useEffect(() => {
    if (scrollRef.current && !isSyncing.current) {
      isSyncing.current = true;
      scrollRef.current.scrollTop = scrollTop;
      requestAnimationFrame(() => {
        isSyncing.current = false;
      });
    }
  }, [scrollTop]);

  const handleScroll = () => {
    if (isSyncing.current) return;
    if (scrollRef.current) onScroll(scrollRef.current.scrollTop);
  };

  const pointAt = (e: React.PointerEvent | React.MouseEvent) => {
    const el = rowsRef.current;
    if (!el || (e.target as HTMLElement).closest("[data-gantt-item]"))
      return null;
    const rect = el.getBoundingClientRect();
    const fraction = (e.clientX - rect.left) / rect.width;
    if (fraction < 0 || fraction > 1) return null;
    const value = pointToValue(fraction, grid, snapEnabled);
    // Draw the guide where the event would start, not under the cursor.
    const x =
      ((value - grid.rangeStart) / (grid.rangeEnd - grid.rangeStart)) *
      rect.width;
    return { x, value };
  };

  return (
    <div
      className="h-full overflow-auto"
      ref={scrollRef}
      onScroll={handleScroll}
    >
      <div className="flex min-h-full flex-col">
        <GanttTimeAxis headerRows={headerRows} gridTemplate={gridTemplate} />

        <div
          ref={rowsRef}
          className={`relative flex-1 ${onCreateAt ? "cursor-crosshair" : ""}`}
          onPointerMove={onCreateAt ? (e) => setGuide(pointAt(e)) : undefined}
          onPointerLeave={() => setGuide(null)}
          onPointerDown={(e) => {
            pressX.current = e.clientX;
          }}
          onClick={
            onCreateAt
              ? (e) => {
                  const start = pressX.current;
                  pressX.current = null;
                  // Ignore drags (e.g. text selection or a scroll gesture).
                  if (start === null || Math.abs(e.clientX - start) > 4) return;
                  const point = pointAt(e);
                  if (point) onCreateAt(point.value);
                }
              : undefined
          }
        >
          {rows.map((row) => {
            if (row.type === "era") {
              return (
                <GanttEraBar
                  key={`era-${row.era.id}`}
                  era={row.era}
                  grid={grid}
                  gridTemplate={gridTemplate}
                  snapEnabled={snapEnabled}
                  onEraDragEnd={onEraDragEnd}
                />
              );
            }

            return (
              <GanttBar
                key={`event-${row.event.id}`}
                event={row.event}
                grid={grid}
                gridTemplate={gridTemplate}
                snapEnabled={snapEnabled}
                isSelected={selectedId === row.event.id}
                onSelect={onSelect}
                onDragEnd={onEventDragEnd}
              />
            );
          })}

          {guide && (
            <div
              aria-hidden
              className="pointer-events-none absolute inset-y-0 w-px bg-signal/70"
              style={{ left: guide.x }}
            >
              <span className="absolute left-1.5 top-1.5 flex items-center gap-1 whitespace-nowrap rounded-md border bg-popover px-1.5 py-0.5 font-mono text-[11px] text-popover-foreground shadow-sm">
                <Plus className="size-3" />
                {formatValue(guide.value)}
              </span>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
