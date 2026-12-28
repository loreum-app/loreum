import { describe, expect, it } from "vitest";
import { EMPTY_FILTERS } from "./browse";
import { buildGalaxyModel, pairKey, type GalaxyModel } from "./model";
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
  return actions.reduce(
    galaxyReducer(world, { reducedMotion: false, editable: true }),
    state,
  );
}

function reduce(state: GalaxyState, ...actions: GalaxyAction[]): GalaxyState {
  return reduceWith(model, state, ...actions);
}

/** A reducer for a reloaded model, in the workspace without reduced motion. */
function reducerFor(world: GalaxyModel) {
  return galaxyReducer(world, { reducedMotion: false, editable: true });
}

describe("initialGalaxyState", () => {
  it("starts at the end of the range with nothing focused and every panel open on desktop", () => {
    expect(initial).toEqual({
      focusId: null,
      history: [],
      hoverId: null,
      hoverLine: null,
      locateId: null,
      locateRequest: 0,
      year: 4,
      playing: false,
      playBeat: 0,
      filters: EMPTY_FILTERS,
      sort: "connections",
      depth: 2,
      panels: { browser: true, detail: true },
      fullScreen: false,
      legend: true,
      connect: null,
      pendingConnection: null,
      sheet: null,
      arrangement: "sphere",
      faceViewRequest: 0,
      frameRequest: 0,
      zoomSteps: 0,
      zoomLimit: null,
    });
  });

  it("starts in the disc arrangement when the URL asks for it", () => {
    const s = initialGalaxyState(
      model,
      { focusId: "luke", year: null, arrangement: "disc" },
      { mobile: false },
    );
    expect(s).toEqual({ ...initial, focusId: "luke", arrangement: "disc" });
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
    expect(s).toEqual({ ...initial, focusId: "anakin", history: ["luke"] });
    s = reduce(s, { type: "back" });
    expect(s).toEqual({ ...initial, focusId: "luke" });
  });

  it("clears the hover and locate highlights when the focus changes", () => {
    const s = reduce(
      initial,
      { type: "hover", id: "leia" },
      { type: "locate", id: "tatooine" },
      { type: "focus", id: "luke" },
    );
    expect(s).toEqual({ ...initial, focusId: "luke", locateRequest: 1 });
  });

  it("clears the hovered relationship line when the focus changes", () => {
    const s = reduce(
      initial,
      { type: "hoverLine", key: pairKey("luke", "leia") },
      { type: "focus", id: "luke" },
    );
    expect(s).toEqual({ ...initial, focusId: "luke" });
  });

  it("ignores a hovered line that is already the hovered one", () => {
    const hovering = reduce(initial, {
      type: "hoverLine",
      key: pairKey("luke", "leia"),
    });
    expect(hovering).toEqual({
      ...initial,
      hoverLine: pairKey("luke", "leia"),
    });
    expect(
      reduce(hovering, { type: "hoverLine", key: pairKey("luke", "leia") }),
    ).toBe(hovering);
  });

  it("keeps each entity once in the history, most recent last", () => {
    const s = reduce(
      initial,
      { type: "focus", id: "luke" },
      { type: "focus", id: "leia" },
      { type: "focus", id: "luke" },
      { type: "focus", id: "anakin" },
    );
    expect(s).toEqual({
      ...initial,
      focusId: "anakin",
      history: ["leia", "luke"],
    });
  });

  it("drops the newly focused entity from the history", () => {
    const s = reduce(
      initial,
      { type: "focus", id: "luke" },
      { type: "focus", id: "leia" },
      { type: "focus", id: "luke" },
    );
    expect(s).toEqual({ ...initial, focusId: "luke", history: ["leia"] });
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
    expect(s).toEqual({
      ...start,
      focusId: "e13",
      history: [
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
    });
  });

  it("refocuses without touching the history when asked not to push", () => {
    const s = reduce(
      initial,
      { type: "focus", id: "luke" },
      { type: "focus", id: "anakin", push: false },
    );
    expect(s).toEqual({ ...initial, focusId: "anakin" });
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
    expect(s).toEqual({ ...initial, focusId: "luke" });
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

  it("closes the details drawer when the focus clears, since it has nothing to show", () => {
    const s = reduce(
      { ...initial, sheet: { which: "details", snap: "part" } },
      { type: "focus", id: "luke" },
      { type: "pick", id: null },
    );
    expect(s).toEqual(initial);
  });

  it("keeps the browse drawer open when the focus clears by Escape", () => {
    const s = reduce(
      { ...initial, sheet: { which: "browse", snap: "full" } },
      { type: "focus", id: "luke" },
      { type: "escape" },
    );
    expect(s).toEqual({ ...initial, sheet: { which: "browse", snap: "full" } });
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
    expect(s).toEqual({
      ...initial,
      focusId: "luke",
      connect: { sourceId: "luke" },
    });
  });

  it("stays in connect mode when empty space is picked", () => {
    const s = reduce(
      initial,
      { type: "focus", id: "luke" },
      { type: "startConnect" },
      { type: "pick", id: null },
    );
    expect(s).toEqual({
      ...initial,
      focusId: "luke",
      connect: { sourceId: "luke" },
    });
  });

  it("cancels connect mode on a second Connect press", () => {
    const s = reduce(
      initial,
      { type: "focus", id: "luke" },
      { type: "startConnect" },
      { type: "startConnect" },
    );
    expect(s).toEqual({ ...initial, focusId: "luke" });
  });

  it("does not enter connect mode with nothing focused", () => {
    expect(reduce(initial, { type: "startConnect" })).toBe(initial);
  });

  it("does not enter connect mode on the read-only wiki", () => {
    const wiki = galaxyReducer(model, {
      reducedMotion: false,
      editable: false,
    });
    const focused = reduce(initial, { type: "focus", id: "luke" });
    expect(wiki(focused, { type: "startConnect" })).toBe(focused);
  });

  it("focuses a picked entity on the read-only wiki even if connect mode was somehow on", () => {
    const wiki = galaxyReducer(model, {
      reducedMotion: false,
      editable: false,
    });
    const s = wiki(
      { ...initial, focusId: "luke", connect: { sourceId: "luke" } },
      { type: "pick", id: "rebels" },
    );
    expect(s).toEqual({ ...initial, focusId: "rebels", history: ["luke"] });
  });

  it("leaves connect mode when the focus moves to another entity", () => {
    const s = reduce(
      initial,
      { type: "focus", id: "luke" },
      { type: "startConnect" },
      { type: "focus", id: "leia" },
    );
    expect(s).toEqual({ ...initial, focusId: "leia", history: ["luke"] });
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

  it("ends connect mode when full screen starts", () => {
    const s = reduce(
      initial,
      { type: "focus", id: "luke" },
      { type: "startConnect" },
      { type: "toggleFullScreen" },
    );
    expect(s).toEqual({ ...initial, focusId: "luke", fullScreen: true });
  });

  it("does not enter connect mode in full screen", () => {
    const fullScreen = reduce(
      initial,
      { type: "focus", id: "luke" },
      { type: "toggleFullScreen" },
    );
    expect(reduce(fullScreen, { type: "startConnect" })).toBe(fullScreen);
  });

  it("stays in connect mode when the details drawer closes, so the owner can pick on the map", () => {
    const s = reduce(
      { ...initial, sheet: { which: "details", snap: "part" } },
      { type: "focus", id: "luke" },
      { type: "startConnect" },
      { type: "closeSheet" },
    );
    expect(s).toEqual({
      ...initial,
      focusId: "luke",
      connect: { sourceId: "luke" },
    });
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
  it("lets Escape cancel connect mode, then clear the focus", () => {
    let s = reduce(
      initial,
      { type: "focus", id: "luke" },
      { type: "startConnect" },
    );
    s = reduce(s, { type: "escape" });
    expect(s).toEqual({ ...initial, focusId: "luke" });
    s = reduce(s, { type: "escape" });
    expect(s).toEqual(initial);
  });

  it("lets Escape leave full screen before it clears the focus", () => {
    let s = reduce(
      initial,
      { type: "focus", id: "luke" },
      { type: "toggleFullScreen" },
    );
    s = reduce(s, { type: "escape" });
    expect(s).toEqual({ ...initial, focusId: "luke" });
    s = reduce(s, { type: "escape" });
    expect(s).toEqual(initial);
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
    expect(s).toEqual({ ...initial, year: -41, playing: true });
  });

  it("stops playing at the end of the range", () => {
    const s = reduce(
      { ...initial, year: 3, playing: true },
      { type: "tick", seconds: 5 },
    );
    expect(s).toEqual({ ...initial, year: 4 });
  });

  it("ignores a year that is not a finite number", () => {
    const at = { ...initial, year: -10, playing: true };
    expect(reduce(at, { type: "setYear", year: NaN })).toBe(at);
    expect(reduce(at, { type: "setYear", year: Infinity })).toBe(at);
  });

  it("ignores ticks while paused", () => {
    const paused = { ...initial, year: -10 };
    expect(reduce(paused, { type: "tick", seconds: 1 })).toBe(paused);
  });

  it("plays in whole steps without easing when reduced motion is on", () => {
    const calm = galaxyReducer(model, { reducedMotion: true, editable: true });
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

  it("toggles each panel, full screen, and the legend", () => {
    const s = reduce(
      initial,
      { type: "togglePanel", panel: "browser" },
      { type: "toggleFullScreen" },
      { type: "toggleLegend" },
    );
    expect(s).toEqual({
      ...initial,
      panels: { browser: false, detail: true },
      fullScreen: true,
      legend: false,
    });
  });

  it("leaves full screen when the browser does, and ignores a second exit", () => {
    const left = reduce(
      initial,
      { type: "toggleFullScreen" },
      { type: "exitFullScreen" },
    );
    expect(left).toEqual(initial);
    expect(reduce(left, { type: "exitFullScreen" })).toBe(left);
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

  it("opens no details drawer while nothing is focused", () => {
    expect(
      reduce(initial, { type: "openSheet", which: "details", snap: "part" }),
    ).toBe(initial);
  });

  it("moves an open drawer to a new snap point", () => {
    const open = reduce(initial, {
      type: "openSheet",
      which: "browse",
      snap: "part",
    });
    expect(reduce(open, { type: "snapSheet", snap: "full" }).sheet).toEqual({
      which: "browse",
      snap: "full",
    });
  });

  it("keeps a drawer closed when a snap point change arrives after it closed", () => {
    expect(reduce(initial, { type: "snapSheet", snap: "part" })).toBe(initial);
  });

  it("highlights and clears the located entity", () => {
    const located = reduce(initial, { type: "locate", id: "tatooine" });
    expect(located).toEqual({
      ...initial,
      locateId: "tatooine",
      locateRequest: 1,
    });
    expect(reduce(located, { type: "locate", id: null })).toEqual({
      ...initial,
      locateRequest: 1,
    });
  });

  it("lowers an open browse drawer part way when an entity is located, so the map shows it", () => {
    const browsing: GalaxyState = {
      ...initial,
      sheet: { which: "browse", snap: "full" },
    };
    expect(reduce(browsing, { type: "locate", id: "tatooine" })).toEqual({
      ...initial,
      locateId: "tatooine",
      locateRequest: 1,
      sheet: { which: "browse", snap: "part" },
    });
  });
});

describe("focus arrangement", () => {
  const focused = reduce(initial, { type: "focus", id: "luke" });

  it("switches between the sphere and the disc and keeps the choice across focus changes", () => {
    const disc = reduce(focused, {
      type: "setArrangement",
      arrangement: "disc",
    });
    expect(disc).toEqual({ ...focused, arrangement: "disc" });
    expect(reduce(disc, { type: "focus", id: "leia" }).arrangement).toBe(
      "disc",
    );
    expect(
      reduce(disc, { type: "setArrangement", arrangement: "sphere" }),
    ).toEqual(focused);
  });

  it("leaves the state unchanged when the arrangement is already the one asked for", () => {
    expect(
      reduce(focused, { type: "setArrangement", arrangement: "sphere" }),
    ).toBe(focused);
  });

  it("asks the view to face the disc each time, only while a focus is shown as a disc", () => {
    const disc = reduce(focused, {
      type: "setArrangement",
      arrangement: "disc",
    });
    expect(
      reduce(disc, { type: "faceView" }, { type: "faceView" }).faceViewRequest,
    ).toBe(2);
    expect(reduce(focused, { type: "faceView" })).toBe(focused);
    const unfocusedDisc = reduce(initial, {
      type: "setArrangement",
      arrangement: "disc",
    });
    expect(reduce(unfocusedDisc, { type: "faceView" })).toBe(unfocusedDisc);
  });
});

describe("moving the camera", () => {
  it("resets the view with nothing focused, and clears a focus with it", () => {
    const focused = reduce(
      initial,
      { type: "focus", id: "luke" },
      { type: "focus", id: "leia" },
    );
    expect(reduce(initial, { type: "resetView" })).toEqual({
      ...initial,
      frameRequest: 1,
    });
    expect(reduce(focused, { type: "resetView" })).toEqual({
      ...initial,
      frameRequest: 1,
    });
  });

  it("frames the focused entity again when it is picked again", () => {
    const focused = reduce(initial, { type: "pick", id: "luke" });
    expect(reduce(focused, { type: "pick", id: "luke" })).toEqual({
      ...focused,
      frameRequest: 1,
    });
  });

  it("counts zoom steps in both directions", () => {
    expect(
      reduce(
        initial,
        { type: "zoom", direction: 1 },
        { type: "zoom", direction: 1 },
        { type: "zoom", direction: -1 },
      ).zoomSteps,
    ).toBe(1);
  });

  it("changes nothing for a zoom step past the limit or a hover that is already set", () => {
    const furthest = reduce(initial, { type: "zoomLimit", limit: "out" });
    expect(reduce(furthest, { type: "zoom", direction: -1 })).toBe(furthest);
    expect(reduce(furthest, { type: "zoom", direction: 1 }).zoomSteps).toBe(1);
    const hovering = reduce(initial, { type: "hover", id: "luke" });
    expect(reduce(hovering, { type: "hover", id: "luke" })).toBe(hovering);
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
    const s = reducerFor(reloaded)(
      { ...s0, year: -5 },
      { type: "reconcile", model: reloaded },
    );
    expect(s).toEqual({ ...initial, year: -5 });
  });

  it("closes the details drawer when a reload removes the focused entity", () => {
    const s0: GalaxyState = {
      ...initial,
      focusId: "tatooine",
      sheet: { which: "details", snap: "full" },
    };
    const reloaded = buildGalaxyModel(
      galaxyFixture({
        entities: fx.entities.filter((e) => e.id !== "tatooine"),
        relationships: fx.relationships.filter(
          (r) => r.targetEntityId !== "tatooine",
        ),
      }),
    );
    expect(
      reducerFor(reloaded)(s0, { type: "reconcile", model: reloaded }),
    ).toEqual(initial);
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
    const s = reducerFor(reloaded)(s0, {
      type: "reconcile",
      model: reloaded,
    });
    expect(s).toEqual({ ...initial, focusId: "leia", history: ["anakin"] });
  });

  it("drops the hovered line when a reload removes the pair's relationships, and keeps it otherwise", () => {
    const withoutTatooine = buildGalaxyModel(
      galaxyFixture({
        relationships: fx.relationships.filter(
          (r) => r.targetEntityId !== "tatooine",
        ),
      }),
    );
    const hoveringTatooine: GalaxyState = {
      ...initial,
      hoverLine: pairKey("luke", "tatooine"),
    };
    const hoveringTwins: GalaxyState = {
      ...initial,
      hoverLine: pairKey("luke", "leia"),
    };
    const reconcile = reducerFor(withoutTatooine);
    expect(
      reconcile(hoveringTatooine, {
        type: "reconcile",
        model: withoutTatooine,
      }),
    ).toEqual(initial);
    expect(
      reconcile(hoveringTwins, { type: "reconcile", model: withoutTatooine }),
    ).toEqual(hoveringTwins);
  });

  it("clamps the year into a shorter range and stops play when the timeline goes away", () => {
    const shorter = buildGalaxyModel(
      galaxyFixture({ range: { start: -46, end: 0 } }),
    );
    expect(
      reducerFor(shorter)(initial, {
        type: "reconcile",
        model: shorter,
      }).year,
    ).toBe(0);
    const none = buildGalaxyModel(
      galaxyFixture({ range: null, events: [], eras: [] }),
    );
    expect(
      reducerFor(none)(
        { ...initial, year: -10, playing: true, playBeat: 0.2 },
        { type: "reconcile", model: none },
      ),
    ).toEqual({ ...initial, year: 0 });
  });

  it("drops tag filters for tags no entity has any more", () => {
    const filters = { ...EMPTY_FILTERS, tags: ["Jedi", "Rebel"] };
    const reloaded = buildGalaxyModel(
      galaxyFixture({
        entities: fx.entities.map((e) => ({
          ...e,
          tags: e.tags.filter((tag) => tag !== "Rebel"),
        })),
      }),
    );
    const s = reducerFor(reloaded)(
      { ...initial, filters },
      { type: "reconcile", model: reloaded },
    );
    expect(s).toEqual({
      ...initial,
      filters: { ...EMPTY_FILTERS, tags: ["Jedi"] },
    });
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
      {
        key,
        shiftKey: false,
        modifierKey: false,
        inTextField: false,
        onControl: false,
        ...extra,
      },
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
      press("+", { shiftKey: true }),
      press("="),
      press("-"),
      press("0"),
    ]).toEqual([
      "focus-search",
      { type: "escape" },
      { type: "step", direction: -1, large: false },
      { type: "step", direction: 1, large: true },
      { type: "togglePlay" },
      { type: "toggleFullScreen" },
      { type: "back" },
      { type: "startConnect" },
      { type: "zoom", direction: 1 },
      { type: "zoom", direction: 1 },
      { type: "zoom", direction: -1 },
      { type: "resetView" },
    ]);
  });

  it("maps the capital letters the same way", () => {
    expect([
      press("F", { shiftKey: true }),
      press("C", { shiftKey: true }),
    ]).toEqual([{ type: "toggleFullScreen" }, { type: "startConnect" }]);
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

  it("leaves Space to a focused button or checkbox", () => {
    expect(press(" ", { onControl: true })).toBeNull();
  });

  it("leaves the arrow keys to a focused control such as the slider or a tab", () => {
    expect([
      press("ArrowLeft", { onControl: true }),
      press("ArrowRight", { onControl: true, shiftKey: true }),
    ]).toEqual([null, null]);
  });

  it("still maps the letter shortcuts while a control has focus", () => {
    expect([
      press("f", { onControl: true }),
      press("Backspace", { onControl: true }),
    ]).toEqual([{ type: "toggleFullScreen" }, { type: "back" }]);
  });

  it("leaves shortcuts held with Control, Alt, or Meta to the browser", () => {
    expect(
      ["c", "f", "ArrowLeft", "/"].map((key) =>
        press(key, { modifierKey: true }),
      ),
    ).toEqual([null, null, null, null]);
  });

  it("leaves Command+F to the browser's find on a Mac", () => {
    expect(press("f", { modifierKey: true })).toBeNull();
  });

  it("ignores keys without a shortcut", () => {
    expect([press("x"), press("Enter")]).toEqual([null, null]);
  });
});
