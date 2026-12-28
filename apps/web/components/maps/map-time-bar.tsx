"use client";

import { useEffect, useRef, useState, type CSSProperties } from "react";
import { Pause, Play, StepBack, StepForward } from "lucide-react";
import { Button } from "@loreum/ui/button";
import { Slider } from "@loreum/ui/slider";
import type { GalaxyCalendar, GalaxyEra, MapEvent } from "@loreum/types";
import { eraAt } from "@/lib/galaxy/time";
import { formatMapTime } from "@/lib/maps/time";
import { nearestStop, sliderTime, steppedTime } from "@/lib/story-steps";
import { cn } from "@/lib/utils";

/** How long playing takes to cross the whole range, in seconds. */
const PLAY_SECONDS = 40;
/** A frame after a long pause advances play by at most this much. */
const MAX_FRAME_SECONDS = 0.1;

function percentOf(range: { start: number; end: number }, at: number): number {
  const span = range.end - range.start;
  if (span <= 0) return 0;
  const clamped = Math.min(range.end, Math.max(range.start, at));
  return Number((((clamped - range.start) / span) * 100).toFixed(3));
}

export interface MapTimeBarProps {
  range: { start: number; end: number } | null;
  steps: { small: number; large: number };
  calendar: GalaxyCalendar;
  eras: GalaxyEra[];
  /** Events drawn as ticks on the track. */
  events: MapEvent[];
  at: number;
  onAt: (at: number) => void;
}

/**
 * The map's story time: play and step controls, the time and its era, and a
 * slider over era bands and event ticks, like the relationship map's.
 */
export function MapTimeBar({
  range,
  steps,
  calendar,
  eras,
  events,
  at,
  onAt,
}: MapTimeBarProps) {
  const [playing, setPlaying] = useState(false);
  // The play loop reads the latest time without restarting on every frame.
  const latest = useRef({ at, onAt, range });
  useEffect(() => {
    latest.current = { at, onAt, range };
  });

  useEffect(() => {
    if (!playing) return;
    let frame = 0;
    let last: number | null = null;
    const advance = (now: number) => {
      const { at: current, onAt: set, range: span } = latest.current;
      if (!span) return;
      if (last !== null) {
        const seconds = Math.min(MAX_FRAME_SECONDS, (now - last) / 1000);
        const next =
          current + ((span.end - span.start) / PLAY_SECONDS) * seconds;
        if (next >= span.end) {
          set(span.end);
          setPlaying(false);
          return;
        }
        set(next);
      }
      last = now;
      frame = requestAnimationFrame(advance);
    };
    frame = requestAnimationFrame(advance);
    return () => cancelAnimationFrame(frame);
  }, [playing]);

  const step = (direction: 1 | -1) => {
    if (!range) return;
    const next =
      steppedTime(
        at,
        direction,
        { step: steps.small, large: false },
        calendar,
      ) ?? at + direction * steps.small;
    onAt(Math.min(range.end, Math.max(range.start, next)));
  };
  const timeText = (value: number) =>
    calendar.timelineCalendar
      ? sliderTime(value, steps.small, calendar)
      : formatMapTime(value, calendar);

  const era = range ? eraAt(eras, at) : null;
  const shownEras = range
    ? eras.filter((e) => e.end > range.start && e.start < range.end)
    : [];
  const shownEvents = range
    ? events.filter((e) => e.start >= range.start && e.start <= range.end)
    : [];

  return (
    <section
      aria-label="Story time"
      className="flex flex-wrap items-center gap-x-3 gap-y-1 border-t bg-card px-4 py-2"
    >
      <div className="flex shrink-0 items-center gap-1">
        <Button
          variant="ghost"
          size="icon"
          aria-label="Step back"
          disabled={range === null}
          onClick={() => step(-1)}
        >
          <StepBack />
        </Button>
        <Button
          variant="outline"
          size="icon"
          className="rounded-full"
          aria-label={playing ? "Pause" : "Play"}
          disabled={range === null}
          onClick={() => {
            if (!playing && range && at >= range.end) onAt(range.start);
            setPlaying((p) => !p);
          }}
        >
          {playing ? <Pause /> : <Play />}
        </Button>
        <Button
          variant="ghost"
          size="icon"
          aria-label="Step forward"
          disabled={range === null}
          onClick={() => step(1)}
        >
          <StepForward />
        </Button>
      </div>
      {/* One line each, so the bar keeps its height while the date changes;
          a taller bar would shrink the map and make it refit at every step. */}
      <div className="w-40 shrink-0">
        {range ? (
          <>
            <p className="truncate font-display text-xl leading-none font-semibold whitespace-nowrap tabular-nums">
              {timeText(at)}
            </p>
            <p className="mt-1 truncate text-xs text-muted-foreground">
              {era ? era.name : "Between eras"}
            </p>
          </>
        ) : (
          <p className="text-sm text-muted-foreground">No timeline yet</p>
        )}
      </div>
      <div className="relative h-11 min-w-48 flex-1">
        <div
          aria-hidden
          className="pointer-events-none absolute inset-x-1.5 top-0.5 h-2.5"
        >
          {range &&
            shownEvents.map((event) => (
              <span
                key={event.id}
                data-event-tick={event.name}
                style={{ left: `${percentOf(range, event.start)}%` }}
                className={cn(
                  "absolute w-0.5 -translate-x-px rounded-full",
                  event.significance === "critical"
                    ? "top-0 h-2.5 bg-signal"
                    : "top-1 h-1.5 bg-muted-foreground/60",
                )}
              />
            ))}
        </div>
        <Slider
          value={at}
          min={range?.start ?? 0}
          max={range?.end ?? 1}
          step={steps.small}
          largeStep={steps.large}
          disabled={range === null}
          onValueChange={(value, { reason }) => {
            if (typeof value !== "number" || !range) return;
            // Months have uneven lengths, so keys move to the next one.
            const move = value - at;
            const large = Math.abs(move) > steps.small * 1.5;
            const next =
              (reason === "keyboard"
                ? steppedTime(
                    at,
                    move < 0 ? -1 : 1,
                    { step: steps.small, large },
                    calendar,
                  )
                : null) ?? nearestStop(value, steps.small, calendar);
            onAt(Math.min(range.end, Math.max(range.start, next)));
          }}
          thumbProps={{
            "aria-label": "Story time",
            getAriaValueText: (_formatted, value) => timeText(value),
          }}
          className="absolute inset-x-0 top-3 py-1.5"
        />
        <div
          aria-hidden
          className="pointer-events-none absolute inset-x-1.5 top-7 h-4"
        >
          {range &&
            shownEras.map((band) => {
              const left = percentOf(range, band.start);
              const width = Number(
                (percentOf(range, band.end) - left).toFixed(3),
              );
              return (
                <span
                  key={band.id}
                  data-era-band={band.name}
                  style={
                    {
                      left: `${left}%`,
                      width: `${width}%`,
                      "--era": band.color ?? "var(--muted-foreground)",
                    } as CSSProperties
                  }
                  className={cn(
                    "absolute inset-y-0 overflow-hidden rounded-sm border-l-2 border-(--era) pl-1.5 text-[10.5px] leading-4 text-ellipsis whitespace-nowrap before:content-[attr(data-era-band)]",
                    band.id === era?.id
                      ? "bg-[color-mix(in_oklch,var(--era)_42%,transparent)] text-foreground"
                      : "bg-[color-mix(in_oklch,var(--era)_26%,transparent)] text-muted-foreground",
                  )}
                />
              );
            })}
        </div>
      </div>
    </section>
  );
}
