"use client";

import { useEffect, useId, useRef, useState, type CSSProperties } from "react";
import { Pause, Play, StepBack, StepForward, ZoomIn } from "lucide-react";
import { Input } from "@loreum/ui/input";
import { Label } from "@loreum/ui/label";
import { Button } from "@loreum/ui/button";
import { Slider } from "@loreum/ui/slider";
import type { GalaxyModel } from "@/lib/galaxy/model";
import {
  galaxySteps,
  type GalaxyAction,
  type GalaxyState,
} from "@/lib/galaxy/state";
import { eraAt, eventsAt } from "@/lib/galaxy/time";
import { movedTo, sliderTime } from "@/lib/story-steps";
import { formatEraBound } from "@/lib/timeline-dates";
import { cn } from "@/lib/utils";

export interface GalaxyTimelineProps {
  model: GalaxyModel;
  state: Pick<GalaxyState, "year" | "playing">;
  dispatch: (action: GalaxyAction) => void;
  /** The phone's bar under the header: the readout above a full-width track, band names hidden. */
  compact: boolean;
  /**
   * One row for a short screen: the year, its era, and the slider. A roomy row
   * also has the step and range buttons.
   */
  row?: "roomy" | "tight";
  /**
   * Zooms the slider to a range of the timeline, or back to all of it
   * (null). Without it the slider has no range controls.
   */
  onViewRange?: (range: { start: number; end: number } | null) => void;
  /** Whether the range's From and To are shown. */
  rangeOpen?: boolean;
  onRangeOpenChange?: (open: boolean) => void;
}

/**
 * A frame after a long gap, such as when the page was hidden and the browser
 * paused animation frames, advances play by at most this much, so the year
 * doesn't leap to the end on return.
 */
const MAX_FRAME_SECONDS = 0.1;

/** A position as a share of the range, as a CSS percentage. */
function percentOf(range: { start: number; end: number }, at: number): number {
  const span = range.end - range.start;
  if (span <= 0) return 0;
  const clamped = Math.min(range.end, Math.max(range.start, at));
  // Rounded so float noise such as 28.000000000000004 doesn't reach the style.
  return Number((((clamped - range.start) / span) * 100).toFixed(3));
}

/** Advances the year with `tick` on every animation frame while playing. */
function usePlayLoop(
  playing: boolean,
  dispatch: (action: GalaxyAction) => void,
): void {
  useEffect(() => {
    if (!playing) return;
    let frame = 0;
    // The first frame only sets the clock, so every tick measures between
    // two frame timestamps.
    let last: number | null = null;
    const advance = (now: number) => {
      if (last !== null) {
        const seconds = Math.min(MAX_FRAME_SECONDS, (now - last) / 1000);
        dispatch({ type: "tick", seconds: Number(seconds.toFixed(6)) });
      }
      last = now;
      frame = requestAnimationFrame(advance);
    };
    frame = requestAnimationFrame(advance);
    return () => cancelAnimationFrame(frame);
  }, [playing, dispatch]);
}

/**
 * The story year bar: play and step controls, the year and its era, the
 * slider over era bands and event ticks, and the events at the year. In a
 * world with no timeline range it says so and its controls are disabled.
 */
export function GalaxyTimeline({
  model,
  state,
  dispatch,
  compact,
  row,
  onViewRange,
  rangeOpen = false,
  onRangeOpenChange,
}: GalaxyTimelineProps) {
  const { year, playing } = state;
  const { range, fullRange } = model;
  const slim = row !== undefined;
  const extras = row !== "tight";
  const zoomButton = useRef<HTMLButtonElement>(null);
  const playButton = useRef<HTMLButtonElement>(null);
  const { calendar, eras, events } = model.payload;
  const steps = galaxySteps(model);
  usePlayLoop(playing, dispatch);

  const era = range ? eraAt(eras, year) : null;
  // Half a small step either way, as the details panel's events use.
  const current = range ? eventsAt(events, year, steps.small, calendar) : [];
  const shownEras = range
    ? eras.filter((e) => e.end > range.start && e.start < range.end)
    : [];
  // Events outside a zoomed range fall off the ends rather than piling up
  // at them.
  const shownEvents = range
    ? events.filter((e) => e.start >= range.start && e.start <= range.end)
    : [];
  const zoomed =
    range !== null &&
    fullRange !== null &&
    (range.start !== fullRange.start || range.end !== fullRange.end);

  const iconButton = "size-9 pointer-coarse:size-11";
  const controls = (
    <div className="flex shrink-0 items-center gap-1">
      {extras && (
        <Button
          variant="ghost"
          size="icon"
          className={iconButton}
          aria-label="Step back"
          disabled={range === null}
          onClick={() =>
            dispatch({ type: "step", direction: -1, large: false })
          }
        >
          <StepBack />
        </Button>
      )}
      <Button
        ref={playButton}
        variant="outline"
        size="icon"
        className="size-10 rounded-full pointer-coarse:size-11"
        aria-label={playing ? "Pause" : "Play"}
        disabled={range === null}
        onClick={() => dispatch({ type: "togglePlay" })}
      >
        {playing ? <Pause /> : <Play />}
      </Button>
      {extras && (
        <Button
          variant="ghost"
          size="icon"
          className={iconButton}
          aria-label="Step forward"
          disabled={range === null}
          onClick={() => dispatch({ type: "step", direction: 1, large: false })}
        >
          <StepForward />
        </Button>
      )}
      {extras && onViewRange && (
        <Button
          ref={zoomButton}
          variant={zoomed ? "secondary" : "ghost"}
          size="icon"
          className={iconButton}
          aria-label="Time range"
          aria-expanded={rangeOpen}
          disabled={range === null}
          onClick={() => onRangeOpenChange?.(!rangeOpen)}
        >
          <ZoomIn />
        </Button>
      )}
      {onViewRange && (zoomed || !slim) && (
        // Always there unless the row is slim, so the controls don't shift;
        // it does nothing until the slider is zoomed.
        <Button
          variant="ghost"
          size="sm"
          className="pointer-coarse:h-11"
          disabled={!zoomed}
          onClick={() => {
            onViewRange(null);
            // The button disables or removes itself, so focus goes to a
            // button beside it rather than the page.
            (zoomButton.current ?? playButton.current)?.focus();
          }}
        >
          Show all
        </Button>
      )}
    </div>
  );

  const readout = (
    <div
      className={cn(
        "min-w-0",
        slim
          ? "max-w-32 min-w-14 shrink-0"
          : compact
            ? "flex flex-1 items-baseline gap-2.5"
            : "w-32 shrink-0",
      )}
    >
      {range ? (
        <p
          className={cn(
            "font-display leading-none font-semibold tabular-nums",
            slim ? "text-base" : "text-xl",
          )}
        >
          {sliderTime(year, steps.small, calendar)}
        </p>
      ) : (
        <p className="text-sm text-muted-foreground">No timeline yet</p>
      )}
      {range && model.payload.eras.length > 0 && (
        <p
          className={cn(
            "truncate text-xs text-muted-foreground",
            (slim || !compact) && "mt-1",
          )}
        >
          {era ? era.name : "Between eras"}
        </p>
      )}
    </div>
  );

  // The bands and ticks are inset by half the thumb's width, the distance
  // the slider keeps its thumb from the track's ends, so they line up with it.
  // They overlap the slider's touch target, so they let taps through to it.
  const track = (
    <div
      className={cn(
        "relative h-11 min-w-0",
        compact && !slim && "mx-1 basis-full",
      )}
    >
      <div
        aria-hidden
        data-timeline-layer="ticks"
        className="pointer-events-none absolute inset-x-1.5 top-0.5 h-2.5"
      >
        {range &&
          shownEvents.map((event) => {
            const critical = event.significance === "critical";
            return (
              <span
                key={event.id}
                data-event-tick={event.name}
                data-critical={critical}
                style={{ left: `${percentOf(range, event.start)}%` }}
                className={cn(
                  "absolute w-0.5 -translate-x-px rounded-full",
                  critical
                    ? "top-0 h-2.5 bg-signal"
                    : "top-1 h-1.5 bg-muted-foreground/60",
                )}
              />
            );
          })}
      </div>
      <Slider
        value={year}
        min={range?.start ?? 0}
        max={range?.end ?? 1}
        step={steps.small}
        largeStep={steps.large}
        disabled={range === null}
        onValueChange={(value, { event }) => {
          if (typeof value !== "number") return;
          const key = event instanceof KeyboardEvent ? event.key : null;
          dispatch({
            type: "setYear",
            year: movedTo(value, year, key, steps.small, calendar),
          });
        }}
        thumbProps={{
          "aria-label": "Story year",
          getAriaValueText: (_formatted, value) =>
            sliderTime(value, steps.small, calendar),
        }}
        className="absolute inset-x-0 top-3 py-1.5"
      />
      <div
        aria-hidden
        data-timeline-layer="bands"
        className={cn(
          "pointer-events-none absolute inset-x-1.5",
          compact ? "top-8 h-2.5" : "top-7 h-4",
        )}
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
                  "absolute inset-y-0 overflow-hidden rounded-sm border-l-2 border-(--era) text-[10.5px] leading-4 text-ellipsis whitespace-nowrap",
                  // The name is drawn by CSS, so it isn't read twice: the
                  // readout already names the current era.
                  !compact && "pl-1.5 before:content-[attr(data-era-band)]",
                  band.id === era?.id
                    ? "bg-[color-mix(in_oklch,var(--era)_42%,transparent)] text-foreground"
                    : "bg-[color-mix(in_oklch,var(--era)_26%,transparent)] text-muted-foreground",
                )}
              />
            );
          })}
      </div>
    </div>
  );

  const eventList = (
    <ul
      aria-label="Events at this year"
      className={cn(
        "min-h-4 truncate text-xs text-muted-foreground",
        slim && "sr-only",
      )}
    >
      {current.map((event, index) => (
        <li key={event.id} className="inline">
          {index > 0 && ", "}
          <span className="font-medium text-foreground">{event.name}</span>
        </li>
      ))}
    </ul>
  );

  const rangeForm =
    onViewRange && rangeOpen && range ? (
      <RangeForm range={range} calendar={calendar} onZoom={onViewRange} />
    ) : null;

  if (slim) {
    return (
      <section aria-label="Timeline" className="min-w-0 flex-1">
        <div className="flex items-center gap-2">
          {controls}
          {readout}
          <div className="min-w-0 flex-1">{track}</div>
        </div>
        {rangeForm}
        {eventList}
      </section>
    );
  }
  if (compact) {
    return (
      <section aria-label="Timeline" className="px-2.5 py-1">
        <div className="flex flex-wrap items-center gap-x-2.5 gap-y-0.5">
          {readout}
          {controls}
          {track}
        </div>
        {rangeForm}
        {eventList}
      </section>
    );
  }
  return (
    <section
      aria-label="Timeline"
      className="flex items-center gap-2.5 px-4 py-2.5"
    >
      {controls}
      {readout}
      <div className="min-w-0 flex-1">
        {track}
        {rangeForm}
        {eventList}
      </div>
    </section>
  );
}

/**
 * From and To for the slider's range in the world's timeline positions, with
 * the range as typed read back in the world's calendar.
 */
function RangeForm({
  range,
  calendar,
  onZoom,
}: {
  range: { start: number; end: number };
  calendar: GalaxyModel["payload"]["calendar"];
  onZoom: (range: { start: number; end: number }) => void;
}) {
  const id = useId();
  const [from, setFrom] = useState(String(range.start));
  const [to, setTo] = useState(String(range.end));
  // The fields follow the range shown after a zoom or Show all, without
  // remounting the form, so focus stays where it was.
  const [shownRange, setShownRange] = useState(range);
  if (shownRange.start !== range.start || shownRange.end !== range.end) {
    setShownRange(range);
    setFrom(String(range.start));
    setTo(String(range.end));
  }
  const start = parseFloat(from);
  const end = parseFloat(to);
  const valid = Number.isFinite(start) && Number.isFinite(end) && start < end;

  return (
    <form
      aria-label="Time range"
      className="flex flex-wrap items-end gap-2 py-1.5 text-xs"
      onSubmit={(e) => {
        e.preventDefault();
        if (valid) onZoom({ start, end });
      }}
    >
      <div className="space-y-0.5">
        <Label htmlFor={`${id}-from`} className="text-xs">
          From
        </Label>
        <Input
          id={`${id}-from`}
          type="number"
          step="any"
          value={from}
          onChange={(e) => setFrom(e.target.value)}
          className="h-7 w-24 text-xs"
        />
      </div>
      <div className="space-y-0.5">
        <Label htmlFor={`${id}-to`} className="text-xs">
          To
        </Label>
        <Input
          id={`${id}-to`}
          type="number"
          step="any"
          value={to}
          onChange={(e) => setTo(e.target.value)}
          className="h-7 w-24 text-xs"
        />
      </div>
      <Button type="submit" size="sm" variant="outline" disabled={!valid}>
        Zoom to range
      </Button>
      {valid && (
        <span className="pb-1 text-muted-foreground">
          {formatEraBound(start, calendar)} to {formatEraBound(end, calendar)}
        </span>
      )}
    </form>
  );
}
