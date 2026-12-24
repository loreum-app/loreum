"use client";

import { useState } from "react";
import { CircleAlert } from "lucide-react";
import type {
  GalaxyCalendar,
  MapRegion,
  MapRegionShape,
  TimelineEvent,
} from "@loreum/types";
import { Button } from "@loreum/ui/button";
import { Checkbox } from "@loreum/ui/checkbox";
import { Label } from "@loreum/ui/label";
import {
  BoundField,
  boundDraft,
  boundInput,
  type BoundDraft,
} from "@/components/workspace/period-bound-field";
import {
  addShape,
  canRemoveShape,
  clashes,
  cornersToStartFrom,
  regionsChangingWith,
  removeShape,
  restartShape,
  shapeAt,
  shapePosition,
  type ShapeStart,
} from "@/lib/maps/region-shapes";
import {
  placedStart,
  startAtSlider,
  startDate,
  startName,
} from "@/lib/maps/region-starts";
import { chartCalendar } from "@/lib/timeline-chart/calendar";
import { cn } from "@/lib/utils";
import { AskDialog } from "./ask-dialog";
import type { RegionEditor } from "./use-region-editor";

const FROM_START: ShapeStart = { start: null, at: null };
const NOT_CHOSEN: BoundDraft = { kind: "event", eventId: "" };

/** "A", "A and B", or "A, B and C". */
export function listed(names: readonly string[]): string {
  return names.length < 2
    ? names.join("")
    : `${names.slice(0, -1).join(", ")} and ${names.at(-1)!}`;
}

/**
 * A region's borders over the story: the shapes it has, in order, and what
 * the writer can change from the slider's time or another one on.
 */
export function RegionTimes({
  editor,
  region,
  events,
  calendar,
  range,
  step,
  at,
  onAt,
}: {
  editor: RegionEditor;
  region: MapRegion;
  events: TimelineEvent[];
  calendar: GalaxyCalendar;
  /** The timeline's range; null while the world has no dated events. */
  range: { start: number; end: number } | null;
  step: number;
  at: number;
  onAt: (at: number) => void;
}) {
  /** The shape whose start is being chosen, "add" for a new one. */
  const [choosing, setChoosing] = useState<string | null>(null);
  const [removing, setRemoving] = useState<MapRegionShape | null>(null);
  const current = shapeAt(region, at);

  const together = (shape: MapRegionShape) =>
    editor.linked
      ? regionsChangingWith(editor.regions, region.id, shape, editor.size)
      : [];
  const add = (start: ShapeStart, points = cornersAt(start)) => {
    editor.change([addShape(region, start, points)]);
    if (start.at !== null) onAt(start.at);
  };
  const cornersAt = (start: ShapeStart) =>
    cornersToStartFrom(region, shapePosition(start) ?? at);
  const remove = (shape: MapRegionShape, others = together(shape)) =>
    editor.change([
      removeShape(region, shape.id),
      ...others.map((other) => removeShape(other.region, other.shape.id)),
    ]);

  const now = range && startAtSlider(at, step, events, calendar);
  const canChangeNow =
    now !== null && now.at! > range!.start && !clashes(region, now);
  const [only] = region.shapes;
  const sharing = removing ? together(removing) : [];

  return (
    <div className="space-y-2">
      <h3 className="text-sm font-semibold">Borders over time</h3>
      <ol className="space-y-0.5">
        {region.shapes.map((shape) => {
          const position = shapePosition(shape);
          const others = together(shape);
          return (
            <li key={shape.id} className="space-y-1">
              <div className="flex flex-wrap items-center gap-x-1">
                <button
                  type="button"
                  aria-current={shape === current ? "true" : undefined}
                  disabled={position === null}
                  className={cn(
                    "min-w-0 flex-1 rounded-md px-2 py-1 text-left outline-none enabled:hover:bg-accent focus-visible:ring-3 focus-visible:ring-ring/50",
                    shape === current && "bg-accent font-medium",
                  )}
                  onClick={() =>
                    onAt(shape.at ?? timeBeforeChanges(region, range, step, at))
                  }
                >
                  {shape.points.length === 0 ? "Off the map from " : "From "}
                  {startName(shape, calendar)}
                  {shape.start?.eventId && (
                    <span className="block text-xs font-normal text-muted-foreground">
                      {startDate(shape, calendar)}
                    </span>
                  )}
                </button>
                <Button
                  variant="ghost"
                  size="sm"
                  aria-expanded={choosing === shape.id}
                  aria-label={`Change when the borders from ${startName(shape, calendar)} start`}
                  onClick={() =>
                    setChoosing(choosing === shape.id ? null : shape.id)
                  }
                >
                  Start
                </Button>
                {canRemoveShape(region, shape) && (
                  <Button
                    variant="ghost"
                    size="sm"
                    aria-label={`Remove the change from ${startName(shape, calendar)}`}
                    onClick={() =>
                      others.length > 0 ? setRemoving(shape) : remove(shape)
                    }
                  >
                    Remove
                  </Button>
                )}
              </div>
              <StartWarning region={region} shape={shape} />
              {choosing === shape.id && (
                <StartForm
                  title="These borders start at"
                  confirmLabel="Set start"
                  initial={boundDraft(shape.start)}
                  allowStart
                  events={events}
                  calendar={calendar}
                  isTaken={(start, withOthers) =>
                    clashes(region, start, shape.id) ||
                    (withOthers &&
                      others.some((other) =>
                        clashes(other.region, start, other.shape.id),
                      ))
                  }
                  others={others.map((other) => other.region.name)}
                  onCancel={() => setChoosing(null)}
                  onChoose={(start, withOthers) => {
                    editor.change([
                      restartShape(region, shape.id, start),
                      ...(withOthers ? others : []).map((other) =>
                        restartShape(other.region, other.shape.id, start),
                      ),
                    ]);
                    if (start.at !== null) onAt(start.at);
                    setChoosing(null);
                  }}
                />
              )}
            </li>
          );
        })}
      </ol>

      {canChangeNow ? (
        <div className="flex flex-col items-start gap-1.5">
          <Button
            variant="outline"
            size="sm"
            className="h-auto min-h-7 py-1 text-left whitespace-normal"
            onClick={() => add(now)}
          >
            Change borders from {startName(now, calendar)}
          </Button>
          {(current?.points.length ?? 0) > 0 && (
            <Button
              variant="ghost"
              size="sm"
              className="h-auto min-h-7 py-1 text-left whitespace-normal"
              onClick={() => add(now, [])}
            >
              Remove from the map from {startName(now, calendar)}
            </Button>
          )}
          {region.shapes.length === 1 && only === current && (
            <Button
              variant="ghost"
              size="sm"
              className="h-auto min-h-7 py-1 text-left whitespace-normal"
              onClick={() => {
                editor.change([restartShape(region, only!.id, now)]);
                onAt(now.at!);
              }}
            >
              Start this region at {startName(now, calendar)}
            </Button>
          )}
        </div>
      ) : (
        <p className="text-xs text-muted-foreground">
          {range
            ? "Move the time slider to a later time to change the borders from then on."
            : "The time slider has no dates yet, so choose an event or a date to change the borders from."}
        </p>
      )}
      {choosing === "add" ? (
        <StartForm
          title="Change the borders from"
          confirmLabel="Add change"
          initial={
            events.length > 0
              ? NOT_CHOSEN
              : { kind: "date", date: "", dateValue: "" }
          }
          events={events}
          calendar={calendar}
          isTaken={(start) => clashes(region, start)}
          others={[]}
          onCancel={() => setChoosing(null)}
          onChoose={(start) => {
            add(start);
            setChoosing(null);
          }}
        />
      ) : (
        <Button variant="ghost" size="sm" onClick={() => setChoosing("add")}>
          Choose another time...
        </Button>
      )}

      <AskDialog
        open={removing !== null}
        onClose={() => setRemoving(null)}
        title="Remove this change?"
        description={
          removing
            ? `${listed(sharing.map((other) => other.region.name))} ${sharing.length === 1 ? "shares this border and also changes" : "share this border and also change"} at ${startName(removing, calendar)}.`
            : ""
        }
        answers={[
          {
            label: `Only ${region.name}`,
            onChoose: () => removing && remove(removing, []),
          },
          {
            label: `Remove from ${sharing.length > 1 ? "all" : "both"}`,
            onChoose: () => removing && remove(removing),
          },
        ]}
      />
    </div>
  );
}

/** A time on the slider when the region still has its first shape. */
function timeBeforeChanges(
  region: MapRegion,
  range: { start: number; end: number } | null,
  step: number,
  at: number,
): number {
  const [first] = region.shapes.flatMap((shape) => shape.at ?? []);
  if (first === undefined) return range?.start ?? at;
  return range && range.start < first ? range.start : first - step;
}

/** What the writer should fix about a shape's start. */
function StartWarning({
  region,
  shape,
}: {
  region: MapRegion;
  shape: MapRegionShape;
}) {
  const text = shape.start?.needsEvent
    ? "Its event was deleted; choose a new one."
    : shapePosition(shape) === null
      ? "The timeline can't place this start, so these borders aren't drawn. Choose another."
      : clashes(region, shape, shape.id)
        ? "Another change starts at the same time. Choose another start, or remove one."
        : null;
  return text ? (
    <p className="flex gap-1 px-2 text-xs text-warning">
      <CircleAlert aria-hidden className="mt-0.5 size-3 shrink-0" />
      {text}
    </p>
  ) : null;
}

/** Chooses an event or a date, and applies it only once it is complete. */
function StartForm({
  title,
  confirmLabel,
  initial,
  allowStart = false,
  events,
  calendar,
  isTaken,
  others,
  onCancel,
  onChoose,
}: {
  title: string;
  confirmLabel: string;
  initial: BoundDraft;
  /** Whether the start of the timeline is an answer. */
  allowStart?: boolean;
  events: TimelineEvent[];
  calendar: GalaxyCalendar;
  isTaken: (start: ShapeStart, withOthers: boolean) => boolean;
  /** Names of the regions whose shared border changes at this start too. */
  others: string[];
  onCancel: () => void;
  onChoose: (start: ShapeStart, withOthers: boolean) => void;
}) {
  const [bound, setBound] = useState(initial);
  const [withOthers, setWithOthers] = useState(true);
  const [problem, setProblem] = useState<string | null>(null);

  const choose = () => {
    if (bound.kind === "date" && bound.problem) return;
    const input = boundInput(bound, calendar.timelineMode);
    if (input === null && !(allowStart && bound.kind === "open")) {
      setProblem("Choose an event or a date.");
      return;
    }
    const start = input ? placedStart(input, events, calendar) : FROM_START;
    if (!start) {
      setProblem(
        bound.kind === "event"
          ? "That event has no date on this timeline. Choose another."
          : "That isn't a date on this timeline.",
      );
      return;
    }
    if (isTaken(start, withOthers)) {
      setProblem("The borders already change then. Choose another time.");
      return;
    }
    onChoose(start, withOthers);
  };

  return (
    <div className="space-y-2 rounded-md border border-dashed p-2">
      <BoundField
        id="map-region-start"
        label={title}
        openLabel="The start"
        bound={bound}
        events={events}
        calendar={chartCalendar(calendar)}
        onChange={(next) => {
          setBound(next);
          setProblem(null);
        }}
      />
      {others.length > 0 && (
        <div className="flex items-start gap-2">
          <Checkbox
            id="map-region-start-others"
            className="mt-0.5"
            checked={withOthers}
            onCheckedChange={(checked) => setWithOthers(checked === true)}
          />
          <Label htmlFor="map-region-start-others" className="text-xs">
            Also for {listed(others)}, along the shared border
          </Label>
        </div>
      )}
      {problem && (
        <p role="alert" className="text-xs text-destructive">
          {problem}
        </p>
      )}
      <div className="flex gap-2">
        <Button size="sm" onClick={choose}>
          {confirmLabel}
        </Button>
        <Button variant="ghost" size="sm" onClick={onCancel}>
          Cancel
        </Button>
      </div>
    </div>
  );
}
