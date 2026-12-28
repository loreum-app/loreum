import { fireEvent, render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { WikiOverview } from "@loreum/types";
import { hundredDays } from "@/lib/calendar-test-fixtures";
import { TimelineViews, type DatedWikiEvent } from "./timeline-views";

const calendar: WikiOverview["calendar"] = {
  mode: "custom",
  prefix: null,
  suffix: " AR",
  beforeZeroPrefix: null,
  beforeZeroSuffix: null,
  zeroSide: "after",
  start: null,
  end: null,
  timelineCalendar: hundredDays,
};

const feast: DatedWikiEvent = {
  id: "feast",
  name: "The feast",
  date: "5 Thaw 1182 AR",
  dateValue: 1182.04,
  dateWritten: "1182/m1/5",
  endDate: null,
  endDateValue: null,
  endDateWritten: null,
  significance: "moderate",
};

function renderViews(world: Partial<Pick<WikiOverview, "calendar">> = {}) {
  render(
    <TimelineViews
      events={[feast]}
      world={{ calendar, publicUntilAt: 1182.2, ...world }}
    >
      <p id="event-feast">The feast, at length</p>
    </TimelineViews>,
  );
}

describe("the wiki's timeline by month", () => {
  const scrollIntoView = vi.fn();
  beforeEach(() => {
    scrollIntoView.mockClear();
    Element.prototype.scrollIntoView = scrollIntoView;
  });

  it("leads from an event in the month to its text in the list", () => {
    renderViews();
    fireEvent.click(screen.getByRole("button", { name: "Month" }));
    expect(screen.queryByText("The feast, at length")).toBeNull();

    fireEvent.click(screen.getAllByRole("link", { name: /The feast/ })[0]!);
    expect(scrollIntoView.mock.contexts).toEqual([
      screen.getByText("The feast, at length"),
    ]);
  });

  it("stops at the month of the story cutoff", () => {
    renderViews();
    fireEvent.click(screen.getByRole("button", { name: "Month" }));
    expect(screen.getByRole("button", { name: "Next month" })).toBeDisabled();
  });

  it("shows only the list in a world without months", () => {
    renderViews({ calendar: { ...calendar, timelineCalendar: null } });
    expect(screen.queryByRole("button", { name: "Month" })).toBeNull();
    expect(screen.getByText("The feast, at length")).toBeVisible();
  });
});
