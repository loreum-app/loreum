"use client";

import { useRef, useState } from "react";
import type { Significance } from "@loreum/types";
import { cn } from "@/lib/utils";
import type { Range } from "@/lib/timeline-chart/calendar";
import { minimumSpan, type View } from "@/lib/timeline-chart/view";
import type { ChartCalendar } from "@/lib/timeline-chart/calendar";

interface OverviewStripProps {
  domain: Range;
  view: View;
  calendar: ChartCalendar;
  eras: { id: string; name: string; color: string; range: Range }[];
  events: { id: string; start: number; significance: Significance }[];
  onViewChange: (view: View) => void;
}

type Grip = "window" | "left" | "right";

/**
 * The whole timeline in one strip, with the visible window drawn on it. You
 * can drag the window to move through time, drag its edges to zoom, or press
 * elsewhere on the strip to center the window there.
 */
export function OverviewStrip({
  domain,
  view,
  calendar,
  eras,
  events,
  onViewChange,
}: OverviewStripProps) {
  const stripRef = useRef<HTMLDivElement>(null);
  const [drag, setDrag] = useState<{
    grip: Grip;
    x: number;
    view: View;
  } | null>(null);

  const span = domain.end - domain.start;
  const percent = (value: number) => ((value - domain.start) / span) * 100;
  const left = Math.max(percent(view.start), 0);
  const right = Math.min(percent(view.end), 100);

  const valuePerPixel = () => span / (stripRef.current?.clientWidth || 1);

  const handlePointerDown = (event: React.PointerEvent<HTMLDivElement>) => {
    const strip = stripRef.current;
    if (!strip || event.button !== 0) return;
    const grip = ((event.target as HTMLElement).dataset.grip ??
      null) as Grip | null;
    let start = view;
    if (!grip) {
      const rect = strip.getBoundingClientRect();
      const at =
        domain.start + ((event.clientX - rect.left) / rect.width) * span;
      const width = view.end - view.start;
      start = { start: at - width / 2, end: at + width / 2 };
      onViewChange(start);
    }
    strip.setPointerCapture(event.pointerId);
    setDrag({ grip: grip ?? "window", x: event.clientX, view: start });
  };

  const handlePointerMove = (event: React.PointerEvent<HTMLDivElement>) => {
    if (!drag) return;
    const distance = (event.clientX - drag.x) * valuePerPixel();
    const { start, end } = drag.view;
    const narrowest = minimumSpan(calendar);
    if (drag.grip === "left") {
      onViewChange({ start: Math.min(start + distance, end - narrowest), end });
    } else if (drag.grip === "right") {
      onViewChange({ start, end: Math.max(end + distance, start + narrowest) });
    } else {
      onViewChange({ start: start + distance, end: end + distance });
    }
  };

  const endDrag = () => setDrag(null);

  return (
    <div
      ref={stripRef}
      role="group"
      aria-label="Overview. Drag the highlighted window to move through the timeline, or its edges to zoom."
      className="relative h-10 cursor-pointer touch-none overflow-hidden rounded-md bg-muted select-none"
      onPointerDown={handlePointerDown}
      onPointerMove={handlePointerMove}
      onPointerUp={endDrag}
      onPointerCancel={endDrag}
    >
      {eras.map((era) => (
        <div
          key={era.id}
          className="pointer-events-none absolute inset-y-0"
          style={{
            left: `${percent(era.range.start)}%`,
            width: `${percent(era.range.end) - percent(era.range.start)}%`,
          }}
        >
          <div
            className="absolute inset-0 opacity-25"
            style={{ backgroundColor: era.color }}
          />
          <span className="absolute top-1 left-1.5 right-0 truncate font-mono text-[10px] tracking-wider text-foreground uppercase">
            {era.name}
          </span>
        </div>
      ))}
      {events.map((event) => (
        <div
          key={event.id}
          aria-hidden
          className={cn(
            "pointer-events-none absolute bottom-1 w-0.5 -translate-x-1/2 rounded-full bg-foreground",
            event.significance === "critical"
              ? "h-4 opacity-85"
              : "h-2.5 opacity-55",
          )}
          style={{ left: `${percent(event.start)}%` }}
        />
      ))}
      <div
        data-grip="window"
        className={cn(
          "absolute inset-y-0 rounded-md border-2 border-signal bg-signal/10",
          drag ? "cursor-grabbing" : "cursor-grab",
        )}
        style={{ left: `${left}%`, width: `max(${right - left}%, 8px)` }}
      >
        <div
          data-grip="left"
          className="absolute inset-y-0 -left-1.5 w-2.5 cursor-ew-resize"
        />
        <div
          data-grip="right"
          className="absolute inset-y-0 -right-1.5 w-2.5 cursor-ew-resize"
        />
      </div>
    </div>
  );
}
