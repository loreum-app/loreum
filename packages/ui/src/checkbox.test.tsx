import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, describe, expect, it } from "vitest";
import { Checkbox } from "./checkbox";

// React warns when act() runs outside a test environment it recognises.
(
  globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }
).IS_REACT_ACT_ENVIRONMENT = true;

afterEach(() => {
  document.body.innerHTML = "";
});

describe("Checkbox", () => {
  // jsdom does no layout, so the class contract stands in for a measurement:
  // the box, 14 px inside its border, gets a hit area 8 px larger on every side,
  // 14 + 2 × 8 = 30 px.
  it("can be pressed in an area of 30 px without a label", () => {
    const host = document.createElement("div");
    document.body.append(host);
    const root = createRoot(host);
    act(() => {
      root.render(<Checkbox aria-label="Select the place" />);
    });

    const box = host.querySelector('[data-slot="checkbox"]');
    expect(box?.className.split(" ")).toEqual(
      expect.arrayContaining([
        "relative",
        "size-4",
        "after:absolute",
        "after:-inset-2",
      ]),
    );
    act(() => root.unmount());
  });
});
