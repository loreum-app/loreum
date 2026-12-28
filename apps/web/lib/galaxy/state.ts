import {
  EMPTY_FILTERS,
  allTags,
  type GalaxyFilters,
  type GalaxySort,
} from "./browse";
import { GALAXY_DEFAULT_DEPTH, type GalaxyDepth } from "./depth";
import type { FocusArrangement } from "./layout";
import type { GalaxyModel } from "./model";
import { steppedTime } from "@/lib/story-steps";
import { sliderSteps } from "./time";

/** The whole timeline range plays in this many seconds. */
export const PLAY_SECONDS = 20;
/** With reduced motion, play advances one small step per beat. */
export const REDUCED_MOTION_BEAT_SECONDS = 0.5;
/** The focus history keeps at most this many entries. */
const HISTORY_LIMIT = 12;

export type GalaxyPanel = "browser" | "detail";
export type GalaxySheet = {
  which: "browse" | "details";
  snap: "part" | "full";
};

/**
 * Invariants the reducer keeps: the history is empty when nothing is focused
 * and never holds the focused entity or a duplicate; connect mode's source is
 * the focused entity, and connect mode is off in full screen; the year is
 * inside the range, and 0 with no range.
 */
export interface GalaxyState {
  focusId: string | null;
  /** Earlier focuses, oldest first. */
  history: string[];
  hoverId: string | null;
  /** The pair key (pairKey) of the relationship line under the pointer. */
  hoverLine: string | null;
  /** The entity the locate action highlights; the view clears it after 3 s. */
  locateId: string | null;
  /** Counts locate requests, so asking for the same entity again shows it again. */
  locateRequest: number;
  year: number;
  playing: boolean;
  /** Seconds played since the last reduced-motion step. */
  playBeat: number;
  filters: GalaxyFilters;
  sort: GalaxySort;
  depth: GalaxyDepth;
  panels: { browser: boolean; detail: boolean };
  /**
   * Full screen hides the panels, the legend, and the map controls. The view
   * also asks the browser to show the map full screen where it can, and
   * leaves this mode when the browser leaves full screen.
   */
  fullScreen: boolean;
  legend: boolean;
  connect: { sourceId: string } | null;
  /** A target picked in connect mode, waiting for the view to open the create dialog. */
  pendingConnection: { sourceId: string; targetId: string } | null;
  /** The open mobile drawer; the details drawer only while an entity is focused. */
  sheet: GalaxySheet | null;
  /** How the focus's connections are arranged around it. */
  arrangement: FocusArrangement;
  /**
   * Counts requests to turn the camera to face the disc. The view turns it
   * each time the count grows.
   */
  faceViewRequest: number;
  /**
   * Counts requests to frame the focus, or the whole galaxy, again after the
   * reader has moved the camera. The view flies there each time it grows.
   */
  frameRequest: number;
  /**
   * Zoom steps asked for: each button or key press adds 1 to zoom in or
   * takes 1 away to zoom out. The view moves by the difference.
   */
  zoomSteps: number;
  /** The direction the camera can't zoom any further, which the view reports. */
  zoomLimit: "in" | "out" | null;
}

export type GalaxyAction =
  /** A click or tap on an entity, or on empty space (null), in the scene or the browser. */
  | { type: "pick"; id: string | null }
  /** `push: false` refocuses without adding the previous focus to the history. */
  | { type: "focus"; id: string | null; push?: boolean }
  | { type: "back" }
  /** -1 is the leading "All" crumb, which clears the focus. */
  | { type: "crumb"; index: number }
  | { type: "hover"; id: string | null }
  /** The relationship line under the pointer, by pair key, or null for none. */
  | { type: "hoverLine"; key: string | null }
  | { type: "locate"; id: string | null }
  | { type: "setYear"; year: number }
  | { type: "step"; direction: -1 | 1; large: boolean }
  | { type: "togglePlay" }
  /** Elapsed real time since the previous animation frame. */
  | { type: "tick"; seconds: number }
  | { type: "setFilters"; filters: GalaxyFilters }
  | { type: "clearFilters" }
  | { type: "setSort"; sort: GalaxySort }
  | { type: "setDepth"; depth: GalaxyDepth }
  | { type: "togglePanel"; panel: GalaxyPanel }
  | { type: "toggleFullScreen" }
  /** Leaves full screen; sent when the browser leaves full screen by itself. */
  | { type: "exitFullScreen" }
  | { type: "toggleLegend" }
  /** Enters connect mode, or cancels it when it is already on. */
  | { type: "startConnect" }
  | { type: "cancelConnect" }
  | { type: "connectionHandled" }
  | {
      type: "openSheet";
      which: GalaxySheet["which"];
      snap: GalaxySheet["snap"];
    }
  | { type: "closeSheet" }
  /** Moves the open drawer to a snap point; ignored with no drawer open. */
  | { type: "snapSheet"; snap: GalaxySheet["snap"] }
  | { type: "escape" }
  | { type: "setArrangement"; arrangement: FocusArrangement }
  /** Turns the camera to face the disc; ignored unless a focus is shown as a disc. */
  | { type: "faceView" }
  /** Clears the focus and frames the whole galaxy, wherever the camera is. */
  | { type: "resetView" }
  /** 1 zooms in one step, -1 out. */
  | { type: "zoom"; direction: -1 | 1 }
  /** The camera reached or left the end of its range. */
  | { type: "zoomLimit"; limit: GalaxyState["zoomLimit"] }
  /** Drops references to entities a reloaded model no longer has. */
  | { type: "reconcile"; model: GalaxyModel };

/** The slider's steps; a world with no timeline range uses 1 and 5. */
export function galaxySteps(model: GalaxyModel): {
  small: number;
  large: number;
} {
  return model.range
    ? sliderSteps(model.range, model.payload.calendar.timelineCalendar)
    : { small: 1, large: 5 };
}

/** The year limited to the model's range; 0 in a world with no timeline. */
export function clampYear(model: GalaxyModel, year: number): number {
  if (!model.range) return 0;
  return Math.min(model.range.end, Math.max(model.range.start, year));
}

/** The slider's next stop, in the given direction. */
function nextStop(
  model: GalaxyModel,
  year: number,
  direction: -1 | 1,
  large: boolean,
): number {
  const steps = galaxySteps(model);
  return (
    steppedTime(
      year,
      direction,
      { step: steps.small, large },
      model.payload.calendar,
    ) ?? nextStep(year, large ? steps.large : steps.small, direction)
  );
}

/** The next multiple of `size` past the year, in the given direction. */
function nextStep(year: number, size: number, direction: -1 | 1): number {
  // The tolerance keeps a year already on a step from counting as between steps.
  const index = year / size;
  const target =
    direction === 1
      ? Math.floor(index + 1e-9) + 1
      : Math.ceil(index - 1e-9) - 1;
  return Number((target * size).toPrecision(12));
}

/**
 * The state when the galaxy opens. `url` comes from readGalaxyUrl, already
 * validated; without a year the slider starts at the end of the range so
 * every entity that ever existed is placed, and without an arrangement the
 * connections form a sphere.
 */
export function initialGalaxyState(
  model: GalaxyModel,
  url: {
    focusId: string | null;
    year: number | null;
    arrangement?: FocusArrangement;
  },
  options: { mobile: boolean },
): GalaxyState {
  const focusId =
    url.focusId !== null && model.byId.has(url.focusId) ? url.focusId : null;
  return {
    focusId,
    history: [],
    hoverId: null,
    hoverLine: null,
    locateId: null,
    locateRequest: 0,
    year: clampYear(model, url.year ?? model.range?.end ?? 0),
    playing: false,
    playBeat: 0,
    filters: EMPTY_FILTERS,
    sort: "connections",
    depth: GALAXY_DEFAULT_DEPTH,
    panels: { browser: true, detail: true },
    fullScreen: false,
    legend: !options.mobile,
    connect: null,
    pendingConnection: null,
    sheet:
      options.mobile && focusId !== null
        ? { which: "details", snap: "part" }
        : null,
    arrangement: url.arrangement ?? "sphere",
    faceViewRequest: 0,
    frameRequest: 0,
    zoomSteps: 0,
    zoomLimit: null,
  };
}

function focusOn(
  model: GalaxyModel,
  state: GalaxyState,
  id: string | null,
  push: boolean,
): GalaxyState {
  if (id === state.focusId) return state;
  if (id !== null && !model.byId.has(id)) return state;
  const history =
    id === null
      ? []
      : (push && state.focusId !== null
          ? [...state.history.filter((h) => h !== state.focusId), state.focusId]
          : state.history
        )
          .filter((h) => h !== id)
          .slice(-HISTORY_LIMIT);
  return {
    ...state,
    focusId: id,
    history,
    hoverId: null,
    hoverLine: null,
    locateId: null,
    connect: null,
    sheet: keepSheet(state.sheet, id),
  };
}

/** The details drawer shows the focused entity, so it closes with no focus. */
function keepSheet(
  sheet: GalaxySheet | null,
  focusId: string | null,
): GalaxySheet | null {
  return focusId === null && sheet?.which === "details" ? null : sheet;
}

function setYear(model: GalaxyModel, state: GalaxyState, year: number) {
  if (!model.range || !Number.isFinite(year)) return state;
  return {
    ...state,
    year: clampYear(model, year),
    playing: false,
    playBeat: 0,
  };
}

function tick(
  model: GalaxyModel,
  state: GalaxyState,
  seconds: number,
  reducedMotion: boolean,
): GalaxyState {
  if (!state.playing || !model.range) return state;
  let year: number;
  let playBeat = 0;
  if (reducedMotion) {
    const elapsed = state.playBeat + seconds;
    const beats = Math.floor(elapsed / REDUCED_MOTION_BEAT_SECONDS);
    playBeat = Number(
      (elapsed - beats * REDUCED_MOTION_BEAT_SECONDS).toPrecision(12),
    );
    year = state.year;
    for (let i = 0; i < beats && year < model.range.end; i += 1) {
      year = nextStop(model, year, 1, false);
    }
  } else {
    const span = model.range.end - model.range.start;
    year = state.year + (span / PLAY_SECONDS) * seconds;
  }
  if (year >= model.range.end) {
    return { ...state, year: model.range.end, playing: false, playBeat: 0 };
  }
  return { ...state, year, playBeat };
}

function reconcile(next: GalaxyModel, state: GalaxyState): GalaxyState {
  const exists = (id: string | null) => id !== null && next.byId.has(id);
  const focusId = exists(state.focusId) ? state.focusId : null;
  const pending = state.pendingConnection;
  const keepsPending =
    pending !== null && exists(pending.sourceId) && exists(pending.targetId);
  const tags = new Set(allTags(next));
  const keptTags = state.filters.tags.filter((tag) => tags.has(tag));
  return {
    ...state,
    filters:
      keptTags.length === state.filters.tags.length
        ? state.filters
        : { ...state.filters, tags: keptTags },
    focusId,
    history: focusId === null ? [] : state.history.filter(exists),
    hoverId: exists(state.hoverId) ? state.hoverId : null,
    hoverLine:
      state.hoverLine !== null && next.pairs.has(state.hoverLine)
        ? state.hoverLine
        : null,
    locateId: exists(state.locateId) ? state.locateId : null,
    year: clampYear(next, state.year),
    playing: next.range !== null && state.playing,
    playBeat: next.range !== null ? state.playBeat : 0,
    connect: focusId !== null ? state.connect : null,
    pendingConnection: keepsPending ? pending : null,
    sheet: keepSheet(state.sheet, focusId),
  };
}

/**
 * The galaxy's state transitions. The reducer is pure; the view owns timers,
 * the camera, and the URL. Rebuild it when the model changes, after
 * dispatching `reconcile` with the new model. `editable` is false on the
 * read-only wiki, where connect mode never starts.
 */
export function galaxyReducer(
  model: GalaxyModel,
  options: { reducedMotion: boolean; editable: boolean },
): (state: GalaxyState, action: GalaxyAction) => GalaxyState {
  const { reducedMotion, editable } = options;
  return (state, action) => {
    switch (action.type) {
      case "pick": {
        if (state.connect && editable) {
          if (action.id === null || action.id === state.connect.sourceId) {
            return state;
          }
          if (!model.byId.has(action.id)) return state;
          return {
            ...state,
            connect: null,
            pendingConnection: {
              sourceId: state.connect.sourceId,
              targetId: action.id,
            },
          };
        }
        // Picking the focused entity again brings the camera back to it.
        if (action.id !== null && action.id === state.focusId) {
          return { ...state, frameRequest: state.frameRequest + 1 };
        }
        const focused = focusOn(model, state, action.id, true);
        if (action.id === null && focused.sheet?.which === "browse") {
          return { ...focused, sheet: null };
        }
        return focused;
      }
      case "focus":
        return focusOn(model, state, action.id, action.push ?? true);
      case "back": {
        const previous = state.history.at(-1);
        if (previous === undefined) return state;
        return focusOn(
          model,
          { ...state, history: state.history.slice(0, -1) },
          previous,
          false,
        );
      }
      case "crumb": {
        if (action.index < 0) return focusOn(model, state, null, false);
        const target = state.history[action.index];
        if (target === undefined) return state;
        return focusOn(
          model,
          { ...state, history: state.history.slice(0, action.index) },
          target,
          false,
        );
      }
      case "hover":
        return state.hoverId === action.id
          ? state
          : { ...state, hoverId: action.id };
      case "hoverLine":
        return state.hoverLine === action.key
          ? state
          : { ...state, hoverLine: action.key };
      case "locate":
        // On a phone the browse drawer lowers part way, so the highlighted
        // entity shows on the map above it.
        return {
          ...state,
          locateId: action.id,
          locateRequest: state.locateRequest + (action.id === null ? 0 : 1),
          sheet:
            action.id !== null && state.sheet?.which === "browse"
              ? { which: "browse", snap: "part" }
              : state.sheet,
        };
      case "setYear":
        return setYear(model, state, action.year);
      case "step":
        return setYear(
          model,
          state,
          nextStop(model, state.year, action.direction, action.large),
        );
      case "togglePlay": {
        if (!model.range) return state;
        if (state.playing) return { ...state, playing: false, playBeat: 0 };
        const atEnd = state.year >= model.range.end;
        return {
          ...state,
          year: atEnd ? model.range.start : state.year,
          playing: true,
          playBeat: 0,
        };
      }
      case "tick":
        return tick(model, state, action.seconds, reducedMotion);
      case "setFilters":
        return { ...state, filters: action.filters };
      case "clearFilters":
        return { ...state, filters: EMPTY_FILTERS };
      case "setSort":
        return { ...state, sort: action.sort };
      case "setDepth":
        return { ...state, depth: action.depth };
      case "togglePanel":
        return {
          ...state,
          panels: {
            ...state.panels,
            [action.panel]: !state.panels[action.panel],
          },
        };
      case "toggleFullScreen":
        // Full screen hides the top bar that shows connect mode, so entering
        // it ends connect mode rather than leaving a mode the owner can't see.
        return state.fullScreen
          ? { ...state, fullScreen: false }
          : { ...state, fullScreen: true, connect: null };
      case "exitFullScreen":
        return state.fullScreen ? { ...state, fullScreen: false } : state;
      case "toggleLegend":
        return { ...state, legend: !state.legend };
      case "startConnect":
        if (state.connect) return { ...state, connect: null };
        if (!editable || state.focusId === null || state.fullScreen)
          return state;
        return {
          ...state,
          connect: { sourceId: state.focusId },
          pendingConnection: null,
        };
      case "cancelConnect":
        return state.connect ? { ...state, connect: null } : state;
      case "connectionHandled":
        return { ...state, pendingConnection: null };
      case "openSheet":
        if (action.which === "details" && state.focusId === null) return state;
        return { ...state, sheet: { which: action.which, snap: action.snap } };
      case "closeSheet":
        return { ...state, sheet: null };
      case "snapSheet":
        return state.sheet === null || state.sheet.snap === action.snap
          ? state
          : { ...state, sheet: { ...state.sheet, snap: action.snap } };
      case "escape":
        if (state.connect) return { ...state, connect: null };
        if (state.fullScreen) return { ...state, fullScreen: false };
        if (state.focusId !== null) return focusOn(model, state, null, false);
        if (state.sheet) return { ...state, sheet: null };
        return state;
      case "setArrangement":
        return state.arrangement === action.arrangement
          ? state
          : { ...state, arrangement: action.arrangement };
      case "faceView":
        return state.arrangement === "disc" && state.focusId !== null
          ? { ...state, faceViewRequest: state.faceViewRequest + 1 }
          : state;
      case "resetView":
        return {
          ...focusOn(model, state, null, false),
          frameRequest: state.frameRequest + 1,
        };
      case "zoom":
        return state.zoomLimit === (action.direction > 0 ? "in" : "out")
          ? state
          : { ...state, zoomSteps: state.zoomSteps + action.direction };
      case "zoomLimit":
        return state.zoomLimit === action.limit
          ? state
          : { ...state, zoomLimit: action.limit };
      case "reconcile":
        return reconcile(action.model, state);
    }
  };
}

export interface GalaxyKey {
  key: string;
  shiftKey: boolean;
  /** Control, Alt, or Meta is held; those shortcuts belong to the browser. */
  modifierKey: boolean;
  /** Focus is in a text input, textarea, select, or editable element. */
  inTextField: boolean;
  /**
   * Focus is on a control that handles Space or the arrow keys itself: a
   * button, checkbox, switch, radio, link, slider, tab, or listbox.
   */
  onControl: boolean;
}

/**
 * The action for a key press, "focus-search" for `/`, or null when the galaxy
 * leaves the key alone. In a text field only Escape is mapped; the field may
 * handle Escape itself first, such as to clear its text.
 */
export function keyToAction(
  key: GalaxyKey,
  ctx: { editable: boolean; focusId: string | null },
): GalaxyAction | "focus-search" | null {
  if (key.modifierKey) return null;
  if (key.key === "Escape") return { type: "escape" };
  if (key.inTextField) return null;
  switch (key.key) {
    case "/":
      return "focus-search";
    case "ArrowLeft":
    case "ArrowRight":
      if (key.onControl) return null;
      return {
        type: "step",
        direction: key.key === "ArrowLeft" ? -1 : 1,
        large: key.shiftKey,
      };
    case " ":
      return key.onControl ? null : { type: "togglePlay" };
    case "f":
    case "F":
      return { type: "toggleFullScreen" };
    case "Backspace":
      return { type: "back" };
    case "0":
      return { type: "resetView" };
    // "=" is the "+" key without Shift.
    case "+":
    case "=":
      return { type: "zoom", direction: 1 };
    case "-":
      return { type: "zoom", direction: -1 };
    case "c":
    case "C":
      return ctx.editable && ctx.focusId !== null
        ? { type: "startConnect" }
        : null;
    default:
      return null;
  }
}
