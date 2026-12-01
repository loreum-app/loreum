"use client";

import { useState, useRef, useEffect } from "react";
import { Plus } from "lucide-react";
import { Input } from "@loreum/ui/input";
import type { GanttRow, GridConfig } from "./gantt-types";
import {
  ROW_HEIGHT,
  ERA_ROW_HEIGHT,
  SCALE_ROW_HEIGHT,
  SIGNIFICANCE_COLORS,
  formatDuration,
  valueToCol,
} from "./gantt-utils";

interface GanttTableProps {
  rows: GanttRow[];
  headerRows: number;
  grid: GridConfig;
  zoomIndex: number;
  selectedId: string | null;
  onSelect: (id: string) => void;
  onEraSelect: (eraId: string) => void;
  onNameChange: (eventId: string, name: string) => void;
  onAddEvent?: () => void;
  scrollTop: number;
  onScroll: (scrollTop: number) => void;
}

export function GanttTable({
  rows,
  headerRows,
  grid,
  zoomIndex,
  selectedId,
  onSelect,
  onEraSelect,
  onNameChange,
  onAddEvent,
  scrollTop,
  onScroll,
}: GanttTableProps) {
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editValue, setEditValue] = useState("");
  const scrollRef = useRef<HTMLDivElement>(null);
  const isSyncing = useRef(false);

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

  const startEditing = (eventId: string, currentName: string) => {
    setEditingId(eventId);
    setEditValue(currentName);
  };

  const commitEdit = () => {
    if (editingId && editValue.trim())
      onNameChange(editingId, editValue.trim());
    setEditingId(null);
  };

  return (
    <div className="flex h-full flex-col border-r">
      <div
        className="sticky top-0 z-10 grid grid-cols-[1fr_80px] border-b bg-card"
        style={{ height: headerRows * SCALE_ROW_HEIGHT }}
      >
        <div className="eyebrow flex items-end px-3 pb-1.5 text-muted-foreground">
          Event
        </div>
        <div className="eyebrow flex items-end px-2 pb-1.5 text-muted-foreground">
          Length
        </div>
      </div>

      <div
        ref={scrollRef}
        className="flex-1 overflow-x-hidden overflow-y-auto"
        onScroll={handleScroll}
      >
        {rows.map((row) => {
          if (row.type === "era") {
            return (
              <button
                type="button"
                key={`era-${row.era.id}`}
                className="eyebrow flex w-full items-center gap-2 truncate border-l-[3px] px-3 text-left text-foreground transition-colors hover:bg-muted/50"
                style={{
                  height: ERA_ROW_HEIGHT,
                  borderLeftColor: row.era.color,
                }}
                onClick={() => onEraSelect(row.era.id)}
              >
                <span className="truncate">{row.era.name}</span>
              </button>
            );
          }

          const { event } = row;
          const isSelected = selectedId === event.id;
          const isEditing = editingId === event.id;

          return (
            <div
              key={`event-${event.id}`}
              className={`grid cursor-pointer grid-cols-[1fr_80px] items-center transition-colors hover:bg-muted/50 ${isSelected ? "bg-accent" : ""}`}
              style={{ height: ROW_HEIGHT }}
              onClick={() => onSelect(event.id)}
            >
              <div className="flex min-w-0 items-center gap-2 px-3">
                <span
                  aria-hidden
                  className="size-1.5 shrink-0 rounded-full"
                  style={{
                    backgroundColor: SIGNIFICANCE_COLORS[event.significance],
                  }}
                />
                {isEditing ? (
                  <Input
                    className="h-6 px-1 py-0 text-xs"
                    value={editValue}
                    onChange={(e) => setEditValue(e.target.value)}
                    onBlur={commitEdit}
                    onClick={(e) => e.stopPropagation()}
                    onKeyDown={(e) => {
                      if (e.key === "Enter") commitEdit();
                      if (e.key === "Escape") setEditingId(null);
                    }}
                    autoFocus
                  />
                ) : (
                  <span
                    className="block truncate text-xs"
                    title="Double-click to rename"
                    onDoubleClick={() => startEditing(event.id, event.name)}
                  >
                    {event.name}
                  </span>
                )}
              </div>
              <div className="truncate px-2 font-mono text-[10px] text-muted-foreground">
                {formatDuration(
                  valueToCol(event.start, grid),
                  valueToCol(event.end, grid),
                  zoomIndex,
                )}
              </div>
            </div>
          );
        })}

        {onAddEvent && (
          <button
            type="button"
            className="flex w-full items-center gap-1.5 border-t border-dashed px-3 text-left text-xs text-muted-foreground transition-colors hover:bg-muted/50 hover:text-foreground"
            style={{ height: ROW_HEIGHT }}
            onClick={onAddEvent}
          >
            <Plus className="size-3.5" />
            Add event
          </button>
        )}
      </div>
    </div>
  );
}
