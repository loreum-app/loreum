import { describe, expect, it } from "vitest";
import { render, screen } from "@testing-library/react";
import type { RelationshipBound } from "@loreum/types";
import type { SideRow } from "@/components/relationships/relationship-text";
import { hundredDays } from "@/lib/calendar-test-fixtures";
import type { TimelineConfig } from "@/lib/timeline-dates";
import { RelationshipChart } from "./relationship-chart";

function dateBound(date: string, dateValue: number): RelationshipBound {
  return {
    eventId: null,
    eventName: null,
    eventDate: null,
    eventDateWritten: null,
    date,
    dateValue,
    dateWritten: null,
    needsEvent: false,
  };
}

/** The Star Wars calendar, with the world's timeline range when given. */
function starWars(
  range: { start: number; end: number } | null = null,
): TimelineConfig {
  return {
    timelineMode: "custom",
    timelineStart: range?.start ?? null,
    timelineEnd: range?.end ?? null,
    timelineLabelPrefix: null,
    timelineLabelSuffix: " ABY",
    timelineBeforeZeroPrefix: null,
    timelineBeforeZeroSuffix: " BBY",
    timelineZeroSide: "before",
  };
}

/** Each bar's left and right edge, in percent of the chart's width. */
function barEdges(container: HTMLElement) {
  const percent = (value: string | null) => Number(value?.replace("%", ""));
  return [...container.querySelectorAll("[data-bar]")].map((bar) => {
    const x = percent(bar.getAttribute("x"));
    return { left: x, right: x + percent(bar.getAttribute("width")) };
  });
}

function tickLabels(container: HTMLElement) {
  return [...container.querySelectorAll("[data-axis-tick]")].map(
    (tick) => tick.textContent,
  );
}

// Luke Skywalker's relationships, read from his side.
const membership: SideRow = {
  id: "membership",
  side: "source",
  kind: "membership",
  label: "Member of",
  oneWay: false,
  entityName: "Luke Skywalker",
  other: {
    id: "alliance",
    name: "Rebel Alliance",
    slug: "rebel-alliance",
    type: "ORGANIZATION",
  },
  description: null,
  start: dateBound("0 BBY", 0),
  end: null,
  period: { start: 0, end: null },
  age: { kind: "character", years: 19, ended: false, endDate: null },
};
const son: SideRow = {
  id: "son",
  side: "target",
  kind: "general",
  label: "Son of",
  oneWay: false,
  entityName: "Luke Skywalker",
  other: {
    id: "anakin",
    name: "Anakin Skywalker",
    slug: "anakin-skywalker",
    type: "CHARACTER",
  },
  description: null,
  start: dateBound("19 BBY", -19),
  end: dateBound("4 ABY", 4),
  period: { start: -19, end: 4 },
  age: { kind: "character", years: 0, ended: false, endDate: null },
};
const apprentice: SideRow = {
  id: "apprentice",
  side: "source",
  kind: "general",
  label: "Master of",
  oneWay: false,
  entityName: "Luke Skywalker",
  other: { id: "ben", name: "Ben Solo", slug: "ben-solo", type: "CHARACTER" },
  description: null,
  start: dateBound("4 ABY", 4),
  end: null,
  period: { start: 4, end: null },
  age: { kind: "character", years: 23, ended: false, endDate: null },
};
const twin: SideRow = {
  id: "twin",
  side: "source",
  kind: "general",
  label: "Brother of",
  oneWay: false,
  entityName: "Luke Skywalker",
  other: {
    id: "leia",
    name: "Leia Organa",
    slug: "leia-organa",
    type: "CHARACTER",
  },
  description: null,
  start: null,
  end: null,
  period: { start: null, end: null },
  age: null,
};

function renderChart() {
  return render(
    <RelationshipChart
      worldSlug="star-wars"
      rows={[membership, twin, son]}
      config={starWars()}
    />,
  );
}

describe("RelationshipChart", () => {
  it("labels one row per relationship with a period from this side, in order of start, linked to the other entity", () => {
    renderChart();

    expect(
      screen
        .getAllByRole("link")
        .map((link) => [link.textContent, link.getAttribute("href")]),
    ).toEqual([
      [
        "Son of Anakin Skywalker",
        "/worlds/star-wars/entities/anakin-skywalker",
      ],
      ["Member of Rebel Alliance", "/worlds/star-wars/entities/rebel-alliance"],
    ]);
  });

  it("labels a relationship saved with only the other entity's label from source to target", () => {
    render(
      <RelationshipChart
        worldSlug="star-wars"
        rows={[{ ...son, oneWay: true, label: null, sourceLabel: "Father of" }]}
        config={starWars()}
      />,
    );

    expect(
      screen
        .getAllByRole("link")
        .map((link) => [link.textContent, link.getAttribute("href")]),
    ).toEqual([
      [
        "Anakin Skywalker → Father of → Luke Skywalker",
        "/worlds/star-wars/entities/anakin-skywalker",
      ],
    ]);
  });

  it("labels the axis in the world's calendar, with year 0 on its configured side", () => {
    const { container } = renderChart();

    expect(tickLabels(container)).toEqual([
      "15 BBY",
      "10 BBY",
      "5 BBY",
      "0 BBY",
      "5 ABY",
    ]);
  });

  it("gives each start with this entity's age there, and the full sentence as the bar's title", () => {
    const { container } = renderChart();

    expect(
      [...container.querySelectorAll("[data-start-label]")].map(
        (label) => label.textContent,
      ),
    ).toEqual(["19 BBY, under a year old", "0 BBY, age 19"]);
    expect(
      [...container.querySelectorAll("[data-bar] > title")].map(
        (title) => title.textContent,
      ),
    ).toEqual([
      "Son of Anakin Skywalker, from 19 BBY to 4 ABY, under a year old",
      "Member of Rebel Alliance, from 0 BBY, age 19",
    ]);
  });

  it("spans the world's timeline range, so an open end at the latest start still shows a bar", () => {
    const { container } = render(
      <RelationshipChart
        worldSlug="star-wars"
        rows={[apprentice, son]}
        config={starWars({ start: -20, end: 10 })}
      />,
    );

    expect(tickLabels(container)).toEqual([
      "20 BBY",
      "10 BBY",
      "0 BBY",
      "10 ABY",
    ]);
    // 20 BBY to 10 ABY is 30 years: 4 ABY is 24 of them across.
    expect(barEdges(container)).toEqual([
      { left: expect.closeTo(3.333, 2), right: expect.closeTo(80, 6) },
      { left: expect.closeTo(80, 6), right: 100 },
    ]);
  });

  it("without a world range, spans the periods with room past an open end", () => {
    const { container } = renderChart();

    // The periods run from 19 BBY to 4 ABY, 23 years; the open end adds a
    // tenth of that, so the chart runs to 6.3 ABY, 25.3 years in all.
    expect(barEdges(container)).toEqual([
      { left: 0, right: expect.closeTo(90.909, 2) },
      { left: expect.closeTo(75.099, 2), right: 100 },
    ]);
  });

  it("treats a world range missing from the overview as unset", () => {
    // An overview cached from an API older than the range fields has no
    // start or end at all.
    const config = {
      ...starWars(),
      timelineStart: undefined,
      timelineEnd: undefined,
    } as unknown as TimelineConfig;
    const { container } = render(
      <RelationshipChart
        worldSlug="star-wars"
        rows={[membership, son]}
        config={config}
      />,
    );

    expect(tickLabels(container)).toEqual([
      "15 BBY",
      "10 BBY",
      "5 BBY",
      "0 BBY",
      "5 ABY",
    ]);
    expect(barEdges(container)).toEqual([
      { left: 0, right: expect.closeTo(90.909, 2) },
      { left: expect.closeTo(75.099, 2), right: 100 },
    ]);
  });

  it("labels a standard calendar's axis with years", () => {
    const standard: TimelineConfig = {
      timelineMode: "standard",
      timelineStart: null,
      timelineEnd: null,
      timelineLabelPrefix: null,
      timelineLabelSuffix: null,
      timelineBeforeZeroPrefix: null,
      timelineBeforeZeroSuffix: null,
      timelineZeroSide: "after",
    };
    const { container } = render(
      <RelationshipChart
        worldSlug="earth"
        rows={[
          {
            ...son,
            start: dateBound("2040-01-01", 2040),
            end: dateBound("2048-01-01", 2048),
            period: { start: 2040, end: 2048 },
          },
          {
            ...membership,
            start: dateBound("2042-01-01", 2042),
            period: { start: 2042, end: null },
          },
        ]}
        config={standard}
      />,
    );

    expect(tickLabels(container)).toEqual([
      "2040",
      "2042",
      "2044",
      "2046",
      "2048",
    ]);
    expect(
      [...container.querySelectorAll("[data-start-label]")].map(
        (label) => label.textContent,
      ),
    ).toEqual(["2040-01-01, under a year old", "2042-01-01, age 19"]);
  });

  it.each([
    {
      period: "seven tenths of a year",
      end: 1085.7,
      labels: ["Thaw 1085", "Highsun 1085", "Starday 1085"],
    },
    {
      period: "eight years",
      end: 1093,
      labels: ["1086", "1088", "1090", "1092"],
    },
  ])(
    "names months or whole years along $period of a calendar with its own months",
    ({ end, labels }) => {
      const { container } = render(
        <RelationshipChart
          worldSlug="star-wars"
          rows={[
            {
              ...membership,
              start: dateBound("1085", 1085),
              end: dateBound("later", end),
              period: { start: 1085, end },
            },
          ]}
          config={{
            ...starWars(),
            timelineLabelSuffix: null,
            timelineCalendar: hundredDays,
          }}
        />,
      );

      expect(tickLabels(container)).toEqual(labels);
    },
  );

  it.each([
    ["the standard calendar", "standard"],
    ["a custom calendar", "custom"],
  ])(
    "draws a relationship from a position too large to count in %s",
    (_, mode) => {
      const start = 1e17;
      const { container } = render(
        <RelationshipChart
          worldSlug="star-wars"
          rows={[
            {
              ...membership,
              start: dateBound("Long ago", -start),
              end: dateBound("far ahead", start),
              period: { start: -start, end: start },
            },
          ]}
          config={{ ...starWars(), timelineMode: mode }}
        />,
      );

      expect(barEdges(container)).toEqual([{ left: 0, right: 100 }]);
      expect(tickLabels(container)).toHaveLength(5);
    },
  );

  it("renders nothing when no relationship has a period", () => {
    const { container } = render(
      <RelationshipChart
        worldSlug="star-wars"
        rows={[twin]}
        config={starWars()}
      />,
    );

    expect(container).toBeEmptyDOMElement();
  });
});
