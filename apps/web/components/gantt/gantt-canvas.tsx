"use client";

import { useRef, useEffect, useState } from "react";
import { Plus } from "lucide-react";
import type { DragMode, GanttRow, GridConfig, HeaderCell } from "./gantt-types";
import { GanttTimeAxis } from "./gantt-time-axis";
import { GanttBar } from "./gantt-bar";
import { GanttEraBar } from "./gantt-era-bar";
import { pointToValue, ROW_HEIGHT, valueToFraction } from "./gantt-utils";

interface GanttCanvasProps {
  rows: GanttRow[];
  grid: GridConfig;
  gridTemplate: string;
  /**
   * Width of the chart in pixels when its columns have fixed widths and
   * scroll; undefined when they stretch to fill the view.
   */
  contentWidth?: number;
  headerRows: HeaderCell[][];
  snapEnabled: boolean;
  selectedId: string | null;
  onSelect: (id: string) => void;
  onEventDragEnd: (
    eventId: string,
    mode: DragMode,
    deltaCols: number,
    fromCol: number,
  ) => void;
  onEraSelect: (eraId: string) => void;
  onEraDragEnd: (eraId: string, startCol: number, deltaCols: number) => void;
  /**
   * Click on empty chart space: create an event starting at `value`. `eraId`
   * is the era of the row clicked, if it belongs to one.
   */
  onCreateAt?: (value: number, eraId?: string) => void;
  /** Formats a timeline value for the hover guide, e.g. "Year 35421". */
  formatValue: (value: number) => string;
  scrollTop: number;
  onScroll: (scrollTop: number) => void;
}

export function GanttCanvas({
  rows,
  grid,
  gridTemplate,
  contentWidth,
  headerRows,
  snapEnabled,
  selectedId,
  onSelect,
  onEventDragEnd,
  onEraSelect,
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
    const target = e.target as HTMLElement;
    if (!el || target.closest("[data-gantt-item]")) return null;
    const rect = el.getBoundingClientRect();
    const fraction = (e.clientX - rect.left) / rect.width;
    if (fraction < 0 || fraction > 1) return null;
    const value = pointToValue(fraction, grid, snapEnabled);
    // Draw the guide where the event would start, not under the cursor.
    const x = valueToFraction(value, grid) * rect.width;
    const eraId =
      target.closest<HTMLElement>("[data-era-id]")?.dataset.eraId || undefined;
    return { x, value, eraId };
  };

  return (
    <div
      className="h-full min-w-0 flex-1 overflow-auto"
      ref={scrollRef}
      onScroll={handleScroll}
    >
      <div className="flex min-h-full flex-col" style={{ width: contentWidth }}>
        <GanttTimeAxis headerRows={headerRows} gridTemplate={gridTemplate} />

        <div
          ref={rowsRef}
          className={`relative flex flex-1 flex-col ${onCreateAt ? "cursor-crosshair" : ""}`}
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
                  if (point) onCreateAt(point.value, point.eraId);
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
                  onSelect={onEraSelect}
                  onDragEnd={onEraDragEnd}
                />
              );
            }

            return (
              <GanttBar
                key={`event-${row.event.id}`}
                event={row.event}
                grid={grid}
                gridTemplate={gridTemplate}
                isSelected={selectedId === row.event.id}
                onSelect={onSelect}
                onDragEnd={onEventDragEnd}
              />
            );
          })}

          {onCreateAt && (
            // An empty row to add events on, so there is always open space
            // to click even when the rows fill the chart.
            <div
              className="flex shrink-0 items-center border-t border-dashed px-3 text-xs text-muted-foreground"
              style={{ height: ROW_HEIGHT }}
            >
              <span className="pointer-events-none sticky left-3 flex items-center gap-1.5">
                <Plus className="size-3.5" />
                Click a date to add an event
              </span>
            </div>
          )}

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
