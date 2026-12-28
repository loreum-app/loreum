import type { Significance } from "@loreum/types";
import type { Fade, Placement, Range } from "./calendar";
import { xOf, type View } from "./view";

/** An event as the chart draws it. */
export interface ChartEvent {
  id: string;
  name: string;
  placement: Placement;
  /** The date text drawn beside the name, e.g. "19 BBY to 4 ABY". */
  dateText: string;
  /** Where its dates stop being certain; absent when they are exact. */
  fade?: Fade | null;
  significance: Significance;
}

/** An era, or the events outside any era (`era` null), drawn as one section. */
export interface Section {
  key: string;
  era: {
    id: string;
    name: string;
    color: string;
    range: Range;
    /** Hidden from players and the public wiki. */
    secret: boolean;
  } | null;
  events: ChartEvent[];
}

export type ChartLayout = "packed" | "rows";

/** Heights in pixels. */
export const ROW_HEIGHT = 34;
export const HEADER_HEIGHT = 38;
export const NOTE_HEIGHT = 30;
export const SECTION_GAP = 6;
export const BOTTOM_PADDING = 24;

/** Horizontal gap kept between events that share a lane. */
const LANE_GAP = 14;
/** A month or year narrower than this is drawn as a point. */
const MIN_FADED_WIDTH = 16;
/** The thinnest a span is drawn, so a short one stays visible and grabbable. */
const MIN_BAR_WIDTH = 6;

/**
 * Where an event is drawn, in pixels from the chart's left edge. `x1` and
 * `x2` bound everything drawn for it, including its label. A span whose bar
 * is wide enough holds its label inside; otherwise the label follows the bar.
 */
export interface EventBox {
  x1: number;
  x2: number;
  /** Left edge of the bar (spans) or the marker's center (points). */
  barX: number;
  /** Width of the bar; 0 for a point. */
  barWidth: number;
  /** Widths at the bar's ends in which the event may not be yet, or anymore. */
  fadeStart: number;
  fadeEnd: number;
  labelInside: boolean;
}

/**
 * Lays out one event. `labelWidth` is the width of its name and date text.
 * A point's marker is centered on its date, with the label after it. A date
 * known only to the month, season, or year is a bar over the days it can mean.
 */
export function eventBox(
  event: Pick<ChartEvent, "placement" | "fade">,
  labelWidth: number,
  view: View,
  width: number,
): EventBox {
  const { start, end } = event.placement;
  const { fade } = event;
  const x = xOf(start, view, width);
  const right = fade
    ? xOf(fade.end, view, width)
    : xOf(end ?? start, view, width);
  if (end === null && right - x < MIN_FADED_WIDTH) {
    return {
      x1: x - 8,
      x2: x + 12 + labelWidth + 4,
      barX: x,
      barWidth: 0,
      fadeStart: 0,
      fadeEnd: 0,
      labelInside: false,
    };
  }
  const barWidth = Math.max(right - x, MIN_BAR_WIDTH);
  const faded = (from: number, to: number) =>
    Math.min(Math.max(to - from, 0), barWidth / 2);
  const labelInside = barWidth >= labelWidth + 22;
  return {
    x1: x,
    x2: labelInside ? x + barWidth : x + barWidth + 8 + labelWidth,
    barX: x,
    barWidth,
    fadeStart: fade ? faded(x, xOf(fade.startsBy, view, width)) : 0,
    fadeEnd: fade ? faded(xOf(fade.endsFrom, view, width), right) : 0,
    labelInside,
  };
}

/**
 * Packs items into lanes, in order: each goes into the first lane whose last
 * item ends at least the lane gap before it starts, or a new lane.
 */
export function packLanes<T>(items: T[], extent: (item: T) => Range): T[][] {
  const lanes: { right: number; items: T[] }[] = [];
  for (const item of items) {
    const { start, end } = extent(item);
    let lane = lanes.find((candidate) => candidate.right + LANE_GAP <= start);
    if (!lane) {
      lane = { right: -Infinity, items: [] };
      lanes.push(lane);
    }
    lane.items.push(item);
    lane.right = end;
  }
  return lanes.map((lane) => lane.items);
}

export type Row =
  | { kind: "header"; section: Section; y: number; height: number }
  /** A collapsed section: its events as dots on one line. */
  | { kind: "collapsed"; section: Section; y: number; height: number }
  /** A section with no events at all. */
  | { kind: "empty"; section: Section; y: number; height: number }
  /** A packed section whose events are all outside the window. */
  | {
      kind: "offscreen";
      section: Section;
      y: number;
      height: number;
      side: "earlier" | "later" | "both";
    }
  | {
      kind: "events";
      section: Section;
      y: number;
      height: number;
      events: ChartEvent[];
    };

export interface RowLayoutInput {
  sections: Section[];
  /** Keys of collapsed sections. */
  collapsed: ReadonlySet<string>;
  layout: ChartLayout;
  /** The event's box in the current window. */
  boxOf: (event: ChartEvent) => EventBox;
  width: number;
}

/**
 * The chart's rows, top to bottom. Each section has a header, then:
 * collapsed, one row of dots; in the rows layout, one row per event; in the
 * packed layout, lanes of the events in the window, where events that don't
 * overlap share a lane, or a note when none are in the window. Events keep
 * their order within a section, earliest first.
 */
export function buildRows(input: RowLayoutInput): {
  rows: Row[];
  height: number;
} {
  const { sections, collapsed, layout, boxOf, width } = input;
  const rows: Row[] = [];
  let y = 0;
  const push = (row: Row) => {
    rows.push(row);
    y += row.height;
  };

  for (const section of sections) {
    push({ kind: "header", section, y, height: HEADER_HEIGHT });
    const events = [...section.events].sort(
      (a, b) => a.placement.start - b.placement.start,
    );
    if (collapsed.has(section.key)) {
      push({ kind: "collapsed", section, y, height: NOTE_HEIGHT });
    } else if (events.length === 0) {
      push({ kind: "empty", section, y, height: NOTE_HEIGHT });
    } else if (layout === "rows") {
      for (const event of events) {
        push({
          kind: "events",
          section,
          y,
          height: ROW_HEIGHT,
          events: [event],
        });
      }
    } else {
      const boxes = new Map(events.map((event) => [event.id, boxOf(event)]));
      const visible = events.filter((event) => {
        const box = boxes.get(event.id)!;
        return box.x2 >= 0 && box.x1 <= width;
      });
      if (visible.length === 0) {
        const earlier = events.some((event) => boxes.get(event.id)!.x2 < 0);
        const later = events.some((event) => boxes.get(event.id)!.x1 > width);
        push({
          kind: "offscreen",
          section,
          y,
          height: NOTE_HEIGHT,
          side: earlier && later ? "both" : earlier ? "earlier" : "later",
        });
      } else {
        const lanes = packLanes(visible, (event) => {
          const box = boxes.get(event.id)!;
          return { start: box.x1, end: box.x2 };
        });
        for (const lane of lanes) {
          push({
            kind: "events",
            section,
            y,
            height: ROW_HEIGHT,
            events: lane,
          });
        }
      }
    }
    y += SECTION_GAP;
  }
  return { rows, height: y + BOTTOM_PADDING };
}

/**
 * The lane each event is drawn in, by event id: the row's top. Used to keep
 * rows still while an event is dragged.
 */
export function rowOfEvent(rows: Row[]): Map<string, number> {
  const tops = new Map<string, number>();
  for (const row of rows) {
    if (row.kind !== "events") continue;
    for (const event of row.events) tops.set(event.id, row.y);
  }
  return tops;
}

/** Whether an event matches a search: its name, description, or a linked entity's name. */
export function matchesQuery(
  event: { name: string; description: string | null; entityNames: string[] },
  query: string,
): boolean {
  const needle = query.trim().toLowerCase();
  if (!needle) return true;
  return (
    event.name.toLowerCase().includes(needle) ||
    (event.description ?? "").toLowerCase().includes(needle) ||
    event.entityNames.some((name) => name.toLowerCase().includes(needle))
  );
}
