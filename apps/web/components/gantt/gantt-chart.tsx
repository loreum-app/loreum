"use client";

import { useState, useRef, useEffect } from "react";
import { Button } from "@loreum/ui/button";
import {
  ZoomIn,
  ZoomOut,
  Maximize2,
  Magnet,
  PanelLeftClose,
  PanelLeftOpen,
} from "lucide-react";
import type {
  DragMode,
  ColumnShift,
  GanttEvent,
  GanttEra,
  GanttRow,
  GridConfig,
  HeaderCell,
  TimelineRange,
} from "./gantt-types";
import {
  ZOOM_LEVELS,
  buildRows,
  computeFitLevel,
  computeGrid,
  columnShift,
  formatDisplayDate,
  gridContentWidth,
  gridTemplateColumns,
  generateHeaders,
} from "./gantt-utils";
import { GanttDivider } from "./gantt-divider";
import { GanttTable } from "./gantt-table";
import { GanttCanvas } from "./gantt-canvas";

interface GanttChartProps {
  events: GanttEvent[];
  eras: GanttEra[];
  range: TimelineRange;
  onEventClick?: (eventId: string) => void;
  /** A bar moved, or one of its edges, by `shift`. */
  onEventMoved?: (eventId: string, mode: DragMode, shift: ColumnShift) => void;
  onEventRenamed?: (eventId: string, name: string) => void;
  onEraClick?: (eraId: string) => void;
  onEraMoved?: (eraId: string, shift: ColumnShift) => void;
  /**
   * Click on empty chart space; `value` is in the range's units and `eraId`
   * is the era of the row clicked, if any.
   */
  onCreateAt?: (value: number, eraId?: string) => void;
  /** The table's "Add event" row, which has no date to start from. */
  onAddEvent?: () => void;
}

const MIN_TABLE_WIDTH = 0;
const MAX_TABLE_WIDTH = 500;

export function GanttChart({
  events,
  eras,
  range,
  onEventClick,
  onEventMoved,
  onEventRenamed,
  onEraClick,
  onEraMoved,
  onCreateAt,
  onAddEvent,
}: GanttChartProps) {
  const outerRef = useRef<HTMLDivElement>(null);
  const [measuredWidth, setMeasuredWidth] = useState(0);
  const [tableWidth, setTableWidth] = useState(0);
  const [tableExpanded, setTableExpanded] = useState(false);
  const [zoomLevel, setZoomLevel] = useState<number | null>(null);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [snapEnabled, setSnapEnabled] = useState(true);
  const [scrollTop, setScrollTop] = useState(0);

  // Measure the outer wrapper — sized by page layout, never by canvas content
  useEffect(() => {
    const el = outerRef.current;
    if (!el) return;
    const measure = () => setMeasuredWidth(el.clientWidth);
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  // Derived data
  const rows: GanttRow[] = buildRows(events, eras);
  const canvasWidth = measuredWidth - (tableExpanded ? tableWidth : 0);
  const fitLevel = computeFitLevel(events, eras, canvasWidth, range);
  const currentZoom = zoomLevel ?? fitLevel;
  const grid: GridConfig = computeGrid(currentZoom, range);
  const gridTemplate = gridTemplateColumns(grid, currentZoom, canvasWidth);
  const contentWidth = gridContentWidth(grid, currentZoom, canvasWidth);
  const headerRows: HeaderCell[][] = generateHeaders(currentZoom, grid, range);

  // Handlers
  const handleZoomIn = () =>
    setZoomLevel(Math.min((zoomLevel ?? fitLevel) + 1, ZOOM_LEVELS.length - 1));
  const handleZoomOut = () =>
    setZoomLevel(Math.max((zoomLevel ?? fitLevel) - 1, 0));
  const handleFit = () => setZoomLevel(fitLevel);

  const handleSelect = (eventId: string) => {
    setSelectedId(eventId);
    onEventClick?.(eventId);
  };

  const handleEventDragEnd = (
    eventId: string,
    mode: DragMode,
    deltaCols: number,
    fromCol: number,
  ) => {
    onEventMoved?.(
      eventId,
      mode,
      columnShift(deltaCols, fromCol, currentZoom, grid, range.mode),
    );
  };

  const handleEraDragEnd = (
    eraId: string,
    startCol: number,
    deltaCols: number,
  ) => {
    onEraMoved?.(
      eraId,
      columnShift(deltaCols, startCol, currentZoom, grid, range.mode),
    );
  };

  const handleEraSelect = (eraId: string) => onEraClick?.(eraId);

  const handleNameChange = (eventId: string, name: string) => {
    onEventRenamed?.(eventId, name);
  };

  const handleDividerDrag = (deltaX: number) => {
    setTableWidth((w) =>
      Math.max(MIN_TABLE_WIDTH, Math.min(MAX_TABLE_WIDTH, w + deltaX)),
    );
  };

  const toggleTable = () => {
    if (tableExpanded) {
      setTableExpanded(false);
    } else {
      setTableExpanded(true);
      if (tableWidth < 300) setTableWidth(360);
    }
  };

  return (
    <div ref={outerRef}>
      <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-1">
          <Button
            size="icon-sm"
            variant={tableExpanded ? "secondary" : "ghost"}
            onClick={toggleTable}
            aria-pressed={tableExpanded}
            aria-label={tableExpanded ? "Hide event table" : "Show event table"}
            title={tableExpanded ? "Hide event table" : "Show event table"}
          >
            {tableExpanded ? <PanelLeftClose /> : <PanelLeftOpen />}
          </Button>
          <Button
            size="icon-sm"
            variant={snapEnabled ? "secondary" : "ghost"}
            onClick={() => setSnapEnabled(!snapEnabled)}
            aria-pressed={snapEnabled}
            aria-label="Snap new events to the grid"
            title={
              snapEnabled
                ? "New events start on a grid line"
                : "New events start where you click"
            }
          >
            <Magnet />
          </Button>
          {onCreateAt && (
            <p className="ml-2 hidden text-xs text-muted-foreground md:block">
              Click empty space to add an event. Drag a bar to move it, or its
              edges to change its dates.
            </p>
          )}
        </div>
        <div className="flex items-center gap-1">
          <Button
            size="icon-sm"
            variant="ghost"
            onClick={handleZoomOut}
            disabled={currentZoom === 0}
            aria-label="Zoom out"
            title="Zoom out"
          >
            <ZoomOut />
          </Button>
          <Button
            size="icon-sm"
            variant="ghost"
            onClick={handleFit}
            aria-label="Fit to view"
            title="Fit to view"
          >
            <Maximize2 />
          </Button>
          <Button
            size="icon-sm"
            variant="ghost"
            onClick={handleZoomIn}
            disabled={currentZoom === ZOOM_LEVELS.length - 1}
            aria-label="Zoom in"
            title="Zoom in"
          >
            <ZoomIn />
          </Button>
        </div>
      </div>

      <div
        className="flex overflow-hidden rounded-xl border bg-card"
        style={{ height: 550, width: measuredWidth || "100%" }}
      >
        {tableExpanded && (
          <>
            <div style={{ width: tableWidth, minWidth: tableWidth }}>
              <GanttTable
                rows={rows}
                headerRows={headerRows.length}
                grid={grid}
                zoomIndex={currentZoom}
                selectedId={selectedId}
                onSelect={handleSelect}
                onEraSelect={handleEraSelect}
                onNameChange={handleNameChange}
                onAddEvent={onAddEvent}
                scrollTop={scrollTop}
                onScroll={setScrollTop}
              />
            </div>
            <GanttDivider onDrag={handleDividerDrag} />
          </>
        )}

        <GanttCanvas
          rows={rows}
          grid={grid}
          gridTemplate={gridTemplate}
          contentWidth={contentWidth}
          headerRows={headerRows}
          snapEnabled={snapEnabled}
          selectedId={selectedId}
          onSelect={handleSelect}
          onEventDragEnd={handleEventDragEnd}
          onEraSelect={handleEraSelect}
          onEraDragEnd={handleEraDragEnd}
          onCreateAt={onCreateAt}
          formatValue={(value) => formatDisplayDate(value, range)}
          scrollTop={scrollTop}
          onScroll={setScrollTop}
        />
      </div>
    </div>
  );
}
