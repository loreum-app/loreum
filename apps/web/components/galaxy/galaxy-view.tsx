"use client";

import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useReducer,
  useRef,
  useState,
  useSyncExternalStore,
  type JSX,
  type ReactNode,
} from "react";
import dynamic from "next/dynamic";
import Link from "next/link";
import { X } from "lucide-react";
import type { GalaxyEntity, GalaxyPayload } from "@loreum/types";
import { Button } from "@loreum/ui/button";
import { Slider } from "@loreum/ui/slider";
import { useIsMobile } from "@/hooks/use-mobile";
import { useMediaQuery } from "@/components/timeline-chart/browser-hooks";
import { SignalPanel } from "@/components/signal-panel";
import { filtersActive, matchesFilters } from "@/lib/galaxy/browse";
import { GALAXY_SCENE_LIMIT, visibleEntityIds } from "@/lib/galaxy/depth";
import type { GalaxyAudience } from "@/lib/galaxy/layout-cache";
import { buildGalaxyModel, type GalaxyModel } from "@/lib/galaxy/model";
import {
  galaxyReducer,
  galaxySteps,
  initialGalaxyState,
  keyToAction,
  type GalaxyAction,
  type GalaxyPanel,
  type GalaxyState,
} from "@/lib/galaxy/state";
import { readGalaxyUrl, writeGalaxyUrl } from "@/lib/galaxy/url-state";
import { detectWebGL } from "@/lib/galaxy/webgl";
import { readThemeFont, sceneTheme } from "@/lib/themes/scene";
import { useProjectTheme } from "@/lib/themes/use-project-theme";
import { formatEraBound } from "@/lib/timeline-dates";
import { EntityBrowser, GALAXY_SEARCH_ATTRIBUTE } from "./entity-browser";
import { GalaxyFallbackNote } from "./galaxy-fallback-note";
import { GalaxyTopBar } from "./galaxy-top-bar";
import type { GalaxySceneProps } from "./scene/galaxy-scene";
import { useGalaxyLayout } from "./use-galaxy-layout";

// Three.js loads only here, so pages without the map don't download it.
const GalaxyScene = dynamic(
  () => import("./scene/galaxy-scene").then((m) => m.GalaxyScene),
  { ssr: false, loading: () => <MapLoading /> },
);

export interface GalaxyViewProps {
  payload: GalaxyPayload;
  /** Who is looking; the layout is cached per world and audience. */
  audience: GalaxyAudience;
  entityHref: (entity: GalaxyEntity) => string;
  /** The page's relationship list, shown when the map can't be drawn. */
  list: ReactNode;
  /** Workspace only: the page's create, edit, and delete dialogs. */
  editing?: {
    onAdd: (sourceSlug: string, targetSlug?: string) => void;
    onEdit: (relationshipId: string) => void;
    onDelete: (relationshipId: string) => void;
  };
  /** Page actions shown in the top bar. */
  toolbar?: ReactNode;
}

const CONTAINER = "relative h-full overflow-hidden";
const REDUCED_MOTION = "(prefers-reduced-motion: reduce)";
/** The address keeps the year once the slider has rested this long. */
const YEAR_URL_DELAY_MS = 300;
/** How long the locate highlight stays on. */
const LOCATE_MS = 3000;

const noSubscription = () => () => {};

/** False while rendering on the server and hydrating, true afterwards. */
function useHydrated(): boolean {
  return useSyncExternalStore(
    noSubscription,
    () => true,
    () => false,
  );
}

/**
 * The relationship galaxy with its panels, top bar, and timeline. It renders
 * on the server as a loading state; in the browser it reads the focus, year,
 * and arrangement from the address and keeps them there as the reader moves
 * around. When the device has no WebGL, or the scene loses its context for
 * good, it shows the page's list with a note instead.
 */
export function GalaxyView(props: GalaxyViewProps): JSX.Element {
  const model = useMemo(() => buildGalaxyModel(props.payload), [props.payload]);
  const hydrated = useHydrated();
  if (!hydrated) {
    return (
      <div className={CONTAINER}>
        <MapLoading />
      </div>
    );
  }
  return <GalaxyStage {...props} model={model} />;
}

function MapLoading() {
  return (
    <div
      role="status"
      className="absolute inset-0 grid place-items-center text-sm text-muted-foreground"
    >
      Loading the relationship map
    </div>
  );
}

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

type StageProps = GalaxyViewProps & { model: GalaxyModel };

/** Everything that needs the browser: it renders only after hydration. */
function GalaxyStage({
  model,
  payload,
  audience,
  entityHref,
  list,
  editing,
  toolbar,
}: StageProps) {
  const mobile = useIsMobile();
  const reducedMotion = useMediaQuery(REDUCED_MOTION);
  const editable = editing !== undefined;
  const reducer = useMemo(
    () => galaxyReducer(model, { reducedMotion, editable }),
    [model, reducedMotion, editable],
  );
  const [state, dispatch] = useReducer(reducer, null, () =>
    initialGalaxyState(
      model,
      readGalaxyUrl(new URLSearchParams(window.location.search), model),
      { mobile },
    ),
  );

  // A new payload drops focus, history, and connect references to entities
  // it no longer has, before anything renders with them.
  const [reconciledModel, setReconciledModel] = useState(model);
  if (reconciledModel !== model) {
    setReconciledModel(model);
    dispatch({ type: "reconcile", model });
  }

  const [webgl] = useState(detectWebGL);
  const [contextLost, setContextLost] = useState(false);
  const onContextLost = useCallback(() => setContextLost(true), []);
  const mapShown = webgl && !contextLost;

  const latest = useRef({ state, reducer, model, editing, mobile });
  useLayoutEffect(() => {
    latest.current = { state, reducer, model, editing, mobile };
  });

  const container = useRef<HTMLDivElement>(null);
  // The area the panels leave free. The camera rig measures it every frame to
  // center the view in it, so the view follows panels as they open, close, or
  // resize; it also sizes each new view's framing to it.
  const freeRect = useCallback(() => {
    const element = container.current;
    if (!element) return { left: 0, top: 0, right: 0, bottom: 0 };
    const box = element.getBoundingClientRect();
    const free = { left: 0, top: 0, right: box.width, bottom: box.height };
    const panels = element.querySelectorAll<HTMLElement>("[data-galaxy-panel]");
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
      }
    }
    return free;
  }, []);

  const [searchFocusRequest, setSearchFocusRequest] = useState(0);
  useEffect(() => {
    if (searchFocusRequest === 0) return;
    container.current
      ?.querySelector<HTMLElement>(`[${GALAXY_SEARCH_ATTRIBUTE}]`)
      ?.focus();
  }, [searchFocusRequest]);

  // Keys go through keyToAction from one capture-phase listener, so the map
  // sees them before the page (the wiki's own `/` shortcut skips keys the
  // map handled). Escape in a text field waits for the bubble phase, so the
  // field can use it first, such as to clear a search.
  useEffect(() => {
    if (!mapShown) return;
    const handle = (event: KeyboardEvent) => {
      const target = event.target;
      // Keys typed in a dialog or elsewhere on the page are theirs.
      if (
        target !== document.body &&
        !(target instanceof Node && container.current?.contains(target))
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
        const hasSearch = container.current?.querySelector(
          `[${GALAXY_SEARCH_ATTRIBUTE}]`,
        );
        if (!hasSearch && !mobile) return;
        event.preventDefault();
        if (mobile) {
          dispatch({ type: "openSheet", which: "browse", snap: "full" });
        }
        setSearchFocusRequest((count) => count + 1);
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
  }, [mapShown]);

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
  }, [state.locateId]);

  useEffect(() => {
    if (!state.playing) return;
    let frame = 0;
    let last = performance.now();
    const advance = (now: number) => {
      dispatch({ type: "tick", seconds: (now - last) / 1000 });
      last = now;
      frame = requestAnimationFrame(advance);
    };
    frame = requestAnimationFrame(advance);
    return () => cancelAnimationFrame(frame);
  }, [state.playing]);

  if (!mapShown) {
    return (
      <div className="space-y-4">
        <GalaxyFallbackNote />
        {list}
      </div>
    );
  }

  const focused =
    state.focusId === null ? null : (model.byId.get(state.focusId) ?? null);
  const { cinema, panels, sheet } = state;
  const showBrowser = !mobile && !cinema && panels.browser;
  const showDetail = !mobile && !cinema && focused !== null && panels.detail;
  const collapsedPanels: GalaxyPanel[] = mobile
    ? []
    : [
        ...(panels.browser ? [] : (["browser"] as const)),
        ...(focused !== null && !panels.detail ? (["detail"] as const) : []),
      ];
  const mobileSheet =
    mobile && !cinema && sheet !== null
      ? sheet.which === "details" && focused === null
        ? null
        : sheet.which
      : null;

  const browserPanel = (
    <GalaxyPanelFrame
      label="Entity browser"
      closeLabel={mobile ? "Close entity browser" : "Hide entity browser"}
      onClose={() =>
        dispatch(
          mobile
            ? { type: "closeSheet" }
            : { type: "togglePanel", panel: "browser" },
        )
      }
    >
      <EntityBrowser
        model={model}
        state={state}
        dispatch={dispatch}
        entityHref={entityHref}
        compact={mobile}
      />
    </GalaxyPanelFrame>
  );
  const detailPanel = focused && (
    <GalaxyPanelFrame
      label="Details"
      closeLabel={mobile ? "Close details" : "Hide details"}
      onClose={() =>
        dispatch(
          mobile
            ? { type: "closeSheet" }
            : { type: "togglePanel", panel: "detail" },
        )
      }
    >
      <div className="space-y-2 p-4">
        <h2 className="font-display text-lg font-semibold">{focused.name}</h2>
        {focused.summary && (
          <p className="text-sm text-muted-foreground">{focused.summary}</p>
        )}
        <Link
          href={entityHref(focused)}
          className="inline-block text-sm text-link underline-offset-4 hover:underline"
        >
          Open {focused.name}
        </Link>
      </div>
    </GalaxyPanelFrame>
  );

  return (
    <div ref={container} className={CONTAINER}>
      <div className="absolute inset-0">
        <GalaxyMap
          model={model}
          state={state}
          audience={audience}
          worldSlug={payload.world.slug}
          reducedMotion={reducedMotion}
          freeRect={freeRect}
          dispatch={dispatch}
          onContextLost={onContextLost}
        />
      </div>

      {cinema ? (
        <Button
          variant="outline"
          className="absolute top-2 right-2 z-20 pointer-coarse:h-11"
          onClick={() => dispatch({ type: "toggleCinema" })}
        >
          Exit cinema mode
        </Button>
      ) : (
        <GalaxyTopBar
          focused={focused !== null}
          arrangement={state.arrangement}
          legend={state.legend}
          collapsedPanels={collapsedPanels}
          onBrowse={
            mobile
              ? () =>
                  dispatch({ type: "openSheet", which: "browse", snap: "part" })
              : undefined
          }
          toolbar={toolbar}
          dispatch={dispatch}
        />
      )}

      {showBrowser && (
        <div
          data-galaxy-panel="left"
          className="absolute top-16 bottom-24 left-2 z-10 w-72"
        >
          {browserPanel}
        </div>
      )}
      {showDetail && (
        <div
          data-galaxy-panel="right"
          className="absolute top-16 right-2 bottom-24 z-10 w-80"
        >
          {detailPanel}
        </div>
      )}
      {mobileSheet && (
        <div
          data-galaxy-panel="bottom"
          className="absolute inset-x-2 bottom-20 z-10 max-h-[50%] overflow-y-auto"
        >
          {mobileSheet === "browse" ? browserPanel : detailPanel}
        </div>
      )}

      <GalaxyYearBar model={model} year={state.year} dispatch={dispatch} />
    </div>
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

/** The story year slider along the bottom of the map. */
function GalaxyYearBar({
  model,
  year,
  dispatch,
}: {
  model: GalaxyModel;
  year: number;
  dispatch: (action: GalaxyAction) => void;
}) {
  const { range } = model;
  const { calendar } = model.payload;
  const steps = galaxySteps(model);
  return (
    <div
      data-galaxy-panel="bottom"
      className="absolute inset-x-0 bottom-0 z-20 flex items-center gap-4 border-t bg-background/85 px-4 py-3 backdrop-blur"
    >
      <span className="w-24 shrink-0 font-mono text-xs tabular-nums text-muted-foreground">
        {range ? formatEraBound(year, calendar) : "No timeline yet"}
      </span>
      <Slider
        value={year}
        min={range?.start ?? 0}
        max={range?.end ?? 1}
        step={steps.small}
        largeStep={steps.large}
        disabled={range === null}
        onValueChange={(value) => {
          if (typeof value === "number")
            dispatch({ type: "setYear", year: value });
        }}
        thumbProps={{
          "aria-label": "Story year",
          getAriaValueText: (_formatted, value) =>
            formatEraBound(value, calendar),
        }}
        className="pointer-coarse:py-4"
      />
    </div>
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
  reducedMotion,
  freeRect,
  dispatch,
  onContextLost,
}: {
  model: GalaxyModel;
  state: GalaxyState;
  audience: GalaxyAudience;
  worldSlug: string;
  reducedMotion: boolean;
  freeRect: GalaxySceneProps["freeRect"];
  dispatch: (action: GalaxyAction) => void;
  onContextLost: () => void;
}) {
  const home = useGalaxyLayout(model, { audience, worldSlug });
  const { theme, mode } = useProjectTheme();
  const scene = sceneTheme(theme, mode);

  // Fonts load with preload: false, so canvas text drawn before the face
  // loads would use a fallback. A theme change keeps the previous family
  // until the new one has loaded.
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

  const { focusId, depth, filters, year } = state;
  const visibleIds = useMemo(
    () =>
      visibleEntityIds(model, { focusId, depth, limit: GALAXY_SCENE_LIMIT }),
    [model, focusId, depth],
  );
  const matchIds = useMemo(
    () =>
      filtersActive(filters)
        ? new Set(
            model.payload.entities
              .filter((entity) => matchesFilters(model, entity, filters, year))
              .map((entity) => entity.id),
          )
        : null,
    [model, filters, year],
  );

  const onPick = useCallback(
    (id: string | null) => dispatch({ type: "pick", id }),
    [dispatch],
  );
  const onHover = useCallback(
    (id: string | null) => dispatch({ type: "hover", id }),
    [dispatch],
  );

  if (home === null || displayFont === null) return <MapLoading />;
  return (
    <GalaxyScene
      model={model}
      home={home}
      visibleIds={visibleIds}
      focusId={focusId}
      hoverId={state.hoverId}
      locateId={state.locateId}
      year={year}
      matchIds={matchIds}
      arrangement={state.arrangement}
      faceViewRequest={state.faceViewRequest}
      scene={scene}
      displayFont={displayFont}
      freeRect={freeRect}
      reducedMotion={reducedMotion}
      onPick={onPick}
      onHover={onHover}
      onContextLost={onContextLost}
    />
  );
}
