import { describe, expect, it } from "vitest";
import { render, screen } from "@testing-library/react";
import type { RelationshipBound } from "@loreum/types";
import type { SideRow } from "@/components/relationships/relationship-text";
import { chartCalendar } from "@/lib/timeline-chart/calendar";
import { RelationshipChart } from "./relationship-chart";

function dateBound(date: string, dateValue: number): RelationshipBound {
  return {
    eventId: null,
    eventName: null,
    eventDate: null,
    date,
    dateValue,
    needsEvent: false,
  };
}

const starWarsCalendar = chartCalendar({
  timelineMode: "custom",
  timelineStart: null,
  timelineEnd: null,
  timelineLabelPrefix: null,
  timelineLabelSuffix: " ABY",
  timelineBeforeZeroPrefix: null,
  timelineBeforeZeroSuffix: " BBY",
  timelineZeroSide: "before",
});

// Luke Skywalker's relationships, read from his side.
const membership: SideRow = {
  id: "membership",
  side: "source",
  kind: "membership",
  label: "Member of",
  oneWay: false,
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
const twin: SideRow = {
  id: "twin",
  side: "source",
  kind: "general",
  label: "Brother of",
  oneWay: false,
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
      calendar={starWarsCalendar}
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

  it("labels the axis in the world's calendar, with year 0 on its configured side", () => {
    const { container } = renderChart();

    expect(
      [...container.querySelectorAll("[data-axis-tick]")].map(
        (tick) => tick.textContent,
      ),
    ).toEqual(["15 BBY", "10 BBY", "5 BBY", "0 BBY"]);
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

  it("spans the range of the periods and runs an open end to the chart's edge", () => {
    const { container } = renderChart();
    // Bars are placed in percent of the chart's width.
    const percent = (value: string | null) => Number(value?.replace("%", ""));
    const bars = [...container.querySelectorAll("[data-bar]")].map((bar) => {
      const x = percent(bar.getAttribute("x"));
      return { left: x, right: x + percent(bar.getAttribute("width")) };
    });

    // The range is 19 BBY to 4 ABY, so 0 BBY is 19 of its 23 years across.
    expect(bars).toEqual([
      { left: 0, right: 100 },
      { left: expect.closeTo(82.609, 2), right: 100 },
    ]);
  });

  it("renders nothing when no relationship has a period", () => {
    const { container } = render(
      <RelationshipChart
        worldSlug="star-wars"
        rows={[twin]}
        calendar={starWarsCalendar}
      />,
    );

    expect(container).toBeEmptyDOMElement();
  });
});
