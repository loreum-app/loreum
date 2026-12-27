import { act, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { SmoothHeight } from "./smooth-height";

/** The height the content has, which jsdom doesn't lay out. */
let contentHeight = 0;
let layOut = () => {};

/** Gives the content a height, and tells the page as a browser does. */
const grow = (px: number) => {
  contentHeight = px;
  act(() => layOut());
};

beforeEach(() => {
  vi.useFakeTimers();
  vi.stubGlobal(
    "ResizeObserver",
    class {
      constructor(tell: () => void) {
        layOut = tell;
      }
      observe() {}
      disconnect() {}
    },
  );
  vi.spyOn(HTMLElement.prototype, "offsetHeight", "get").mockImplementation(
    () => contentHeight,
  );
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const box = () => screen.getByText("content").closest("[data-slot]")!;

it("goes to the height of the new view, follows an editor that loads into it, and then lets it grow freely", () => {
  const { rerender } = render(
    <SmoothHeight view={false}>content</SmoothHeight>,
  );
  grow(40);
  expect((box() as HTMLElement).style.height).toBe("");

  contentHeight = 120;
  rerender(<SmoothHeight view={true}>content</SmoothHeight>);
  expect(box()).toHaveStyle({ height: "120px" });

  grow(300);
  expect(box()).toHaveStyle({ height: "300px" });

  act(() => vi.runAllTimers());
  expect((box() as HTMLElement).style.height).toBe("");
  grow(320);
  expect((box() as HTMLElement).style.height).toBe("");
});

it("hides what doesn't fit only while it slides", () => {
  const { rerender } = render(
    <SmoothHeight view={false}>content</SmoothHeight>,
  );
  grow(40);
  contentHeight = 120;
  rerender(<SmoothHeight view={true}>content</SmoothHeight>);
  expect((box() as HTMLElement).style.overflowY).toBe("clip");

  fireEvent.transitionEnd(box(), { propertyName: "height" });

  expect((box() as HTMLElement).style.overflowY).toBe("");
});

it("doesn't animate a change of the content while the view stays the same", () => {
  const { rerender } = render(
    <SmoothHeight view={false}>content</SmoothHeight>,
  );
  grow(40);

  contentHeight = 80;
  rerender(<SmoothHeight view={false}>content</SmoothHeight>);
  grow(80);

  expect((box() as HTMLElement).style.height).toBe("");
});
