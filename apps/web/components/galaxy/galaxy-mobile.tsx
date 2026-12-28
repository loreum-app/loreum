"use client";

import { useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { Info, List, X } from "lucide-react";
import { Button } from "@loreum/ui/button";
import {
  Drawer,
  DrawerContent,
  DrawerHeader,
  DrawerTitle,
} from "@loreum/ui/drawer";
import { SignalDot } from "@/components/signal-panel";
import type {
  GalaxyAction,
  GalaxySheet,
  GalaxyState,
} from "@/lib/galaxy/state";
import { cn } from "@/lib/utils";

/**
 * How much of the drawer area a drawer covers part way. At full height it
 * covers the whole area, which ends below the timeline, so the slider stays
 * usable with a drawer open.
 */
export const DRAWER_PART = 0.45;
const DRAWER_FULL = 1;
const SNAP_POINTS = [DRAWER_PART, DRAWER_FULL];

/** Marks the drawer area for the view's free-area measurement. */
export const DRAWER_PANEL = "drawer";

const DRAWERS: Record<
  GalaxySheet["which"],
  { title: string; closeLabel: string }
> = {
  browse: { title: "Entity browser", closeLabel: "Close entity browser" },
  details: { title: "Details", closeLabel: "Close details" },
};

// Touch screens get 44 px targets. The dock is only shown on phones, and the
// short screen's row also in a low window with a mouse.
const dockButton = "min-h-11 min-w-11";
const rowButton = "size-9 pointer-coarse:size-11";
// The width of a short screen's drawer, and of the area the map gives it.
const SIDE_DRAWER_WIDTH = "w-[min(20rem,55%)]";

export interface GalaxyMobileProps {
  state: GalaxyState;
  dispatch: (action: GalaxyAction) => void;
  /** The screen is too short for bars above and below the map (useMapScreen). */
  short: boolean;
  /** Whether an entity is focused; the details drawer opens only for one. */
  focused: boolean;
  /** The map controls, or the button that leaves full screen. */
  topBar: ReactNode;
  /** The compact timeline. */
  timeline: ReactNode;
  /** The compact entity browser. */
  browser: ReactNode;
  details: ReactNode;
  /**
   * The legend, or the button that shows it, in the corner above the dock;
   * null in full screen. It gives way to an open drawer.
   */
  legend: ReactNode | null;
  /**
   * The zoom and arrangement controls, in the other corner above the dock;
   * null in full screen. They give way to an open drawer too.
   */
  viewControls: ReactNode | null;
  /** What connect mode waits for, over the map; null when a bar shows it. */
  notice: ReactNode | null;
  /**
   * Set while `/` waits for the browser's search to take focus. The drawer
   * then leaves focus alone when it opens, so the search can take it.
   */
  searchFocusRequested: boolean;
}

/**
 * The phone layout, over the map: the map controls and the timeline at the
 * top, the view controls and the legend above the dock, and a dock at the
 * bottom with Browse and Details. Touches between these parts reach the map.
 * The browser and the details open in a drawer that rises from the dock. The
 * reader swipes it between part way and full height, or down to close it. At
 * full height the drawer ends below the timeline.
 *
 * On a short screen, such as a phone on its side, one row at the top holds
 * Browse, Details, the timeline, and the remaining controls, and the drawer
 * opens from the right beside the map.
 */
export function GalaxyMobile({
  state,
  dispatch,
  short,
  focused,
  topBar,
  timeline,
  browser,
  details,
  legend,
  viewControls,
  notice,
  searchFocusRequested,
}: GalaxyMobileProps) {
  const { fullScreen, sheet } = state;
  const open = fullScreen ? null : sheet;
  // The drawer keeps its last content while it slides away.
  const [shown, setShown] = useState<GalaxySheet["which"]>(
    open?.which ?? "browse",
  );
  if (open !== null && open.which !== shown) setShown(open.which);
  // The drawer renders into the area between the timeline and the dock, so
  // its snap points are fractions of that area and the view's keys and
  // search lookup, which are scoped to the view, reach into it.
  const [drawerArea, setDrawerArea] = useState<HTMLDivElement | null>(null);
  const popup = useRef<HTMLDivElement>(null);
  const browseButton = useRef<HTMLButtonElement>(null);
  const detailsButton = useRef<HTMLButtonElement>(null);

  // When the drawer swaps its content, such as after a card in the browser
  // focuses its entity, the focused element goes away with the old content.
  // So does its close button when the phone is turned, as the header moves.
  // Focus then moves to the drawer, so the reader stays in it.
  const drawerOpen = open !== null;
  useLayoutEffect(() => {
    const active = document.activeElement;
    if (drawerOpen && (active === null || active === document.body)) {
      popup.current?.focus();
    }
  }, [shown, drawerOpen, short]);

  // Focus inside the drawer, or lost with its content, returns to the dock
  // button that opens it. Focus the reader moved elsewhere, such as onto the
  // map, stays where it is.
  const returnFocus = () => {
    const active = document.activeElement;
    const inDrawer =
      active === null ||
      active === document.body ||
      (popup.current?.contains(active) ?? false);
    if (!inDrawer) return false;
    // Escape in the details clears the focus, which disables Details as the
    // drawer closes, so focus then goes to Browse.
    const opener = shown === "browse" ? browseButton : detailsButton;
    if (opener.current && !opener.current.disabled) return opener.current;
    return browseButton.current ?? true;
  };

  const toggle = (
    which: GalaxySheet["which"],
    snap: GalaxySheet["snap"],
  ): GalaxyAction =>
    open?.which === which
      ? { type: "closeSheet" }
      : { type: "openSheet", which, snap };
  const drawer = DRAWERS[shown];

  const drawerHeader = (
    <DrawerHeader className="pr-2">
      <DrawerTitle className="eyebrow flex items-center gap-2 text-muted-foreground">
        <SignalDot />
        {drawer.title}
      </DrawerTitle>
      <Button
        variant="ghost"
        size="icon"
        className="size-11"
        aria-label={drawer.closeLabel}
        onClick={() => dispatch({ type: "closeSheet" })}
      >
        <X />
      </Button>
    </DrawerHeader>
  );
  const panelButtons = (
    <>
      <Button
        ref={browseButton}
        variant="outline"
        size={short ? "icon" : "default"}
        className={short ? rowButton : cn(dockButton, "flex-1")}
        aria-pressed={open?.which === "browse"}
        onClick={() => dispatch(toggle("browse", "full"))}
      >
        <List aria-hidden />
        <span className={cn(short && "sr-only")}>Browse</span>
      </Button>
      <Button
        ref={detailsButton}
        variant="outline"
        size={short ? "icon" : "default"}
        className={short ? rowButton : cn(dockButton, "flex-1")}
        aria-pressed={open?.which === "details"}
        disabled={!focused}
        onClick={() => dispatch(toggle("details", "part"))}
      >
        <Info aria-hidden />
        <span className={cn(short && "sr-only")}>Details</span>
      </Button>
    </>
  );

  return (
    <div className="pointer-events-none absolute inset-0 flex flex-col">
      {short ? (
        <div
          data-galaxy-panel="top"
          className="pointer-events-auto relative z-20 border-b bg-background/85 backdrop-blur"
        >
          <div className="flex items-start gap-2 px-2 py-1">
            {!fullScreen && (
              <nav aria-label="Map panels" className="flex shrink-0 gap-1">
                {panelButtons}
              </nav>
            )}
            {timeline}
            {topBar}
          </div>
        </div>
      ) : (
        <div className="pointer-events-auto relative z-20 flex flex-col">
          {topBar}
          <div
            data-galaxy-panel="top"
            className="border-y bg-background/85 backdrop-blur"
          >
            {timeline}
          </div>
        </div>
      )}

      <div
        ref={setDrawerArea}
        data-galaxy-panel={short ? undefined : DRAWER_PANEL}
        // The camera frames the map above the drawer's resting height, so a
        // drawer still sliding in is already allowed for.
        data-galaxy-drawer-rest={
          short || open === null
            ? undefined
            : open.snap === "part"
              ? DRAWER_PART
              : DRAWER_FULL
        }
        className="pointer-events-none relative z-10 min-h-0 flex-1 overflow-hidden"
      >
        {short && open !== null && (
          // The camera frames the map beside the drawer. This has the
          // drawer's width from the start, while the drawer slides in.
          <div
            data-galaxy-panel="right"
            className={cn("absolute inset-y-0 right-0", SIDE_DRAWER_WIDTH)}
          />
        )}
        {notice !== null && (
          <div className="absolute top-2 left-2 *:pointer-events-auto">
            {notice}
          </div>
        )}
        {open === null && (viewControls !== null || legend !== null) && (
          <div className="absolute inset-x-2 bottom-2 flex flex-wrap items-end gap-2 *:pointer-events-auto">
            {viewControls}
            {legend !== null && <div className="ml-auto">{legend}</div>}
          </div>
        )}
      </div>

      {drawerArea && (
        <Drawer
          // One drawer changes sides when the phone is turned, so it stays
          // open with its focus and its place in the list.
          swipeDirection={short ? "right" : "down"}
          open={open !== null}
          onOpenChange={(next, event) => {
            if (next) return;
            if (event.reason === "swipe") {
              dispatch({ type: "closeSheet" });
              return;
            }
            // The view's state decides when the drawer closes. Escape goes
            // to the view's key handler, which clears a search or the focus
            // before it closes the drawer, so Base UI leaves the key alone.
            event.cancel();
            event.allowPropagation();
          }}
          snapPoints={short ? undefined : SNAP_POINTS}
          snapPoint={open?.snap === "full" ? DRAWER_FULL : DRAWER_PART}
          onSnapPointChange={(point) => {
            // Closing resets the snap point after the close, so the change
            // goes through the reducer, which ignores it once the drawer has
            // closed.
            if (short || point === null) return;
            dispatch({
              type: "snapSheet",
              snap: point === DRAWER_FULL ? "full" : "part",
            });
          }}
          disablePointerDismissal
        >
          <DrawerContent
            container={drawerArea}
            viewportClassName="absolute inset-0 z-auto"
            // The popup fills the area and slides down to rest part way. Its
            // padding matches the hidden part, so the list scrolls within
            // what shows.
            className={
              short
                ? SIDE_DRAWER_WIDTH
                : "h-full pb-(--drawer-snap-point-offset)"
            }
            side={short ? "right" : "bottom"}
            ref={popup}
            // Base UI focuses the popup itself by default.
            initialFocus={searchFocusRequested ? false : undefined}
            finalFocus={returnFocus}
          >
            {/* The reader also swipes an upright drawer by its header, which
                works only outside the scrolling part. */}
            {!short && drawerHeader}
            <div
              // Each panel starts at its own top, not where the other one
              // was scrolled to.
              key={shown}
              className={cn(
                "min-h-0 flex-1 overflow-y-auto overscroll-contain",
                !short && "border-t",
              )}
            >
              {/* A short drawer has no height to spare for a fixed header. */}
              {short && drawerHeader}
              {shown === "browse" ? browser : details}
            </div>
          </DrawerContent>
        </Drawer>
      )}

      {!short && !fullScreen && (
        <nav
          aria-label="Map panels"
          data-galaxy-panel="bottom"
          className="pointer-events-auto relative z-20 flex gap-1.5 border-t bg-background/85 p-2 pb-[max(0.5rem,env(safe-area-inset-bottom))] backdrop-blur"
        >
          {panelButtons}
        </nav>
      )}
    </div>
  );
}
