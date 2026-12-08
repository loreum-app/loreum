import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, describe, expect, it } from "vitest";
import { Slider } from "./slider";

// React warns when act() runs outside a test environment it recognises.
(
  globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }
).IS_REACT_ACT_ENVIRONMENT = true;

afterEach(() => {
  document.body.innerHTML = "";
});

describe("Slider", () => {
  // jsdom does no layout, so the class contract stands in for a measurement:
  // the 12 px thumb (size-3) gets a hit area 16 px larger on every side
  // (after:-inset-4) on touch screens, 12 + 2 × 16 = 44 px.
  it("gives its thumb a touch target of at least 44 px on touch screens", () => {
    const host = document.createElement("div");
    document.body.append(host);
    const root = createRoot(host);
    act(() => {
      root.render(<Slider value={1} thumbProps={{ "aria-label": "Year" }} />);
    });

    const thumb = host.querySelector('[data-slot="slider-thumb"]');
    expect(thumb?.className.split(" ")).toEqual(
      expect.arrayContaining([
        "size-3",
        "after:absolute",
        "pointer-coarse:after:-inset-4",
      ]),
    );
    act(() => root.unmount());
  });
});
