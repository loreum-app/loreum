import { describe, expect, it } from "vitest";
import { EMPTY_FILTERS } from "./browse";
import { buildGalaxyModel, type GalaxyModel } from "./model";
import {
  galaxyReducer,
  initialGalaxyState,
  keyToAction,
  type GalaxyAction,
  type GalaxyState,
} from "./state";
import { galaxyFixture } from "./test-fixtures";

// The fixture's range is -46 to 4, so the slider steps are 1 and 5 years.
const fx = galaxyFixture();
const model = buildGalaxyModel(fx);
const initial = initialGalaxyState(
  model,
  { focusId: null, year: null },
  { mobile: false },
);

function reduceWith(
  world: GalaxyModel,
  state: GalaxyState,
  ...actions: GalaxyAction[]
): GalaxyState {
  return actions.reduce(galaxyReducer(world, false), state);
}

function reduce(state: GalaxyState, ...actions: GalaxyAction[]): GalaxyState {
  return reduceWith(model, state, ...actions);
}

describe("initialGalaxyState", () => {
  it("starts at the end of the range with nothing focused and every panel open on desktop", () => {
    expect(initial).toEqual({
      focusId: null,
      history: [],
      hoverId: null,
      locateId: null,
      year: 4,
      playing: false,
      playBeat: 0,
      filters: EMPTY_FILTERS,
      sort: "connections",
      depth: 2,
      panels: { browser: true, detail: true },
      cinema: false,
      legend: true,
      connect: null,
      pendingConnection: null,
      sheet: null,
    });
  });

  it("opens the details drawer part way on mobile when the URL names a focus, and hides the legend", () => {
    const s = initialGalaxyState(
      model,
      { focusId: "luke", year: -19 },
      { mobile: true },
    );
    expect(s).toEqual({
      ...initial,
      focusId: "luke",
      year: -19,
      legend: false,
      sheet: { which: "details", snap: "part" },
    });
  });

  it("starts at year 0 in a world with no timeline", () => {
    const empty = buildGalaxyModel(
      galaxyFixture({ range: null, events: [], eras: [] }),
    );
    expect(
      initialGalaxyState(empty, { focusId: null, year: 12 }, { mobile: false })
        .year,
    ).toBe(0);
  });
});

describe("focus and history", () => {
  it("pushes the previous focus onto the history and goes back to it", () => {
    let s = reduce(
      initial,
      { type: "focus", id: "luke" },
      { type: "focus", id: "anakin" },
    );
    expect(s.history).toEqual(["luke"]);
    s = reduce(s, { type: "back" });
    expect([s.focusId, s.history]).toEqual(["luke", []]);
  });

  it("clears the hover and locate highlights when the focus changes", () => {
    const s = reduce(
      initial,
      { type: "hover", id: "leia" },
      { type: "locate", id: "tatooine" },
      { type: "focus", id: "luke" },
    );
    expect(s).toEqual({ ...initial, focusId: "luke" });
  });

  it("keeps each entity once in the history, most recent last", () => {
    const s = reduce(
      initial,
      { type: "focus", id: "luke" },
      { type: "focus", id: "leia" },
      { type: "focus", id: "luke" },
      { type: "focus", id: "anakin" },
    );
    expect([s.focusId, s.history]).toEqual(["anakin", ["leia", "luke"]]);
  });

  it("drops the newly focused entity from the history", () => {
    const s = reduce(
      initial,
      { type: "focus", id: "luke" },
      { type: "focus", id: "leia" },
      { type: "focus", id: "luke" },
    );
    expect([s.focusId, s.history]).toEqual(["luke", ["leia"]]);
  });

  it("keeps only the twelve most recent entries in the history", () => {
    const ids = Array.from({ length: 14 }, (_, i) => `e${i}`);
    const big = buildGalaxyModel(
      galaxyFixture({
        entities: ids.map((id) => ({ ...fx.entities[0]!, id, slug: id })),
        relationships: [],
      }),
    );
    const start = initialGalaxyState(
      big,
      { focusId: null, year: null },
      { mobile: false },
    );
    const s = reduceWith(
      big,
      start,
      ...ids.map((id): GalaxyAction => ({ type: "focus", id })),
    );
    expect([s.focusId, s.history]).toEqual([
      "e13",
      [
        "e1",
        "e2",
        "e3",
        "e4",
        "e5",
        "e6",
        "e7",
        "e8",
        "e9",
        "e10",
        "e11",
        "e12",
      ],
    ]);
  });

  it("refocuses without touching the history when asked not to push", () => {
    const s = reduce(
      initial,
      { type: "focus", id: "luke" },
      { type: "focus", id: "anakin", push: false },
    );
    expect([s.focusId, s.history]).toEqual(["anakin", []]);
  });

  it("clears the history along with the focus", () => {
    const s = reduce(
      initial,
      { type: "focus", id: "luke" },
      { type: "focus", id: "anakin" },
      { type: "focus", id: null },
    );
    expect(s).toEqual(initial);
  });

  it("ignores a focus on an entity the world doesn't have", () => {
    const s = reduce(initial, { type: "focus", id: "han-solo" });
    expect(s).toBe(initial);
  });

  it("leaves the state alone on back with an empty history", () => {
    const focused = reduce(initial, { type: "focus", id: "luke" });
    expect(reduce(focused, { type: "back" })).toBe(focused);
  });

  it("jumps to a breadcrumb and forgets the entries after it", () => {
    const s = reduce(
      initial,
      { type: "focus", id: "luke" },
      { type: "focus", id: "leia" },
      { type: "focus", id: "anakin" },
      { type: "crumb", index: 0 },
    );
    expect([s.focusId, s.history]).toEqual(["luke", []]);
  });

  it("clears the focus from the leading All breadcrumb", () => {
    const s = reduce(
      initial,
      { type: "focus", id: "luke" },
      { type: "focus", id: "leia" },
      { type: "crumb", index: -1 },
    );
    expect(s).toEqual(initial);
  });
});

describe("pick", () => {
  it("focuses the picked entity outside connect mode", () => {
    const s = reduce(initial, { type: "pick", id: "leia" });
    expect(s).toEqual({ ...initial, focusId: "leia" });
  });

  it("clears the focus and closes the browse drawer when empty space is picked", () => {
    const s = reduce(
      { ...initial, sheet: { which: "browse", snap: "full" } },
      { type: "focus", id: "luke" },
      { type: "pick", id: null },
    );
    expect(s).toEqual(initial);
  });

  it("keeps the details drawer open when empty space is picked", () => {
    const s = reduce(
      { ...initial, sheet: { which: "details", snap: "part" } },
      { type: "focus", id: "luke" },
      { type: "pick", id: null },
    );
    expect(s).toEqual({
      ...initial,
      sheet: { which: "details", snap: "part" },
    });
  });
});

describe("connect mode", () => {
  it("proposes a connection instead of refocusing when an entity is picked in connect mode", () => {
    const s = reduce(
      initial,
      { type: "focus", id: "luke" },
      { type: "startConnect" },
      { type: "pick", id: "rebels" },
    );
    expect(s).toEqual({
      ...initial,
      focusId: "luke",
      pendingConnection: { sourceId: "luke", targetId: "rebels" },
    });
  });

  it("stays in connect mode when the source itself is picked", () => {
    const s = reduce(
      initial,
      { type: "focus", id: "luke" },
      { type: "startConnect" },
      { type: "pick", id: "luke" },
    );
    expect([s.focusId, s.connect, s.pendingConnection]).toEqual([
      "luke",
      { sourceId: "luke" },
      null,
    ]);
  });

  it("stays in connect mode when empty space is picked", () => {
    const s = reduce(
      initial,
      { type: "focus", id: "luke" },
      { type: "startConnect" },
      { type: "pick", id: null },
    );
    expect([s.focusId, s.connect, s.pendingConnection]).toEqual([
      "luke",
      { sourceId: "luke" },
      null,
    ]);
  });

  it("cancels connect mode on a second Connect press", () => {
    const s = reduce(
      initial,
      { type: "focus", id: "luke" },
      { type: "startConnect" },
      { type: "startConnect" },
    );
    expect([s.focusId, s.connect, s.pendingConnection]).toEqual([
      "luke",
      null,
      null,
    ]);
  });

  it("does not enter connect mode with nothing focused", () => {
    expect(reduce(initial, { type: "startConnect" })).toBe(initial);
  });

  it("leaves connect mode when the focus moves to another entity", () => {
    const s = reduce(
      initial,
      { type: "focus", id: "luke" },
      { type: "startConnect" },
      { type: "focus", id: "leia" },
    );
    expect([s.focusId, s.connect]).toEqual(["leia", null]);
  });

  it("clears the proposed connection once the view has handled it", () => {
    const s = reduce(
      initial,
      { type: "focus", id: "luke" },
      { type: "startConnect" },
      { type: "pick", id: "rebels" },
      { type: "connectionHandled" },
    );
    expect(s).toEqual({ ...initial, focusId: "luke" });
  });

  it("cancels connect mode on request", () => {
    const s = reduce(
      initial,
      { type: "focus", id: "luke" },
      { type: "startConnect" },
      { type: "cancelConnect" },
    );
    expect(s).toEqual({ ...initial, focusId: "luke" });
  });
});

describe("escape", () => {
  it("lets Escape cancel connect mode, then cinema, then focus, in that order", () => {
    let s = reduce(
      initial,
      { type: "focus", id: "luke" },
      { type: "toggleCinema" },
      { type: "startConnect" },
    );
    s = reduce(s, { type: "escape" });
    expect([s.connect, s.cinema, s.focusId]).toEqual([null, true, "luke"]);
    s = reduce(s, { type: "escape" });
    expect([s.cinema, s.focusId]).toEqual([false, "luke"]);
    s = reduce(s, { type: "escape" });
    expect(s.focusId).toBeNull();
  });

  it("closes an open drawer once nothing is focused", () => {
    const s = reduce(
      { ...initial, sheet: { which: "details", snap: "full" } },
      { type: "escape" },
    );
    expect(s).toEqual(initial);
  });
});

describe("the slider year", () => {
  it("clamps stepping to the range and uses the large step with Shift", () => {
    const s = reduce(
      { ...initial, year: 2 },
      { type: "step", direction: 1, large: true },
    );
    expect(s.year).toBe(4);
  });

  it("steps to the next whole small step from a year between steps", () => {
    const back = reduce(
      { ...initial, year: -18.6 },
      { type: "step", direction: -1, large: false },
    );
    const forward = reduce(
      { ...initial, year: -18.6 },
      { type: "step", direction: 1, large: false },
    );
    expect([back.year, forward.year]).toEqual([-19, -18]);
  });

  it("stops playing when the year is stepped or set", () => {
    const playing = { ...initial, year: 0, playing: true };
    expect(
      reduce(playing, { type: "step", direction: 1, large: false }),
    ).toEqual({ ...initial, year: 1 });
    expect(reduce(playing, { type: "setYear", year: -60 })).toEqual({
      ...initial,
      year: -46,
    });
  });

  it("restarts from the beginning when play is pressed at the end of the range", () => {
    expect(reduce(initial, { type: "togglePlay" })).toEqual({
      ...initial,
      year: -46,
      playing: true,
    });
  });

  it("plays the whole range in twenty seconds", () => {
    const s = reduce(
      { ...initial, year: -46, playing: true },
      { type: "tick", seconds: 2 },
    );
    expect([s.year, s.playing]).toEqual([-41, true]);
  });

  it("stops playing at the end of the range", () => {
    const s = reduce(
      { ...initial, year: 3, playing: true },
      { type: "tick", seconds: 5 },
    );
    expect([s.year, s.playing]).toEqual([4, false]);
  });

  it("ignores ticks while paused", () => {
    const paused = { ...initial, year: -10 };
    expect(reduce(paused, { type: "tick", seconds: 1 })).toBe(paused);
  });

  it("plays in whole steps without easing when reduced motion is on", () => {
    const calm = galaxyReducer(model, true);
    const playing = { ...initial, year: -46, playing: true };
    const short = calm(playing, { type: "tick", seconds: 0.3 });
    expect(short).toEqual({ ...playing, playBeat: 0.3 });
    const beat = calm(short, { type: "tick", seconds: 0.3 });
    expect(beat).toEqual({ ...playing, year: -45, playBeat: 0.1 });
  });

  it("does nothing on time actions in a world with no timeline", () => {
    const empty = buildGalaxyModel(
      galaxyFixture({ range: null, events: [], eras: [] }),
    );
    const s = reduceWith(
      empty,
      initialGalaxyState(
        empty,
        { focusId: null, year: null },
        { mobile: false },
      ),
      { type: "step", direction: 1, large: false },
      { type: "togglePlay" },
      { type: "setYear", year: 3 },
    );
    expect([s.year, s.playing]).toEqual([0, false]);
  });
});

describe("browsing and layout", () => {
  it("sets and clears the filters, sort, and depth", () => {
    const filters = { ...EMPTY_FILTERS, types: ["CHARACTER" as const] };
    const set = reduce(
      initial,
      { type: "setFilters", filters },
      { type: "setSort", sort: "name" },
      { type: "setDepth", depth: "all" },
    );
    expect(set).toEqual({ ...initial, filters, sort: "name", depth: "all" });
    expect(reduce(set, { type: "clearFilters" })).toEqual({
      ...initial,
      sort: "name",
      depth: "all",
    });
  });

  it("toggles each panel, cinema mode, and the legend", () => {
    const s = reduce(
      initial,
      { type: "togglePanel", panel: "browser" },
      { type: "toggleCinema" },
      { type: "toggleLegend" },
    );
    expect(s).toEqual({
      ...initial,
      panels: { browser: false, detail: true },
      cinema: true,
      legend: false,
    });
  });

  it("opens and closes a drawer", () => {
    const open = reduce(initial, {
      type: "openSheet",
      which: "browse",
      snap: "full",
    });
    expect(open.sheet).toEqual({ which: "browse", snap: "full" });
    expect(reduce(open, { type: "closeSheet" })).toEqual(initial);
  });

  it("highlights and clears the located entity", () => {
    const located = reduce(initial, { type: "locate", id: "tatooine" });
    expect(located).toEqual({ ...initial, locateId: "tatooine" });
    expect(reduce(located, { type: "locate", id: null })).toEqual(initial);
  });
});

describe("reconcile", () => {
  it("clears a focus, connect source, and history entries that no longer exist after a reload", () => {
    const s0 = reduce(
      initial,
      { type: "focus", id: "tatooine" },
      { type: "focus", id: "luke" },
      { type: "startConnect" },
    );
    const reloaded = buildGalaxyModel(
      galaxyFixture({
        entities: fx.entities.filter(
          (e) => e.id !== "luke" && e.id !== "tatooine",
        ),
        relationships: fx.relationships.filter(
          (r) =>
            ![r.sourceEntityId, r.targetEntityId].some(
              (id) => id === "luke" || id === "tatooine",
            ),
        ),
      }),
    );
    const s = galaxyReducer(reloaded, false)(
      { ...s0, year: -5 },
      { type: "reconcile", model: reloaded },
    );
    expect([s.focusId, s.history, s.connect, s.year]).toEqual([
      null,
      [],
      null,
      -5,
    ]);
  });

  it("keeps the surviving history and drops a proposed connection to a removed entity", () => {
    const s0: GalaxyState = {
      ...initial,
      focusId: "leia",
      history: ["tatooine", "anakin"],
      hoverId: "tatooine",
      locateId: "tatooine",
      pendingConnection: { sourceId: "leia", targetId: "tatooine" },
    };
    const reloaded = buildGalaxyModel(
      galaxyFixture({
        entities: fx.entities.filter((e) => e.id !== "tatooine"),
        relationships: fx.relationships.filter(
          (r) => r.targetEntityId !== "tatooine",
        ),
      }),
    );
    const s = galaxyReducer(reloaded, false)(s0, {
      type: "reconcile",
      model: reloaded,
    });
    expect(s).toEqual({ ...initial, focusId: "leia", history: ["anakin"] });
  });

  it("clamps the year into a shorter range and stops play when the timeline goes away", () => {
    const shorter = buildGalaxyModel(
      galaxyFixture({ range: { start: -46, end: 0 } }),
    );
    expect(
      galaxyReducer(shorter, false)(initial, {
        type: "reconcile",
        model: shorter,
      }).year,
    ).toBe(0);
    const none = buildGalaxyModel(
      galaxyFixture({ range: null, events: [], eras: [] }),
    );
    expect(
      galaxyReducer(none, false)(
        { ...initial, year: -10, playing: true, playBeat: 0.2 },
        { type: "reconcile", model: none },
      ),
    ).toEqual({ ...initial, year: 0 });
  });
});

describe("keyToAction", () => {
  const press = (
    key: string,
    extra: Partial<Parameters<typeof keyToAction>[0]> = {},
    ctx: Parameters<typeof keyToAction>[1] = {
      editable: true,
      focusId: "luke",
    },
  ) =>
    keyToAction(
      { key, shiftKey: false, inTextField: false, onButton: false, ...extra },
      ctx,
    );

  it("maps the documented keys", () => {
    expect([
      press("/"),
      press("Escape"),
      press("ArrowLeft"),
      press("ArrowRight", { shiftKey: true }),
      press(" "),
      press("f"),
      press("Backspace"),
      press("c"),
    ]).toEqual([
      "focus-search",
      { type: "escape" },
      { type: "step", direction: -1, large: false },
      { type: "step", direction: 1, large: true },
      { type: "togglePlay" },
      { type: "toggleCinema" },
      { type: "back" },
      { type: "startConnect" },
    ]);
  });

  it("maps the capital letters the same way", () => {
    expect([
      press("F", { shiftKey: true }),
      press("C", { shiftKey: true }),
    ]).toEqual([{ type: "toggleCinema" }, { type: "startConnect" }]);
  });

  it("ignores keys typed into a text field except Escape", () => {
    const typed = { inTextField: true };
    expect(
      ["/", "ArrowLeft", " ", "f", "Backspace", "c"].map((key) =>
        press(key, typed),
      ),
    ).toEqual([null, null, null, null, null, null]);
    expect(press("Escape", typed)).toEqual({ type: "escape" });
  });

  it("ignores C on the wiki and when nothing is focused", () => {
    expect([
      press("c", {}, { editable: false, focusId: "luke" }),
      press("c", {}, { editable: true, focusId: null }),
    ]).toEqual([null, null]);
  });

  it("leaves Space to a focused button", () => {
    expect(press(" ", { onButton: true })).toBeNull();
  });

  it("leaves shortcuts held with Control, Alt, or Meta to the browser", () => {
    expect(
      ["c", "f", "ArrowLeft", "/"].map((key) =>
        press(key, { modifierKey: true }),
      ),
    ).toEqual([null, null, null, null]);
  });

  it("ignores keys without a shortcut", () => {
    expect([press("x"), press("Enter")]).toEqual([null, null]);
  });
});
