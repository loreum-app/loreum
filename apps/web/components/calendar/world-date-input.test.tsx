import { useState } from "react";
import {
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { hundredDaysChart } from "@/lib/calendar-test-fixtures";
import type { WorldDate } from "@/lib/world-dates";
import { WorldDateInput } from "./world-date-input";

function Field({
  initial,
  onChange,
}: {
  initial: WorldDate | null;
  onChange: (date: WorldDate | null) => void;
}) {
  const [value, setValue] = useState(initial);
  return (
    <>
      <label htmlFor="date">Date</label>
      <WorldDateInput
        id="date"
        value={value}
        calendar={hundredDaysChart}
        onChange={(date) => {
          setValue(date);
          onChange(date);
        }}
      />
    </>
  );
}

function renderField(initial: WorldDate | null = null) {
  const onChange = vi.fn();
  render(<Field initial={initial} onChange={onChange} />);
  return { onChange, input: screen.getByRole("textbox", { name: "Date" }) };
}

describe("a date in a calendar with months", () => {
  it("reads the typed words and says how it read them", () => {
    const { input, onChange } = renderField();
    fireEvent.change(input, { target: { value: "1 highsun 1182" } });
    expect(onChange).toHaveBeenLastCalledWith({
      value: 1182.3,
      written: "1182/m2/1",
    });
    expect(input).toHaveAccessibleDescription(
      "1 Highsun 1182 AR · Plowday · Selda: full moon",
    );
  });

  it("leaves a plain number a plain number when the author only passes through", () => {
    const { input, onChange } = renderField({ value: 1182, written: null });
    fireEvent.focus(input);
    fireEvent.blur(input);
    expect(input).toHaveValue("1182 AR");
    expect(onChange).not.toHaveBeenCalled();
  });

  it("says what to type once the author leaves text that is not a date", () => {
    const { input, onChange } = renderField();
    fireEvent.change(input, { target: { value: "31 Thaw 1182" } });
    expect(input).toBeValid();
    fireEvent.blur(input);
    expect(input).toBeInvalid();
    expect(input).toHaveAccessibleDescription(
      "Type a date like 2 Thaw 1182, Thaw 1182, or 1182",
    );
    expect(onChange).not.toHaveBeenCalled();
  });

  it("opens its popup on the date's own day", async () => {
    renderField({ value: 1182.93, written: "1182/m4/14" });
    fireEvent.click(
      screen.getByRole("button", { name: "Choose from a calendar" }),
    );
    await waitFor(() =>
      expect(document.activeElement).toHaveAccessibleName(
        /^14 Frostfall 1182 AR/,
      ),
    );
  });

  it("offers a day, the month, a season, or the year from its popup", async () => {
    const { input, onChange } = renderField({
      value: 1182.61,
      written: "1182/m4",
    });
    const open = () =>
      fireEvent.click(
        screen.getByRole("button", { name: "Choose from a calendar" }),
      );

    open();
    const popup = await screen.findByRole("dialog");
    fireEvent.click(
      within(popup).getByRole("button", { name: /^14 Frostfall 1182/ }),
    );
    expect(input).toHaveValue("14 Frostfall 1182 AR");

    open();
    fireEvent.click(await screen.findByRole("button", { name: "Only Winter" }));
    expect(input).toHaveValue("Winter 1182 AR");

    open();
    fireEvent.click(
      await screen.findByRole("button", { name: "Only the year" }),
    );
    expect(onChange).toHaveBeenLastCalledWith({ value: 1182, written: "1182" });
  });
});
