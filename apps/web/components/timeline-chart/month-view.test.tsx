import { fireEvent, render, screen, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { hundredDaysChart } from "@/lib/calendar-test-fixtures";
import type { MonthItem } from "@/lib/month-view";
import { MonthView } from "./month-view";

const item = (name: string, day: number): MonthItem => ({
  id: name,
  name,
  color: "red",
  placement: {
    start: Number((1182 + (day - 1) / 100).toFixed(6)),
    startWritten: `1182/m1/${day}`,
    end: null,
  },
});

describe("the month view", () => {
  it("adds an event on the day that is clicked, and opens the one that is clicked", () => {
    const onAddOn = vi.fn();
    const onOpen = vi.fn();
    render(
      <MonthView
        items={[item("Siege", 3)]}
        calendar={hundredDaysChart}
        onAddOn={onAddOn}
        onOpen={onOpen}
      />,
    );
    const grid = screen.getByRole("grid", { name: "Thaw 1182 AR" });
    fireEvent.click(
      within(grid).getByRole("button", {
        name: /^Add an event on 4 Thaw 1182 AR, Songday/,
      }),
    );
    expect(onAddOn).toHaveBeenCalledWith({
      value: 1182.03,
      written: "1182/m1/4",
    });
    fireEvent.click(within(grid).getByRole("button", { name: "Siege" }));
    expect(onOpen).toHaveBeenCalledWith("Siege");
  });

  it("says a day's events with the day", () => {
    render(
      <MonthView items={[item("Siege", 3)]} calendar={hundredDaysChart} />,
    );
    expect(
      screen.getByRole("button", {
        name: "3 Thaw 1182 AR, Marketday, Siege",
      }),
    ).toBeInTheDocument();
  });

  it("shows the rest of a busy day when asked", () => {
    const names = ["Siege", "Duel", "Feast", "Flood"];
    render(
      <MonthView
        items={names.map((name) => item(name, 3))}
        calendar={hundredDaysChart}
        onOpen={() => {}}
      />,
    );
    const grid = screen.getByRole("grid");
    const shown = () =>
      names.filter((name) => within(grid).queryByRole("button", { name }));
    expect(shown()).toEqual(["Siege", "Duel"]);
    fireEvent.click(within(grid).getByRole("button", { name: "2 more" }));
    expect(shown()).toEqual(names);
  });
});
