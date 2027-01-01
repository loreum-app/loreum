import { useState } from "react";
import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import type { CalendarDay } from "@loreum/references";
import { hundredDays, hundredDaysChart } from "@/lib/calendar-test-fixtures";
import { pageWith } from "@/lib/month-pages";
import { MonthGrid } from "./month-grid";

function Grid({
  start,
  last,
  onPick,
}: {
  start: CalendarDay;
  last?: CalendarDay;
  onPick: (day: CalendarDay) => void;
}) {
  const [page, setPage] = useState(pageWith(hundredDays, start));
  return (
    <MonthGrid
      calendar={hundredDaysChart}
      months={hundredDays}
      page={page}
      onPageChange={setPage}
      selected={start}
      onPick={onPick}
      last={last}
    />
  );
}

const day = (partId: string, number: number, year = 1182) => ({
  year,
  partId,
  day: number,
});
const press = (key: string) =>
  fireEvent.keyDown(document.activeElement!, { key });

describe("weekday columns", () => {
  function headers(days: string[]) {
    const months = { ...hundredDays, week: { ...hundredDays.week!, days } };
    render(
      <MonthGrid
        compact
        calendar={{ ...hundredDaysChart, months }}
        months={months}
        page={pageWith(months, day("m1", 1))}
        onPageChange={() => {}}
        selected={null}
      />,
    );
    return screen.getAllByRole("columnheader").map((cell) => [
      cell.getAttribute("aria-label"),
      // The narrow and the wide header are the same in a small grid.
      cell.firstElementChild!.textContent,
    ]);
  }

  it("shortens the names to letters that tell them apart", () => {
    expect(headers(["Starday", "Stoneday", "Restday"])).toEqual([
      ["Starday", "Sta"],
      ["Stoneday", "Sto"],
      ["Restday", "Res"],
    ]);
  });

  it("numbers weekdays that start alike", () => {
    expect(headers(["Weekday 1", "Weekday 2"])).toEqual([
      ["Weekday 1", "1"],
      ["Weekday 2", "2"],
    ]);
  });
});

describe("moving between days with the keyboard", () => {
  function renderAt(start: CalendarDay, last?: CalendarDay) {
    const onPick = vi.fn();
    render(<Grid start={start} last={last} onPick={onPick} />);
    screen
      .getAllByRole("button")
      .find((button) => button.tabIndex === 0)!
      .focus();
    return onPick;
  }

  it("moves by a day and by a week, through a day outside months and into the next month", () => {
    renderAt(day("m2", 25));
    press("ArrowDown");
    expect(document.activeElement).toHaveAccessibleName(
      /^30 Highsun 1182 AR, Restday/,
    );
    press("ArrowRight");
    expect(document.activeElement).toHaveAccessibleName(/^Starday 1182 AR/);
    press("ArrowRight");
    expect(document.activeElement).toHaveAccessibleName(
      /^1 Frostfall 1182 AR, Plowday/,
    );
    expect(
      screen.getByRole("grid", { name: "Frostfall 1182 AR" }),
    ).toBeInTheDocument();
  });

  it("turns to the month before with Page Up, across the year", () => {
    renderAt(day("m1", 30));
    press("PageUp");
    expect(document.activeElement).toHaveAccessibleName(
      /^30 Frostfall 1181 AR/,
    );
  });

  it("stops at the last day that can be shown", () => {
    const onPick = renderAt(day("m1", 3), day("m1", 4));
    press("ArrowRight");
    press("ArrowRight");
    expect(document.activeElement).toHaveAccessibleName(/^4 Thaw 1182 AR/);
    fireEvent.click(screen.getByRole("button", { name: /^5 Thaw/ }));
    expect(onPick).not.toHaveBeenCalled();
  });
});
