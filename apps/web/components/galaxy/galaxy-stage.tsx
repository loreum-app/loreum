"use client";

import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useReducer,
  useRef,
  useState,
  type CSSProperties,
  type ReactNode,
} from "react";
import dynamic from "next/dynamic";
import { Minimize, Pencil, X } from "lucide-react";
import { Button } from "@loreum/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuLabel,
} from "@loreum/ui/dropdown-menu";
import { useMediaQuery } from "@/components/timeline-chart/browser-hooks";
import { SignalPanel } from "@/components/signal-panel";
import {
  filtersActive,
  matchesFilters,
  type GalaxyFilters,
} from "@/lib/galaxy/browse";
import {
  GALAXY_SCENE_LIMIT,
  visibleEntityIds,
  withAskedFor,
} from "@/lib/galaxy/depth";
import { lineRelationships } from "@/lib/galaxy/labels";
import type { GalaxyAudience } from "@/lib/galaxy/layout-cache";
import {
  buildGalaxyModel,
  pairKey,
  type GalaxyModel,
} from "@/lib/galaxy/model";
import {
  openingMapRange,
  readReaderMapRange,
  writeReaderMapRange,
  type MapRange,
} from "@/lib/galaxy/view-range";
import {
  clampYear,
  galaxyReducer,
  galaxySteps,
  initialGalaxyState,
  keyToAction,
  type GalaxyAction,
  type GalaxyPanel,
  type GalaxyState,
} from "@/lib/galaxy/state";
import { yearStepFor } from "@/lib/galaxy/time";
import { readGalaxyUrl, writeGalaxyUrl } from "@/lib/galaxy/url-state";
import { cn } from "@/lib/utils";
import { readThemeFont, sceneTheme, type SceneTheme } from "@/lib/themes/scene";
import { useProjectTheme } from "@/lib/themes/use-project-theme";
import {
  DetailCard,
  relationshipCount,
  type GalaxyEditing,
} from "./detail-card";
import {
  EntityBrowser,
  GALAXY_SEARCH_ATTRIBUTE,
  type EntityBrowserState,
} from "./entity-browser";
import { GalaxyFallbackNote } from "./galaxy-fallback-note";
import { GalaxyLegend, ShowLegendButton } from "./galaxy-legend";
import { DRAWER_PANEL, GalaxyMobile } from "./galaxy-mobile";
import { GalaxyTimeline } from "./galaxy-timeline";
import {
  ConnectStatus,
  GalaxyTopBar,
  ResetViewButton,
  ShortScreenActions,
  ViewControls,
} from "./galaxy-top-bar";
import type { GalaxyViewProps } from "./galaxy-view";
import { MAP_CONTAINER, MapLoading } from "./map-loading";
import type { GalaxySceneProps } from "./scene/galaxy-scene";
import { useGalaxyLayout } from "./use-galaxy-layout";
import {
  useFittingMapScreen,
  useMapAtLeast,
  useMapScreen,
} from "./use-map-screen";

// Three.js loads only here, so pages without the map don't download it.
const GalaxyScene = dynamic(
  () => import("./scene/galaxy-scene").then((m) => m.GalaxyScene),
  { ssr: false, loading: () => <MapLoading /> },
);

/**
 * The desktop entity browser's width. The legend beside it is placed from the
 * same value: the browser's 0.5 rem inset, its width, and a 0.5 rem gap.
 */
const BROWSER_WIDTH_VARIABLE = "--galaxy-browser-width";
const BROWSER_WIDTH = "18rem";
/** The desktop details panel's width, for placing the legend beside it too. */
const DETAIL_WIDTH_VARIABLE = "--galaxy-detail-width";
const DETAIL_WIDTH = "20rem";
const REDUCED_MOTION = "(prefers-reduced-motion: reduce)";
const COARSE_POINTER = "(pointer: coarse)";
/** The width, in px, at which a short screen's row has room for every button. */
const ROOMY_ROW_WIDTH = 640;
/** The address keeps the year once the slider has rested this long. */
const YEAR_URL_DELAY_MS = 300;
/** How long the locate highlight stays on. */
const LOCATE_MS = 3000;

function urlFor(
  model: GalaxyModel,
  state: Pick<GalaxyState, "focusId" | "year" | "arrangement">,
): string {
  const params = new URLSearchParams(window.location.search);
  const query = writeGalaxyUrl(
    params,
    {
      focusSlug:
        state.focusId === null
          ? null
          : (model.byId.get(state.focusId)?.slug ?? null),
      year: state.year,
      // The page owns the map and list views; keep whichever the address has.
      view: readGalaxyUrl(params, model).view,
      arrangement: state.arrangement,
    },
    galaxySteps(model),
  );
  const { pathname, hash } = window.location;
  return `${pathname}${query ? `?${query}` : ""}${hash}`;
}

const TEXT_INPUT_TYPES = new Set([
  "text",
  "search",
  "email",
  "url",
  "tel",
  "password",
  "number",
  "date",
  "datetime-local",
  "month",
  "week",
  "time",
]);

function isTextField(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  if (target.isContentEditable) return true;
  if (target instanceof HTMLInputElement) {
    return TEXT_INPUT_TYPES.has(target.type);
  }
  return (
    target instanceof HTMLTextAreaElement || target instanceof HTMLSelectElement
  );
}

// Controls that handle Space or the arrow keys themselves. A slider's thumb
// is a range input, so the slider steps the year and the map doesn't too.
const CONTROL_SELECTOR = [
  "button",
  "a[href]",
  "input",
  "[role=button]",
  "[role=checkbox]",
  "[role=switch]",
  "[role=radio]",
  "[role=slider]",
  "[role=tab]",
  "[role=listbox]",
  "[role=option]",
].join(",");

function isOnControl(target: EventTarget | null): boolean {
  return target instanceof Element && target.closest(CONTROL_SELECTOR) !== null;
}

/**
 * The theme's display font family once it has loaded, for canvas text in the
 * scene and the legend; null until then. Fonts load with preload: false, so
 * canvas text drawn before the face loads would use a fallback. A theme
 * change keeps the previous family until the new one has loaded.
 */
function useDisplayFont(scene: SceneTheme): string | null {
  const [displayFont, setDisplayFont] = useState<string | null>(null);
  useEffect(() => {
    let current = true;
    const family = readThemeFont("display");
    document.fonts
      .load(`${scene.labelWeight} 92px ${family}`)
      .catch((error: unknown) => {
        console.warn(
          "The map's label font didn't load, so labels use a fallback face:",
          error,
        );
      })
      .then(() => {
        if (current) setDisplayFont(family);
      });
    return () => {
      current = false;
    };
  }, [scene]);
  return displayFont;
}

/**
 * The map's interface: everything that needs the browser and a device that
 * can draw 3D graphics. GalaxyView loads it with next/dynamic after hydration.
 */
export function GalaxyStage({ list, onMapLost, ...props }: GalaxyViewProps) {
  // The controls render once the map's box is on the page, so that they open
  // in the layout that fits its width.
  const [container, setContainer] = useState<HTMLDivElement | null>(null);
  const [contextLost, setContextLost] = useState(false);
  const onContextLost = useCallback(() => {
    setContextLost(true);
    onMapLost?.();
  }, [onMapLost]);

  if (contextLost) {
    return (
      <div className="space-y-4">
        <GalaxyFallbackNote reason="lost" />
        {list}
      </div>
    );
  }
  return (
    <div ref={setContainer} className={MAP_CONTAINER} style={CONTAINER_STYLE}>
      {container && (
        <MapWithControls
          {...props}
          container={container}
          onContextLost={onContextLost}
        />
      )}
    </div>
  );
}

const CONTAINER_STYLE = {
  [BROWSER_WIDTH_VARIABLE]: BROWSER_WIDTH,
  [DETAIL_WIDTH_VARIABLE]: DETAIL_WIDTH,
} as CSSProperties;

/** The map and everything over it, inside the box `container`. */
function MapWithControls({
  payload,
  audience,
  entityHref,
  editing,
  toolbar,
  container,
  onContextLost,
}: Omit<GalaxyViewProps, "list" | "onMapLost"> & {
  container: HTMLDivElement;
  onContextLost: () => void;
}) {
  // The slider's range: the reader's choice in this browser, then the
  // owner's default, then the whole timeline (see view-range.ts). The stage
  // only renders in the browser, so storage can be read at once.
  const worldSlug = payload.world.slug;
  const [viewRange, setViewRange] = useState(() =>
    openingMapRange(
      readReaderMapRange(worldSlug),
      payload.calendar.mapRange ?? null,
      payload.range,
    ),
  );
  const changeViewRange = useCallback(
    (next: MapRange | null) => {
      writeReaderMapRange(worldSlug, next ?? "all");
      setViewRange(next);
    },
    [worldSlug],
  );
  const model = useMemo(
    () => buildGalaxyModel(payload, viewRange),
    [payload, viewRange],
  );
  const reducedMotion = useMediaQuery(REDUCED_MOTION);
  const touch = useMediaQuery(COARSE_POINTER);
  const fittingScreen = useFittingMapScreen(container);
  const editable = editing !== undefined;
  const reducer = useMemo(
    () => galaxyReducer(model, { reducedMotion, editable }),
    [model, reducedMotion, editable],
  );
  const [state, dispatch] = useReducer(reducer, null, () =>
    initialGalaxyState(
      model,
      readGalaxyUrl(new URLSearchParams(window.location.search), model),
      { mobile: fittingScreen !== "desktop" },
    ),
  );

  const mapScreen = useMapScreen(fittingScreen, state.fullScreen);
  const short = mapScreen === "short";
  // A short screen has the phone's parts, arranged for its height.
  const mobile = mapScreen !== "desktop";
  // A short screen's one row leaves out what the slider can do without when
  // it has no room for it. More actions then has Time range.
  const roomyRow = useMapAtLeast(container, ROOMY_ROW_WIDTH);
  const [rangeOpen, setRangeOpen] = useState(false);

  // A new payload drops focus, history, and connect references to entities
  // it no longer has, before anything renders with them.
  const [reconciledModel, setReconciledModel] = useState(model);
  if (reconciledModel !== model) {
    setReconciledModel(model);
    dispatch({ type: "reconcile", model });
  }

  const { theme, mode } = useProjectTheme();
  const scene = sceneTheme(theme, mode);
  const displayFont = useDisplayFont(scene);

  const latest = useRef({ state, reducer, model, editing, mobile });
  useLayoutEffect(() => {
    latest.current = { state, reducer, model, editing, mobile };
  });

  // The area the panels leave free. The camera rig measures it every frame to
  // center the view in it, so the view follows panels as they open, close, or
  // resize; it also sizes each new view's framing to it. A phone's drawer
  // counts at its resting height, the fraction of its area it covers once it
  // has slid into place.
  const freeRect = useCallback(() => {
    const box = container.getBoundingClientRect();
    const free = { left: 0, top: 0, right: box.width, bottom: box.height };
    const panels = container.querySelectorAll<HTMLElement>(
      "[data-galaxy-panel]",
    );
    for (const panel of panels) {
      const rect = panel.getBoundingClientRect();
      switch (panel.dataset.galaxyPanel) {
        case "left":
          free.left = Math.max(free.left, rect.right - box.left);
          break;
        case "right":
          free.right = Math.min(free.right, rect.left - box.left);
          break;
        case "top":
          free.top = Math.max(free.top, rect.bottom - box.top);
          break;
        case "bottom":
          free.bottom = Math.min(free.bottom, rect.top - box.top);
          break;
        case DRAWER_PANEL: {
          const rest = Number(panel.dataset.galaxyDrawerRest ?? 0);
          free.bottom = Math.min(
            free.bottom,
            rect.bottom - box.top - rect.height * rest,
          );
          break;
        }
      }
    }
    return free;
  }, [container]);

  // `/` asks the entity browser to focus its search. The request waits until
  // the browser is shown, since a phone's drawer mounts it after opening.
  const [searchFocusRequested, setSearchFocusRequested] = useState(false);
  // A request ends when the browser it waits for is hidden: full screen, a
  // hidden desktop panel, or a phone drawer that closes or shows the details.
  const browserShown =
    !state.fullScreen &&
    (mobile ? state.sheet?.which === "browse" : state.panels.browser);
  if (searchFocusRequested && !browserShown) setSearchFocusRequested(false);
  const onSearchFocused = useCallback(() => setSearchFocusRequested(false), []);

  // Keys go through keyToAction from one capture-phase listener, so the map
  // sees them before the page (the wiki's own `/` shortcut skips keys the
  // map handled). Escape in a text field waits for the bubble phase, so the
  // field can use it first, such as to clear a search.
  useEffect(() => {
    const handle = (event: KeyboardEvent) => {
      const target = event.target;
      // Keys typed in a dialog or elsewhere on the page are theirs.
      if (
        target !== document.body &&
        !(target instanceof Node && container.contains(target))
      ) {
        return;
      }
      const { state, reducer, editing, mobile } = latest.current;
      const action = keyToAction(
        {
          key: event.key,
          shiftKey: event.shiftKey,
          modifierKey: event.ctrlKey || event.altKey || event.metaKey,
          inTextField: isTextField(target),
          onControl: isOnControl(target),
        },
        { editable: editing !== undefined, focusId: state.focusId },
      );
      if (action === null) return;
      if (action === "focus-search") {
        // Full screen hides the browser on a phone as on a desktop, so the
        // key stays with the page.
        const hasSearch = container.querySelector(
          `[${GALAXY_SEARCH_ATTRIBUTE}]`,
        );
        if (state.fullScreen || (!hasSearch && !mobile)) return;
        event.preventDefault();
        if (mobile) {
          dispatch({ type: "openSheet", which: "browse", snap: "full" });
        }
        setSearchFocusRequested(true);
        return;
      }
      // A key that changes nothing, such as Escape with nothing to close,
      // stays with the page.
      if (reducer(state, action) === state) return;
      event.preventDefault();
      dispatch(action);
    };
    const onCapture = (event: KeyboardEvent) => {
      if (event.key === "Escape" && isTextField(event.target)) return;
      handle(event);
    };
    const onBubble = (event: KeyboardEvent) => {
      if (event.key !== "Escape" || !isTextField(event.target)) return;
      if (event.defaultPrevented) return;
      handle(event);
    };
    window.addEventListener("keydown", onCapture, true);
    window.addEventListener("keydown", onBubble);
    return () => {
      window.removeEventListener("keydown", onCapture, true);
      window.removeEventListener("keydown", onBubble);
    };
  }, [container]);

  // Full screen asks the browser to show the map's container full screen
  // where it can. Without the Fullscreen API (iPhone Safari), or when the
  // browser refuses, full screen still hides the controls. Leaving it from
  // the map ends the browser's full screen.
  useEffect(() => {
    if (state.fullScreen) {
      if (
        !document.fullscreenEnabled ||
        typeof container.requestFullscreen !== "function" ||
        document.fullscreenElement === container
      ) {
        return;
      }
      container.requestFullscreen().catch((error: unknown) => {
        console.warn(
          "The browser didn't show the map full screen, so only the controls are hidden:",
          error,
        );
      });
    } else if (document.fullscreenElement === container) {
      document.exitFullscreen().catch((error: unknown) => {
        console.warn("The browser didn't leave full screen:", error);
      });
    }
  }, [container, state.fullScreen]);

  // The state follows the browser. Leaving its full screen any other way
  // (Esc, or the browser's own control) brings the controls back. A request
  // the browser grants after the map has already left full screen, such as
  // when F is pressed twice quickly, is undone.
  useEffect(() => {
    const onChange = () => {
      if (document.fullscreenElement !== container) {
        dispatch({ type: "exitFullScreen" });
      } else if (!latest.current.state.fullScreen) {
        document.exitFullscreen().catch((error: unknown) => {
          console.warn("The browser didn't leave full screen:", error);
        });
      }
    };
    document.addEventListener("fullscreenchange", onChange);
    return () => document.removeEventListener("fullscreenchange", onChange);
  }, [container]);

  // A click on a line with several relationships asks which one to edit.
  const [lineChoice, setLineChoice] = useState<LineChoice | null>(null);
  const [lineChoiceOpen, setLineChoiceOpen] = useState(false);
  const onPickLine = useCallback(
    (key: string, at: { x: number; y: number }) => {
      const { model, state, editing } = latest.current;
      if (!editing) return;
      const relationships = lineRelationships(model, key, state.focusId);
      if (relationships.length === 1) {
        editing.onEdit(relationships[0]!.id);
      } else if (relationships.length > 1) {
        setLineChoice({ at, relationships });
        setLineChoiceOpen(true);
      }
    },
    [],
  );

  // The address mirrors the focus, year, and arrangement. A focus change is a
  // new history entry, so Back returns to the previous view; the year and
  // arrangement replace the current entry once the slider rests. The History
  // API keeps the wiki's server page from being fetched again.
  const written = useRef({
    focusId: state.focusId,
    year: state.year,
    arrangement: state.arrangement,
  });
  useEffect(() => {
    const current = {
      focusId: state.focusId,
      year: state.year,
      arrangement: state.arrangement,
    };
    const previous = written.current;
    if (current.focusId !== previous.focusId) {
      written.current = current;
      // A focus cleared because its entity was deleted replaces the entry,
      // since going back to the deleted entity would show nothing.
      const removed =
        previous.focusId !== null && !model.byId.has(previous.focusId);
      const url = urlFor(model, current);
      if (removed) window.history.replaceState(null, "", url);
      else window.history.pushState(null, "", url);
      return;
    }
    if (
      current.year === previous.year &&
      current.arrangement === previous.arrangement
    ) {
      return;
    }
    const timer = setTimeout(() => {
      written.current = current;
      window.history.replaceState(null, "", urlFor(model, current));
    }, YEAR_URL_DELAY_MS);
    return () => clearTimeout(timer);
  }, [model, state.focusId, state.year, state.arrangement]);

  // A focus the address names but the world doesn't have (deleted, renamed,
  // or a secret name on the wiki) is ignored. Replacing the entry once drops
  // it from the address, so a link copied now doesn't keep the dead slug.
  useEffect(() => {
    const { model, state } = latest.current;
    const params = new URLSearchParams(window.location.search);
    if (params.has("focus") && readGalaxyUrl(params, model).focusId === null) {
      window.history.replaceState(null, "", urlFor(model, state));
    }
  }, []);

  useEffect(() => {
    const onPopState = () => {
      const { model, state } = latest.current;
      const url = readGalaxyUrl(
        new URLSearchParams(window.location.search),
        model,
      );
      written.current = {
        focusId: url.focusId,
        year: url.year ?? state.year,
        arrangement: url.arrangement,
      };
      dispatch({ type: "focus", id: url.focusId, push: false });
      if (url.year !== null) dispatch({ type: "setYear", year: url.year });
      dispatch({ type: "setArrangement", arrangement: url.arrangement });
    };
    window.addEventListener("popstate", onPopState);
    return () => window.removeEventListener("popstate", onPopState);
  }, []);

  // On a phone the details open in a drawer after each new focus.
  const shownFocus = useRef(state.focusId);
  useEffect(() => {
    if (state.focusId === shownFocus.current) return;
    shownFocus.current = state.focusId;
    if (mobile && state.focusId !== null) {
      dispatch({ type: "openSheet", which: "details", snap: "part" });
    }
  }, [mobile, state.focusId]);

  // A target picked in connect mode goes to the page's create dialog.
  useEffect(() => {
    const pending = state.pendingConnection;
    if (pending === null) return;
    dispatch({ type: "connectionHandled" });
    const { model, editing } = latest.current;
    const source = model.byId.get(pending.sourceId);
    const target = model.byId.get(pending.targetId);
    if (editing && source && target) editing.onAdd(source.slug, target.slug);
  }, [state.pendingConnection]);

  useEffect(() => {
    if (state.locateId === null) return;
    const timer = setTimeout(
      () => dispatch({ type: "locate", id: null }),
      LOCATE_MS,
    );
    return () => clearTimeout(timer);
  }, [state.locateId, state.locateRequest]);

  // The filters ("Connected now") and the browser's counts read the year to
  // the nearest slider step, inside the range. The browser and the scene's
  // filter matches use this same year, so they always agree on who is
  // connected, and the browser redraws once per step during play rather than
  // on every frame, which at a few hundred entities cost more than the scene.
  const { filters, sort, depth, focusId } = state;
  const filterYear = clampYear(
    model,
    yearStepFor(state.year, galaxySteps(model).small),
  );
  const browserState = useMemo<EntityBrowserState>(
    () => ({ filters, sort, depth, focusId, year: filterYear }),
    [filters, sort, depth, focusId, filterYear],
  );

  const focused =
    state.focusId === null ? null : (model.byId.get(state.focusId) ?? null);
  const connectingFrom =
    state.connect === null
      ? null
      : (model.byId.get(state.connect.sourceId)?.name ?? null);
  const { fullScreen, panels } = state;
  const showBrowser = !mobile && !fullScreen && panels.browser;
  // On a desktop the details panel shows the world overview while nothing
  // is focused; the phone's drawer opens only for a focused entity.
  const showDetail = !mobile && !fullScreen && panels.detail;
  const collapsedPanels: GalaxyPanel[] = mobile
    ? []
    : [
        ...(panels.browser ? [] : (["browser"] as const)),
        ...(panels.detail ? [] : (["detail"] as const)),
      ];

  const map = (
    <GalaxyMap
      model={model}
      state={state}
      audience={audience}
      worldSlug={payload.world.slug}
      filterYear={filterYear}
      scene={scene}
      displayFont={displayFont}
      reducedMotion={reducedMotion}
      freeRect={freeRect}
      dispatch={dispatch}
      // The edit dialogs can't show over the browser's full screen, and in
      // connect mode a click is meant for an entity.
      onPickLine={
        editing && !fullScreen && state.connect === null
          ? onPickLine
          : undefined
      }
      onContextLost={onContextLost}
    />
  );
  const timeline = (
    <GalaxyTimeline
      model={model}
      state={state}
      dispatch={dispatch}
      compact={mobile}
      row={!short ? undefined : roomyRow ? "roomy" : "tight"}
      onViewRange={changeViewRange}
      rangeOpen={rangeOpen}
      onRangeOpenChange={setRangeOpen}
    />
  );
  const browser = (
    <EntityBrowser
      model={model}
      state={browserState}
      dispatch={dispatch}
      entityHref={entityHref}
      compact={mobile}
      searchFocusRequested={searchFocusRequested}
      onSearchFocused={onSearchFocused}
    />
  );
  const details = (
    <DetailCard
      model={model}
      state={state}
      dispatch={dispatch}
      entityHref={entityHref}
      editing={editing}
    />
  );
  const toggleLegend = () => dispatch({ type: "toggleLegend" });
  const legend = fullScreen ? null : !state.legend ? (
    <ShowLegendButton onShow={toggleLegend} />
  ) : displayFont !== null ? (
    <GalaxyLegend
      scene={scene}
      displayFont={displayFont}
      mobile={mobile}
      onHide={toggleLegend}
    />
  ) : null;
  const exitFullScreen = (
    <Button
      variant="outline"
      size="icon"
      className="size-9 bg-background/80 backdrop-blur pointer-coarse:size-11"
      aria-label="Exit full screen"
      onClick={() => dispatch({ type: "toggleFullScreen" })}
    >
      <Minimize />
    </Button>
  );
  const lineMenu = editing && lineChoice && (
    <LineChoiceMenu
      choice={lineChoice}
      open={lineChoiceOpen}
      onOpenChange={setLineChoiceOpen}
      editing={editing}
    />
  );
  // The map is a drawing, so a screen reader is told what it shows now. The
  // panels hold everything in it as text.
  const announcement = (
    <p aria-live="polite" className="sr-only">
      {focused === null
        ? `The map shows ${payload.world.name}.`
        : `The map shows ${focused.name}, which has ${relationshipCount(model.degree.get(focused.id) ?? 0)}.`}
    </p>
  );

  return (
    <>
      {/* The map keeps this place in every layout. Anywhere else, React
          would build a new scene, with its camera at the start. */}
      <section aria-label="Map" className="absolute inset-0 z-0">
        {map}
      </section>
      {mobile ? (
        <GalaxyMobile
          state={state}
          dispatch={dispatch}
          short={short}
          focused={focused !== null}
          topBar={
            fullScreen ? (
              <div className={cn("flex justify-end", !short && "p-2")}>
                {exitFullScreen}
              </div>
            ) : short ? (
              <ShortScreenActions
                toolbar={toolbar}
                timeRange={
                  roomyRow || model.range === null
                    ? null
                    : {
                        open: rangeOpen,
                        onToggle: () => setRangeOpen((open) => !open),
                      }
                }
                dispatch={dispatch}
              />
            ) : (
              <GalaxyTopBar
                className="pointer-events-auto relative bg-background/85 backdrop-blur"
                focused={focused !== null}
                connectingFrom={connectingFrom}
                touch={touch}
                arrangement={state.arrangement}
                zoomLimit={state.zoomLimit}
                compact
                collapsedPanels={collapsedPanels}
                toolbar={toolbar}
                dispatch={dispatch}
              />
            )
          }
          viewControls={
            fullScreen ? null : (
              <>
                {short && (
                  <ResetViewButton
                    className="bg-card/90 backdrop-blur"
                    dispatch={dispatch}
                  />
                )}
                <ViewControls
                  focused={focused !== null}
                  arrangement={state.arrangement}
                  zoomLimit={state.zoomLimit}
                  dispatch={dispatch}
                />
              </>
            )
          }
          notice={
            short && connectingFrom !== null ? (
              <ConnectStatus
                source={connectingFrom}
                touch={touch}
                onCancel={() => dispatch({ type: "cancelConnect" })}
              />
            ) : null
          }
          timeline={timeline}
          browser={browser}
          details={details}
          legend={legend}
          searchFocusRequested={searchFocusRequested}
        />
      ) : (
        <>
          {fullScreen ? (
            <div className="absolute top-2 right-2 z-20">{exitFullScreen}</div>
          ) : (
            <GalaxyTopBar
              focused={focused !== null}
              connectingFrom={connectingFrom}
              touch={touch}
              arrangement={state.arrangement}
              zoomLimit={state.zoomLimit}
              collapsedPanels={collapsedPanels}
              toolbar={toolbar}
              dispatch={dispatch}
            />
          )}

          {showBrowser && (
            <div
              data-galaxy-panel="left"
              className="absolute top-16 bottom-24 left-2 z-10 w-(--galaxy-browser-width)"
            >
              <GalaxyPanelFrame
                label="Entity browser"
                closeLabel="Hide entity browser"
                onClose={() =>
                  dispatch({ type: "togglePanel", panel: "browser" })
                }
              >
                {browser}
              </GalaxyPanelFrame>
            </div>
          )}
          {showDetail && (
            <div
              data-galaxy-panel="right"
              className="absolute top-16 right-2 bottom-24 z-10 w-(--galaxy-detail-width)"
            >
              <GalaxyPanelFrame
                label="Details"
                closeLabel="Hide details"
                onClose={() =>
                  dispatch({ type: "togglePanel", panel: "detail" })
                }
              >
                {details}
              </GalaxyPanelFrame>
            </div>
          )}

          {legend && (
            // The view is framed above the legend. The button that shows it again
            // takes only a corner, so it doesn't count.
            <div
              data-galaxy-panel={state.legend ? "bottom" : undefined}
              className={cn(
                "pointer-events-none absolute bottom-24 z-10 *:pointer-events-auto",
                showBrowser
                  ? "left-[calc(var(--galaxy-browser-width)+1rem)]"
                  : "left-2",
                showDetail
                  ? "right-[calc(var(--galaxy-detail-width)+1rem)]"
                  : "right-2",
              )}
            >
              {legend}
            </div>
          )}

          <div
            data-galaxy-panel="bottom"
            className="absolute inset-x-0 bottom-0 z-20 border-t bg-background/85 backdrop-blur"
          >
            {timeline}
          </div>
        </>
      )}
      {announcement}
      {lineMenu}
    </>
  );
}

/** A clicked line's relationships, and where the click was in the viewport. */
interface LineChoice {
  at: { x: number; y: number };
  relationships: { id: string; text: string }[];
}

/** Asks which of a line's relationships to edit, at the point clicked. */
function LineChoiceMenu({
  choice,
  open,
  onOpenChange,
  editing,
}: {
  choice: LineChoice;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  editing: GalaxyEditing;
}) {
  const { x, y } = choice.at;
  const anchor = useMemo(
    () => ({ getBoundingClientRect: () => new DOMRect(x, y, 0, 0) }),
    [x, y],
  );
  return (
    <DropdownMenu open={open} onOpenChange={onOpenChange}>
      <DropdownMenuContent
        anchor={anchor}
        aria-label="Edit relationship"
        className="w-auto max-w-80"
      >
        <DropdownMenuGroup>
          <DropdownMenuLabel>Edit relationship</DropdownMenuLabel>
          {choice.relationships.map((relationship) => (
            <DropdownMenuItem
              key={relationship.id}
              onClick={() => editing.onEdit(relationship.id)}
            >
              <Pencil />
              {relationship.text}
            </DropdownMenuItem>
          ))}
        </DropdownMenuGroup>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

function GalaxyPanelFrame({
  label,
  closeLabel,
  onClose,
  children,
}: {
  label: string;
  closeLabel: string;
  onClose: () => void;
  children?: ReactNode;
}) {
  return (
    <section aria-label={label} className="max-h-full overflow-y-auto">
      <SignalPanel
        label={label}
        action={
          <Button
            variant="ghost"
            size="icon"
            className="pointer-coarse:size-11"
            aria-label={closeLabel}
            onClick={onClose}
          >
            <X />
          </Button>
        }
      >
        {children}
      </SignalPanel>
    </section>
  );
}

/**
 * The scene, once the layout, the theme's label font, and the scene code have
 * loaded; a loading state until then.
 */
function GalaxyMap({
  model,
  state,
  audience,
  worldSlug,
  filterYear,
  scene,
  displayFont,
  reducedMotion,
  freeRect,
  dispatch,
  onPickLine,
  onContextLost,
}: {
  model: GalaxyModel;
  state: GalaxyState;
  audience: GalaxyAudience;
  worldSlug: string;
  /** The year the filters read; the entity browser uses the same one. */
  filterYear: number;
  scene: SceneTheme;
  /** Null until the theme's display font has loaded. */
  displayFont: string | null;
  reducedMotion: boolean;
  freeRect: GalaxySceneProps["freeRect"];
  dispatch: (action: GalaxyAction) => void;
  onPickLine: GalaxySceneProps["onPickLine"];
  onContextLost: () => void;
}) {
  const home = useGalaxyLayout(model, { audience, worldSlug });
  const { focusId, depth, filters, year, hoverId, locateId } = state;
  // The last located entity stays drawn after its highlight ends, so in a
  // large world it doesn't vanish while the reader looks at it.
  const [locatedId, setLocatedId] = useState(locateId);
  if (locateId !== null && locateId !== locatedId) setLocatedId(locateId);
  const framedIds = useMemo(
    () =>
      visibleEntityIds(model, {
        focusId,
        depth,
        limit: GALAXY_SCENE_LIMIT,
        // "Connected now" depends on the year, and playing the timeline must
        // not change which entities are drawn.
        matchIds: matchingIds(model, { ...filters, connectedNow: false }, 0),
      }),
    [model, focusId, depth, filters],
  );
  // So does the last one pointed at in the browser, until the next.
  const [askedForId, setAskedForId] = useState<string | null>(null);
  if (
    hoverId !== null &&
    hoverId !== askedForId &&
    framedIds !== null &&
    !framedIds.has(hoverId)
  ) {
    setAskedForId(hoverId);
  }
  const visibleIds = useMemo(
    () => withAskedFor(model, framedIds, [locatedId, askedForId]),
    [model, framedIds, locatedId, askedForId],
  );
  const matchIds = useMemo(
    () => matchingIds(model, filters, filterYear),
    [model, filters, filterYear],
  );
  // Pointing at a connection of the focus, on the map or in a panel, reads
  // out its relationship on the line between them.
  const hoveredLine =
    focusId !== null && hoverId !== null && hoverId !== focusId
      ? pairKey(focusId, hoverId)
      : null;
  const hoverLine =
    state.hoverLine ??
    (hoveredLine !== null && model.pairs.has(hoveredLine) ? hoveredLine : null);

  const onPick = useCallback(
    (id: string | null) => dispatch({ type: "pick", id }),
    [dispatch],
  );
  const onHover = useCallback(
    (id: string | null) => dispatch({ type: "hover", id }),
    [dispatch],
  );
  const onHoverLine = useCallback(
    (key: string | null) => dispatch({ type: "hoverLine", key }),
    [dispatch],
  );
  const onZoomLimit = useCallback(
    (limit: GalaxyState["zoomLimit"]) => dispatch({ type: "zoomLimit", limit }),
    [dispatch],
  );

  if (home === null || displayFont === null) return <MapLoading />;
  return (
    <div
      role="img"
      aria-label={`Relationship map of ${model.payload.world.name}`}
      className="size-full"
    >
      <GalaxyScene
        model={model}
        home={home}
        visibleIds={visibleIds}
        framedIds={framedIds}
        focusId={focusId}
        hoverId={hoverId}
        hoverLine={hoverLine}
        pointedLine={state.hoverLine}
        locateId={locateId}
        locateRequest={state.locateRequest}
        year={year}
        matchIds={matchIds}
        arrangement={state.arrangement}
        faceViewRequest={state.faceViewRequest}
        frameRequest={state.frameRequest}
        zoomSteps={state.zoomSteps}
        onZoomLimit={onZoomLimit}
        scene={scene}
        displayFont={displayFont}
        freeRect={freeRect}
        reducedMotion={reducedMotion}
        onPick={onPick}
        onHover={onHover}
        onHoverLine={onHoverLine}
        onPickLine={onPickLine}
        onContextLost={onContextLost}
      />
    </div>
  );
}

/** The entities the filters keep, or null when no filter is active. */
function matchingIds(
  model: GalaxyModel,
  filters: GalaxyFilters,
  at: number,
): Set<string> | null {
  if (!filtersActive(filters)) return null;
  return new Set(
    model.payload.entities
      .filter((entity) => matchesFilters(model, entity, filters, at))
      .map((entity) => entity.id),
  );
}
