import { describe, expect, it } from "vitest";
import {
  BOTTOM_PADDING,
  HEADER_HEIGHT,
  NOTE_HEIGHT,
  ROW_HEIGHT,
  SECTION_GAP,
  buildRows,
  eventBox,
  matchesQuery,
  packLanes,
  type ChartEvent,
  type EventBox,
  type Section,
} from "./layout";

function event(
  id: string,
  start: number,
  end: number | null = null,
): ChartEvent {
  return {
    id,
    name: id,
    placement: { start, end },
    dateText: "",
    significance: "moderate",
  };
}

describe("packLanes", () => {
  const extent = (item: { start: number; end: number }) => item;

  it("shares a lane between items at least the lane gap apart", () => {
    const a = { start: 0, end: 100 };
    const b = { start: 114, end: 200 };
    expect(packLanes([a, b], extent)).toEqual([[a, b]]);
  });

  it("opens a new lane for an item that overlaps, and fills earlier lanes first", () => {
    const a = { start: 0, end: 100 };
    const b = { start: 50, end: 150 };
    const c = { start: 120, end: 300 };
    const d = { start: 170, end: 200 };
    expect(packLanes([a, b, c, d], extent)).toEqual([
      [a, c],
      [b, d],
    ]);
  });

  it("returns no lanes for no items", () => {
    expect(packLanes([], extent)).toEqual([]);
  });
});

describe("eventBox", () => {
  const view = { start: 0, end: 100 };

  it("centers a point's marker on its date with the label after it", () => {
    expect(eventBox(event("a", 10), 80, view, 1000)).toEqual({
      x1: 92,
      x2: 196,
      barX: 100,
      barWidth: 0,
      labelInside: false,
      fadeStart: 0,
      fadeEnd: 0,
    });
  });

  it("puts the label inside a span wide enough to hold it", () => {
    expect(eventBox(event("a", 10, 30), 80, view, 1000)).toEqual({
      x1: 100,
      x2: 300,
      barX: 100,
      barWidth: 200,
      labelInside: true,
      fadeStart: 0,
      fadeEnd: 0,
    });
  });

  it("puts the label after a narrow span, which keeps a minimum width", () => {
    expect(eventBox(event("a", 10, 10.1), 80, view, 1000)).toEqual({
      x1: 100,
      x2: 194,
      barX: 100,
      barWidth: 6,
      labelInside: false,
      fadeStart: 0,
      fadeEnd: 0,
    });
  });
});

describe("buildRows", () => {
  const era = (key: string, events: ChartEvent[]): Section => ({
    key,
    era: {
      id: key,
      name: key,
      color: "red",
      range: { start: 0, end: 10 },
      secret: false,
    },
    events,
  });
  /** Each event is drawn from its start to start + 100 px, on a 1000 px chart. */
  const boxOf = (e: ChartEvent): EventBox => ({
    x1: e.placement.start,
    x2: e.placement.start + 100,
    barX: e.placement.start,
    barWidth: 0,
    labelInside: false,
    fadeStart: 0,
    fadeEnd: 0,
  });

  it("packs a section's events in view into shared lanes, earliest first", () => {
    const a = event("a", 0);
    const b = event("b", 50);
    const c = event("c", 200);
    const rebellion = era("rebellion", [c, b, a]);
    const { rows, height } = buildRows({
      sections: [rebellion],
      collapsed: new Set(),
      layout: "packed",
      boxOf,
      width: 1000,
    });
    expect(rows).toEqual([
      { kind: "header", section: rebellion, y: 0, height: HEADER_HEIGHT },
      {
        kind: "events",
        section: rebellion,
        y: HEADER_HEIGHT,
        height: ROW_HEIGHT,
        events: [a, c],
      },
      {
        kind: "events",
        section: rebellion,
        y: HEADER_HEIGHT + ROW_HEIGHT,
        height: ROW_HEIGHT,
        events: [b],
      },
    ]);
    expect(height).toBe(
      HEADER_HEIGHT + 2 * ROW_HEIGHT + SECTION_GAP + BOTTOM_PADDING,
    );
  });

  it("gives each event its own row in the rows layout", () => {
    const a = event("a", 0);
    const b = event("b", 300);
    const rebellion = era("rebellion", [a, b]);
    const { rows } = buildRows({
      sections: [rebellion],
      collapsed: new Set(),
      layout: "rows",
      boxOf,
      width: 1000,
    });
    expect(
      rows.filter((row) => row.kind === "events").map((row) => row.events),
    ).toEqual([[a], [b]]);
  });

  it("shows a collapsed section as one line, and a packed section out of view as a note", () => {
    const empire = era("empire", [event("a", 0)]);
    const newRepublic = era("new-republic", [
      event("b", 1200),
      event("c", -400),
    ]);
    const empty = era("old-republic", []);
    const { rows } = buildRows({
      sections: [empire, newRepublic, empty],
      collapsed: new Set(["empire"]),
      layout: "packed",
      boxOf,
      width: 1000,
    });
    const secondTop = HEADER_HEIGHT + NOTE_HEIGHT + SECTION_GAP;
    const thirdTop = secondTop * 2;
    expect(rows).toEqual([
      { kind: "header", section: empire, y: 0, height: HEADER_HEIGHT },
      {
        kind: "collapsed",
        section: empire,
        y: HEADER_HEIGHT,
        height: NOTE_HEIGHT,
      },
      {
        kind: "header",
        section: newRepublic,
        y: secondTop,
        height: HEADER_HEIGHT,
      },
      {
        kind: "offscreen",
        section: newRepublic,
        y: secondTop + HEADER_HEIGHT,
        height: NOTE_HEIGHT,
        side: "both",
      },
      { kind: "header", section: empty, y: thirdTop, height: HEADER_HEIGHT },
      {
        kind: "empty",
        section: empty,
        y: thirdTop + HEADER_HEIGHT,
        height: NOTE_HEIGHT,
      },
    ]);
  });
});

describe("matchesQuery", () => {
  const yavin = {
    name: "Battle of Yavin",
    description: "The Death Star is destroyed.",
    entityNames: ["Luke Skywalker"],
  };

  it("matches the name, description, or a linked entity, ignoring case", () => {
    expect(
      ["yavin", "death star", "SKYWALKER", "  ", "endor"].map((query) =>
        matchesQuery(yavin, query),
      ),
    ).toEqual([true, true, true, true, false]);
  });
});
