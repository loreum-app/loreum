import { act, fireEvent, render, screen } from "@testing-library/react";
import { useMemo, useReducer, useState } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { GalaxyPayload } from "@loreum/types";
import { buildGalaxyModel } from "@/lib/galaxy/model";
import {
  galaxyReducer,
  initialGalaxyState,
  type GalaxyAction,
} from "@/lib/galaxy/state";
import { galaxyFixture } from "@/lib/galaxy/test-fixtures";
import { GalaxyTimeline, type GalaxyTimelineProps } from "./galaxy-timeline";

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

/**
 * Holds requested animation frames until the test runs them, and records
 * which ones the component cancels.
 */
function stubAnimationFrames() {
  let nextId = 0;
  const queue = new Map<number, FrameRequestCallback>();
  const cancelled: number[] = [];
  vi.stubGlobal("requestAnimationFrame", (callback: FrameRequestCallback) => {
    nextId += 1;
    queue.set(nextId, callback);
    return nextId;
  });
  vi.stubGlobal("cancelAnimationFrame", (id: number) => {
    cancelled.push(id);
    queue.delete(id);
  });
  return {
    /** Runs the oldest pending frame at the given timestamp. */
    run(time: number) {
      const [id, callback] = queue.entries().next().value!;
      queue.delete(id);
      act(() => callback(time));
    },
    pending: () => [...queue.keys()],
    cancelled: () => [...cancelled],
  };
}

const shownYear = () =>
  screen.getByLabelText("Story year").getAttribute("aria-valuetext");

/** The timeline driven by the real reducer, playing from 19 BBY. */
function PlayingTimeline({ reducedMotion }: { reducedMotion: boolean }) {
  const model = useMemo(() => buildGalaxyModel(galaxyFixture()), []);
  const reducer = useMemo(
    () => galaxyReducer(model, { reducedMotion, editable: false }),
    [model, reducedMotion],
  );
  const [state, dispatch] = useReducer(reducer, null, () => ({
    ...initialGalaxyState(
      model,
      { focusId: null, year: -19 },
      { mobile: false },
    ),
    playing: true,
  }));
  return (
    <GalaxyTimeline
      model={model}
      state={state}
      dispatch={dispatch}
      compact={false}
    />
  );
}

afterEach(() => {
  vi.unstubAllGlobals();
});

/** The timeline with its range shown and hidden by its own button. */
function RangedTimeline(
  props: Omit<GalaxyTimelineProps, "rangeOpen" | "onRangeOpenChange">,
) {
  const [rangeOpen, setRangeOpen] = useState(false);
  return (
    <GalaxyTimeline
      {...props}
      rangeOpen={rangeOpen}
      onRangeOpenChange={setRangeOpen}
    />
  );
}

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

  it("fits the era bands and event ticks to a zoomed range, leaving out events past its ends", () => {
    const model = buildGalaxyModel(galaxyFixture(), { start: -20, end: 0 });
    render(<GalaxyTimeline {...at(-19)} model={model} />);
    expect(bands()).toEqual([
      { name: "Rise of the Empire", left: "0%", width: "100%" },
    ]);
    expect(ticks()).toEqual([
      { name: "Birth of the twins", left: "5%", tall: true },
      { name: "Battle of Yavin", left: "100%", tall: true },
    ]);
  });

  it("zooms the slider to the range the reader types", () => {
    const onViewRange = vi.fn();
    render(<RangedTimeline {...at(-19)} onViewRange={onViewRange} />);
    expect(screen.getByRole("button", { name: "Show all" })).toBeDisabled();

    fireEvent.click(screen.getByRole("button", { name: "Time range" }));
    fireEvent.change(screen.getByLabelText("From"), {
      target: { value: "-20" },
    });
    fireEvent.change(screen.getByLabelText("To"), { target: { value: "-10" } });
    expect(screen.getByText("20 BBY to 10 BBY")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Zoom to range" }));

    expect(onViewRange.mock.calls).toEqual([[{ start: -20, end: -10 }]]);
  });

  it("moves focus to Play when Show all leaves a tight row", () => {
    const zoomedIn = at(-19);
    const model = buildGalaxyModel(galaxyFixture(), { start: -20, end: -10 });
    const { rerender } = render(
      <GalaxyTimeline
        {...zoomedIn}
        model={model}
        compact
        row="tight"
        onViewRange={() =>
          rerender(
            <GalaxyTimeline
              {...zoomedIn}
              compact
              row="tight"
              onViewRange={vi.fn()}
            />,
          )
        }
      />,
    );
    const showAll = screen.getByRole("button", { name: "Show all" });
    showAll.focus();
    fireEvent.click(showAll);
    expect(showAll).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Play" })).toBe(
      document.activeElement,
    );
  });

  it("won't zoom to a range that ends before it starts", () => {
    render(<RangedTimeline {...at(-19)} onViewRange={vi.fn()} />);
    fireEvent.click(screen.getByRole("button", { name: "Time range" }));
    fireEvent.change(screen.getByLabelText("To"), {
      target: { value: "-50" },
    });
    expect(
      screen.getByRole("button", { name: "Zoom to range" }),
    ).toBeDisabled();
  });

  it("shows the whole timeline again with Show all while zoomed", () => {
    const onViewRange = vi.fn();
    const model = buildGalaxyModel(galaxyFixture(), { start: -20, end: 0 });
    render(
      <GalaxyTimeline {...at(-19)} model={model} onViewRange={onViewRange} />,
    );
    fireEvent.click(screen.getByRole("button", { name: "Show all" }));
    expect(onViewRange.mock.calls).toEqual([[null]]);
  });

  it("keeps focus in the range form after a zoom and on the zoom button after Show all", () => {
    function ZoomingTimeline() {
      const [viewRange, setViewRange] = useState<{
        start: number;
        end: number;
      } | null>(null);
      const model = useMemo(
        () => buildGalaxyModel(galaxyFixture(), viewRange),
        [viewRange],
      );
      const { state, dispatch } = timelineProps(galaxyFixture(), -19);
      return (
        <RangedTimeline
          model={model}
          state={state}
          dispatch={dispatch}
          compact={false}
          onViewRange={setViewRange}
        />
      );
    }
    render(<ZoomingTimeline />);
    fireEvent.click(screen.getByRole("button", { name: "Time range" }));
    const from = screen.getByLabelText("From");
    fireEvent.change(from, { target: { value: "-20" } });
    fireEvent.change(screen.getByLabelText("To"), {
      target: { value: "-10" },
    });
    from.focus();
    fireEvent.submit(from.closest("form")!);

    expect(document.activeElement).toBe(screen.getByLabelText("From"));
    expect(ticks().map((tick) => tick.name)).toEqual(["Birth of the twins"]);

    const showAll = screen.getByRole("button", { name: "Show all" });
    showAll.focus();
    fireEvent.click(showAll);

    expect(showAll).toBeDisabled();
    expect(document.activeElement).toBe(
      screen.getByRole("button", { name: "Time range" }),
    );
    // The fields show the whole timeline again.
    expect(
      [screen.getByLabelText("From"), screen.getByLabelText("To")].map(
        (field) => (field as HTMLInputElement).value,
      ),
    ).toEqual(["-46", "4"]);
  });

  it("says Between eras outside every era and lists no events away from them", () => {
    render(<GalaxyTimeline {...at(-40)} />);
    expect(screen.getByText("40 BBY")).toBeInTheDocument();
    expect(screen.getByText("Between eras")).toBeInTheDocument();
    expect(
      screen.getByRole("list", { name: "Events at this year" }),
    ).toBeEmptyDOMElement();
  });

  it("says nothing about eras in a world that has none", () => {
    const model = buildGalaxyModel(galaxyFixture({ eras: [] }));
    render(<GalaxyTimeline {...at(-40)} model={model} />);
    expect(screen.getByText("40 BBY")).toBeInTheDocument();
    expect(screen.queryByText("Between eras")).not.toBeInTheDocument();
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
    const frames = stubAnimationFrames();
    const props = at(-19, { playing: true });
    render(<GalaxyTimeline {...props} />);

    frames.run(1000);
    frames.run(1050);
    frames.run(1066);

    expect(props.dispatch.mock.calls).toEqual([
      [{ type: "tick", seconds: 0.05 }],
      [{ type: "tick", seconds: 0.016 }],
    ]);
  });

  it("advances at most a tenth of a second after the page was hidden", () => {
    const frames = stubAnimationFrames();
    const props = at(-19, { playing: true });
    render(<GalaxyTimeline {...props} />);

    frames.run(1000);
    frames.run(61_000);

    expect(props.dispatch.mock.calls).toEqual([
      [{ type: "tick", seconds: 0.1 }],
    ]);
  });

  it("requests no animation frames while paused", () => {
    const frames = stubAnimationFrames();
    render(<GalaxyTimeline {...at(-19)} />);
    expect(frames.pending()).toEqual([]);
  });

  it("cancels its pending frame when play pauses", () => {
    const frames = stubAnimationFrames();
    const { rerender } = render(
      <GalaxyTimeline {...at(-19, { playing: true })} />,
    );
    frames.run(1000);
    const [pending] = frames.pending();

    rerender(<GalaxyTimeline {...at(-19)} />);

    expect(frames.cancelled()).toEqual([pending]);
    expect(frames.pending()).toEqual([]);
  });

  it("cancels its pending frame when it unmounts while playing", () => {
    const frames = stubAnimationFrames();
    const { unmount } = render(
      <GalaxyTimeline {...at(-19, { playing: true })} />,
    );
    frames.run(1000);
    const [pending] = frames.pending();

    unmount();

    expect(frames.cancelled()).toEqual([pending]);
    expect(frames.pending()).toEqual([]);
  });

  it("steps one year per half second with reduced motion, holding the year between beats", () => {
    const frames = stubAnimationFrames();
    render(<PlayingTimeline reducedMotion />);
    const shownYears: (string | null)[] = [];
    // A frame every 0.1 s: the first sets the clock, then five ticks make one beat.
    for (const time of [1000, 1100, 1200, 1300, 1400, 1500]) {
      frames.run(time);
      shownYears.push(shownYear());
    }
    expect(shownYears).toEqual([
      "19 BBY",
      "19 BBY",
      "19 BBY",
      "19 BBY",
      "19 BBY",
      "18 BBY",
    ]);
  });

  it("moves the year smoothly without reduced motion", () => {
    const frames = stubAnimationFrames();
    render(<PlayingTimeline reducedMotion={false} />);
    frames.run(1000);
    frames.run(1100);
    frames.run(1200);
    // The 50-year range plays in 20 s: 2.5 years a second.
    expect(shownYear()).toBe("18.5 BBY");
  });

  it("lets taps on the era bands and event ticks through to the slider beneath", () => {
    render(<GalaxyTimeline {...at(-19)} />);
    const layers = Array.from(
      document.querySelectorAll<HTMLElement>("[data-timeline-layer]"),
    ).map((layer) => ({
      layer: layer.dataset.timelineLayer,
      passesTaps: layer.classList.contains("pointer-events-none"),
    }));
    expect(layers).toEqual([
      { layer: "ticks", passesTaps: true },
      { layer: "bands", passesTaps: true },
    ]);
  });
});
