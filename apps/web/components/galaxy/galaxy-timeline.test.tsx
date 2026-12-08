import { act, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { GalaxyPayload } from "@loreum/types";
import { Slider } from "@loreum/ui/slider";
import { buildGalaxyModel } from "@/lib/galaxy/model";
import { initialGalaxyState, type GalaxyAction } from "@/lib/galaxy/state";
import { galaxyFixture } from "@/lib/galaxy/test-fixtures";
import { GalaxyTimeline } from "./galaxy-timeline";

function timelineProps(
  payload: GalaxyPayload,
  year: number | null,
  options: { playing?: boolean } = {},
) {
  const model = buildGalaxyModel(payload);
  const state = {
    ...initialGalaxyState(model, { focusId: null, year }, { mobile: false }),
    playing: options.playing ?? false,
  };
  const dispatch = vi.fn<(action: GalaxyAction) => void>();
  return { model, state, dispatch, compact: false };
}

const at = (year: number, options?: { playing?: boolean }) =>
  timelineProps(galaxyFixture(), year, options);

const noRange = timelineProps(
  galaxyFixture({ range: null, events: [], eras: [] }),
  null,
);

function bands() {
  return Array.from(
    document.querySelectorAll<HTMLElement>("[data-era-band]"),
  ).map((band) => ({
    name: band.dataset.eraBand,
    left: band.style.left,
    width: band.style.width,
  }));
}

function ticks() {
  return Array.from(
    document.querySelectorAll<HTMLElement>("[data-event-tick]"),
  ).map((tick) => ({
    name: tick.dataset.eventTick,
    left: tick.style.left,
    tall: tick.dataset.critical === "true",
  }));
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("GalaxyTimeline", () => {
  it("shows the year, the current era, and the events at the slider", () => {
    render(<GalaxyTimeline {...at(-19)} />);
    expect(screen.getByText("19 BBY")).toBeInTheDocument();
    expect(screen.getByText("Rise of the Empire")).toBeInTheDocument();
    expect(screen.getByText("Birth of the twins")).toBeInTheDocument();
  });

  it("draws era bands and event ticks across the whole range, critical events taller", () => {
    render(<GalaxyTimeline {...at(-19)} />);
    expect(bands()).toEqual([
      { name: "Rise of the Empire", left: "28%", width: "64%" },
      { name: "Galactic Civil War", left: "92%", width: "8%" },
    ]);
    expect(ticks()).toEqual([
      { name: "Birth of the twins", left: "54%", tall: true },
      { name: "Battle of Yavin", left: "92%", tall: true },
      { name: "Battle of Endor", left: "100%", tall: false },
    ]);
  });

  it("says Between eras outside every era and lists no events away from them", () => {
    render(<GalaxyTimeline {...at(-40)} />);
    expect(screen.getByText("40 BBY")).toBeInTheDocument();
    expect(screen.getByText("Between eras")).toBeInTheDocument();
    expect(
      screen.getByRole("list", { name: "Events at this year" }),
    ).toBeEmptyDOMElement();
  });

  it("disables play, step, and the slider in a world with no timeline", () => {
    render(<GalaxyTimeline {...noRange} />);
    expect(screen.getByText("No timeline yet")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Play" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "Step back" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "Step forward" })).toBeDisabled();
    expect(screen.getByLabelText("Story year")).toBeDisabled();
  });

  it("names its controls for assistive technology", () => {
    const { rerender } = render(<GalaxyTimeline {...at(-19)} />);
    expect(
      screen.getByRole("region", { name: "Timeline" }),
    ).toBeInTheDocument();
    expect(screen.getByLabelText("Story year")).toHaveAttribute(
      "aria-valuetext",
      "19 BBY",
    );
    expect(screen.getByRole("button", { name: "Step back" })).toBeEnabled();
    expect(screen.getByRole("button", { name: "Play" })).toBeEnabled();
    expect(screen.getByRole("button", { name: "Step forward" })).toBeEnabled();

    rerender(<GalaxyTimeline {...at(-19, { playing: true })} />);
    expect(screen.getByRole("button", { name: "Pause" })).toBeEnabled();
  });

  it("asks for play and one small step from its buttons", () => {
    const props = at(-19);
    render(<GalaxyTimeline {...props} />);
    fireEvent.click(screen.getByRole("button", { name: "Step back" }));
    fireEvent.click(screen.getByRole("button", { name: "Play" }));
    fireEvent.click(screen.getByRole("button", { name: "Step forward" }));
    expect(props.dispatch.mock.calls).toEqual([
      [{ type: "step", direction: -1, large: false }],
      [{ type: "togglePlay" }],
      [{ type: "step", direction: 1, large: false }],
    ]);
  });

  it("advances the year by the time between animation frames while playing", () => {
    const frames: FrameRequestCallback[] = [];
    vi.stubGlobal("requestAnimationFrame", (callback: FrameRequestCallback) => {
      frames.push(callback);
      return frames.length;
    });
    vi.stubGlobal("cancelAnimationFrame", () => {});
    const props = at(-19, { playing: true });
    render(<GalaxyTimeline {...props} />);

    act(() => frames.shift()!(1000));
    act(() => frames.shift()!(1050));
    act(() => frames.shift()!(1066));

    expect(props.dispatch.mock.calls).toEqual([
      [{ type: "tick", seconds: 0.05 }],
      [{ type: "tick", seconds: 0.016 }],
    ]);
  });

  it("advances at most a tenth of a second after the page was hidden", () => {
    const frames: FrameRequestCallback[] = [];
    vi.stubGlobal("requestAnimationFrame", (callback: FrameRequestCallback) => {
      frames.push(callback);
      return frames.length;
    });
    vi.stubGlobal("cancelAnimationFrame", () => {});
    const props = at(-19, { playing: true });
    render(<GalaxyTimeline {...props} />);

    act(() => frames.shift()!(1000));
    act(() => frames.shift()!(61_000));

    expect(props.dispatch.mock.calls).toEqual([
      [{ type: "tick", seconds: 0.1 }],
    ]);
  });

  it("requests no animation frames while paused", () => {
    const requestAnimationFrame = vi.fn(() => 1);
    vi.stubGlobal("requestAnimationFrame", requestAnimationFrame);
    render(<GalaxyTimeline {...at(-19)} />);
    expect(requestAnimationFrame).not.toHaveBeenCalled();
  });
});

describe("Slider", () => {
  // jsdom does no layout, so the class contract stands in for a measurement:
  // the 12 px thumb (size-3) gets a hit area 16 px larger on every side
  // (after:-inset-4) on touch screens, 12 + 2 × 16 = 44 px.
  it("gives its thumb a touch target of at least 44 px", () => {
    render(<Slider value={1} thumbProps={{ "aria-label": "Year" }} />);
    const thumb = document.querySelector('[data-slot="slider-thumb"]')!;
    expect(thumb.className.split(" ")).toEqual(
      expect.arrayContaining(["size-3", "pointer-coarse:after:-inset-4"]),
    );
  });
});
