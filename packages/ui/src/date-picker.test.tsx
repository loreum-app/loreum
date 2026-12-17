import { act, useState } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vitest";
import { DatePicker } from "./date-picker";

// React warns when act() runs outside a test environment it recognises.
(
  globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }
).IS_REACT_ACT_ENVIRONMENT = true;

let root: Root | null = null;

afterEach(() => {
  act(() => root?.unmount());
  root = null;
  document.body.innerHTML = "";
});

function day(year: number, month: number, date: number): Date {
  const value = new Date(0);
  value.setFullYear(year, month - 1, date);
  value.setHours(0, 0, 0, 0);
  return value;
}

/** Renders a picker that holds its value, as a form does. */
function renderPicker(initial: Date | undefined) {
  const onChange = vi.fn();
  const onUnreadableChange = vi.fn();
  function Form() {
    const [value, setValue] = useState(initial);
    return (
      <>
        <label htmlFor="founded">Founded</label>
        <DatePicker
          id="founded"
          value={value}
          onChange={(date) => {
            onChange(date);
            setValue(date);
          }}
          onUnreadableChange={onUnreadableChange}
        />
      </>
    );
  }
  const host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
  act(() => root!.render(<Form />));
  const input = document.getElementById("founded") as HTMLInputElement;
  return { input, onChange, onUnreadableChange };
}

/** Types text the way a person does, replacing what the field held. */
function type(input: HTMLInputElement, text: string) {
  const setValue = Object.getOwnPropertyDescriptor(
    HTMLInputElement.prototype,
    "value",
  )!.set!;
  act(() => {
    setValue.call(input, text);
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
}

function blur(input: HTMLInputElement) {
  act(() => {
    input.dispatchEvent(new FocusEvent("focusout", { bubbles: true }));
  });
}

function pressEnter(input: HTMLInputElement) {
  act(() => {
    input.dispatchEvent(
      new KeyboardEvent("keydown", { key: "Enter", bubbles: true }),
    );
  });
}

describe("DatePicker", () => {
  it("names the text input with its label and shows the value as text", () => {
    const { input } = renderPicker(day(1492, 3, 2));
    expect(input.tagName).toBe("INPUT");
    expect(input.value).toBe("2 March 1492");
  });

  it("reports a typed date as soon as it reads as one, before the field loses focus", () => {
    const { input, onChange } = renderPicker(undefined);
    type(input, "1492-3-2");

    expect(onChange.mock.calls).toEqual([[day(1492, 3, 2)]]);
    expect(input.value).toBe("1492-3-2");
  });

  it("shows a typed date in the field's format on blur without reporting it again", () => {
    const { input, onChange } = renderPicker(undefined);
    type(input, "1492-3-2");
    blur(input);

    expect(onChange.mock.calls).toEqual([[day(1492, 3, 2)]]);
    expect(input.value).toBe("2 March 1492");
    expect(input.getAttribute("aria-invalid")).toBe("false");
  });

  it("shows a typed date in the field's format on Enter", () => {
    const { input, onChange } = renderPicker(day(1492, 3, 2));
    type(input, "March 9, 1492");
    pressEnter(input);

    expect(onChange.mock.calls).toEqual([[day(1492, 3, 9)]]);
    expect(input.value).toBe("9 March 1492");
  });

  it("tells the form while the text is not a date, and again when it reads as one", () => {
    const { input, onChange, onUnreadableChange } = renderPicker(
      day(1492, 6, 10),
    );
    expect(onUnreadableChange.mock.calls).toEqual([[false]]);

    type(input, "31 June 1492");
    expect(onUnreadableChange.mock.calls).toEqual([[false], [true]]);
    expect(onChange).not.toHaveBeenCalled();
    // The hint waits until the author leaves the field.
    expect(input.getAttribute("aria-invalid")).toBe("false");

    type(input, "30 June 1492");
    expect(onUnreadableChange.mock.calls).toEqual([[false], [true], [false]]);
    expect(onChange.mock.calls).toEqual([[day(1492, 6, 30)]]);
  });

  it("accepts a year far outside the calendar's range", () => {
    const { input, onChange } = renderPicker(undefined);
    type(input, "2 March 92");
    blur(input);

    expect(onChange.mock.calls).toEqual([[day(92, 3, 2)]]);
    expect(input.value).toBe("2 March 92");
  });

  it("keeps the last date and marks the field invalid when the text is not a date", () => {
    const { input, onChange } = renderPicker(day(1492, 3, 2));
    type(input, "31 February 1492");
    blur(input);

    expect(onChange).not.toHaveBeenCalled();
    expect(input.value).toBe("31 February 1492");
    expect(input.getAttribute("aria-invalid")).toBe("true");
    const hint = document.getElementById(
      input.getAttribute("aria-describedby")!,
    );
    expect(hint?.textContent).toBe("Type a date like 2 March 1492");

    type(input, "3 March 1492");
    expect(input.getAttribute("aria-invalid")).toBe("false");
    blur(input);
    expect(onChange.mock.calls).toEqual([[day(1492, 3, 3)]]);
    expect(input.getAttribute("aria-invalid")).toBe("false");
    expect(input.hasAttribute("aria-describedby")).toBe(false);
  });

  it("clears the value when the text is cleared", () => {
    const { input, onChange } = renderPicker(day(1492, 3, 2));
    type(input, "");

    expect(onChange.mock.calls).toEqual([[undefined]]);
    blur(input);
    expect(onChange.mock.calls).toEqual([[undefined]]);
    expect(input.getAttribute("aria-invalid")).toBe("false");
  });

  it("does not report a change when the text is left as it was", () => {
    const { input, onChange } = renderPicker(day(1492, 3, 2));
    blur(input);
    expect(onChange).not.toHaveBeenCalled();
  });

  it("picks a date from the calendar button", async () => {
    const { input, onChange } = renderPicker(day(1492, 3, 2));
    const button = document.querySelector<HTMLButtonElement>(
      'button[aria-label="Choose from a calendar"]',
    )!;
    await act(async () => button.click());

    const fifteenth = [...document.querySelectorAll("button")].find((b) =>
      b.getAttribute("aria-label")?.includes("March 15th, 1492"),
    );
    expect(fifteenth).toBeDefined();
    await act(async () => fifteenth!.click());

    expect(onChange.mock.calls).toEqual([[day(1492, 3, 15)]]);
    expect(input.value).toBe("15 March 1492");
  });
});
