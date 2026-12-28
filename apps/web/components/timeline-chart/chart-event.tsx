"use client";

import { cn } from "@/lib/utils";
import type { ChartEvent, EventBox } from "@/lib/timeline-chart/layout";

interface ChartEventItemProps {
  event: ChartEvent;
  box: EventBox;
  /** Top of the event's lane, in pixels. */
  top: number;
  color: string;
  selected: boolean;
  /** Drawn faintly when a search doesn't match it. */
  dimmed: boolean;
  editable: boolean;
  onOpen: (eventId: string) => void;
}

const MARKER_SIZE: Record<ChartEvent["significance"], string> = {
  minor: "size-[9px]",
  moderate: "size-3",
  major: "size-3",
  critical: "size-3.5",
};

/**
 * One event on the chart: a diamond for a point or a bar for a span, with
 * its name and dates. A bar fades out where the event's dates are uncertain. The chart reads `data-event-id` and `data-handle` from
 * pointer targets: the body moves the event, and a span's edges change its
 * start or end. A selected point shows an end handle that drags it into a
 * span.
 */
export function ChartEventItem({
  event,
  box,
  top,
  color,
  selected,
  dimmed,
  editable,
  onOpen,
}: ChartEventItemProps) {
  const isSpan = event.placement.end !== null;
  const isBar = isSpan || box.barWidth > 0;
  const fade =
    box.fadeStart || box.fadeEnd
      ? `linear-gradient(to right, transparent, black ${box.fadeStart}px, black calc(100% - ${box.fadeEnd}px), transparent)`
      : undefined;
  const filled =
    event.significance === "major" || event.significance === "critical";
  const label = (
    <>
      <span
        className={cn(
          "relative text-[12.5px] font-medium text-foreground group-hover/event:underline group-hover/event:underline-offset-3",
          selected && "text-signal-text",
        )}
      >
        {event.name}
      </span>
      <span className="relative font-mono text-[10.5px] text-muted-foreground">
        {event.dateText}
      </span>
    </>
  );

  return (
    <div
      role="button"
      tabIndex={-1}
      aria-label={`${event.name}, ${event.dateText}`}
      aria-pressed={selected}
      data-event-id={event.id}
      data-handle="move"
      onKeyDown={(e) => {
        if (e.key === "Enter" || e.key === " ") {
          e.preventDefault();
          onOpen(event.id);
        }
      }}
      className={cn(
        "group/event absolute flex h-[26px] items-center gap-[7px] whitespace-nowrap",
        editable ? "cursor-grab active:cursor-grabbing" : "cursor-pointer",
        dimmed && "opacity-25",
      )}
      style={{
        left: isBar ? box.barX : box.barX - 7,
        top: top + 4,
        color,
        paddingLeft: isBar && box.labelInside ? 10 : undefined,
      }}
    >
      {isBar ? (
        <>
          <span
            aria-hidden
            className={cn(
              "absolute top-0.5 left-0 h-[22px] rounded-md border-[1.5px] border-current",
              selected && "outline-2 outline-offset-2 outline-signal",
            )}
            style={{
              width: box.barWidth,
              backgroundColor: `color-mix(in oklch, ${color} 20%, var(--card))`,
              maskImage: fade,
            }}
          />
          {!box.labelInside && (
            <span aria-hidden style={{ width: box.barWidth + 1 }} />
          )}
          {label}
          {editable && !isSpan && selected && (
            <span
              data-handle="end"
              aria-hidden
              title="Drag right to make a span"
              className="absolute top-0 h-full w-2.5 cursor-ew-resize"
              style={{ left: box.barWidth - 6 }}
            >
              <EdgeGrip visible />
            </span>
          )}
          {editable && isSpan && (
            <>
              <span
                data-handle="start"
                aria-hidden
                title="Drag to change the start"
                className="absolute top-0 left-[-4px] h-full w-2.5 cursor-ew-resize"
              >
                <EdgeGrip visible={selected} />
              </span>
              <span
                data-handle="end"
                aria-hidden
                title="Drag to change the end"
                className="absolute top-0 h-full w-2.5 cursor-ew-resize"
                style={{ left: box.barWidth - 6 }}
              >
                <EdgeGrip visible={selected} />
              </span>
            </>
          )}
        </>
      ) : (
        <>
          <span
            aria-hidden
            className={cn(
              "shrink-0 rotate-45 rounded-[2px] border-2 border-current bg-background",
              MARKER_SIZE[event.significance],
              filled && "bg-current",
              event.significance === "critical" &&
                "shadow-[0_0_0_3px_color-mix(in_oklch,currentColor_25%,transparent)]",
              selected && "outline-2 outline-offset-2 outline-signal",
            )}
          />
          {editable && selected && (
            <span
              data-handle="end"
              aria-hidden
              title="Drag right to make a span"
              className="-mx-1 flex h-full w-3 shrink-0 cursor-ew-resize items-center justify-center"
            >
              <span className="h-3.5 w-1.5 rounded-full border border-signal bg-background" />
            </span>
          )}
          {label}
        </>
      )}
    </div>
  );
}

function EdgeGrip({ visible }: { visible: boolean }) {
  return (
    <span
      className={cn(
        "absolute top-1/2 left-1/2 h-3.5 w-1.5 -translate-1/2 rounded-full border border-signal bg-background transition-opacity",
        visible ? "opacity-100" : "opacity-0 group-hover/event:opacity-100",
      )}
    />
  );
}
