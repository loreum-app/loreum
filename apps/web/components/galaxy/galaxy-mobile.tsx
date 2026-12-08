"use client";

import { useState, type ReactNode } from "react";
import { BookOpen, Info, List, X } from "lucide-react";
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

// Touch screens get 44 px targets; the dock is only shown on phones.
const dockButton = "min-h-11 min-w-11";

export interface GalaxyMobileProps {
  state: GalaxyState;
  dispatch: (action: GalaxyAction) => void;
  /** Whether an entity is focused; the details drawer opens only for one. */
  focused: boolean;
  /** The map controls, or the button that leaves cinema mode. */
  topBar: ReactNode;
  /** The compact timeline. */
  timeline: ReactNode;
  map: ReactNode;
  /** The compact entity browser. */
  browser: ReactNode;
  details: ReactNode;
  /** The legend, or null while it is hidden; it gives way to an open drawer. */
  legend: ReactNode | null;
}

/**
 * The phone layout: the map controls and the timeline at the top, the map
 * behind everything, and a dock at the bottom with Browse, Details, and
 * Legend. The browser and the details open in a drawer that rises from the
 * dock. The reader swipes it between part way and full height, or down to
 * close it. At full height the drawer ends below the timeline.
 */
export function GalaxyMobile({
  state,
  dispatch,
  focused,
  topBar,
  timeline,
  map,
  browser,
  details,
  legend,
}: GalaxyMobileProps) {
  const { cinema, sheet } = state;
  const open =
    cinema || sheet === null || (sheet.which === "details" && !focused)
      ? null
      : sheet;
  // The drawer keeps its last content while it slides away.
  const [shown, setShown] = useState<GalaxySheet["which"]>(
    open?.which ?? "browse",
  );
  if (open !== null && open.which !== shown) setShown(open.which);
  // The drawer renders into the area between the timeline and the dock, so
  // its snap points are fractions of that area and the view's keys and
  // search lookup, which are scoped to the view, reach into it.
  const [drawerArea, setDrawerArea] = useState<HTMLDivElement | null>(null);

  const toggle = (
    which: GalaxySheet["which"],
    snap: GalaxySheet["snap"],
  ): GalaxyAction =>
    open?.which === which
      ? { type: "closeSheet" }
      : { type: "openSheet", which, snap };
  const drawer = DRAWERS[shown];

  return (
    <div className="absolute inset-0 flex flex-col">
      <div className="relative z-20 flex flex-col">
        {topBar}
        <div
          data-galaxy-panel="top"
          className="border-y bg-background/85 backdrop-blur"
        >
          {timeline}
        </div>
      </div>

      <section aria-label="Map" className="absolute inset-0 z-0">
        {map}
      </section>

      <div
        ref={setDrawerArea}
        data-galaxy-panel={DRAWER_PANEL}
        // The camera frames the map above the drawer's resting height, so a
        // drawer still sliding in is already allowed for.
        data-galaxy-drawer-rest={
          open === null
            ? undefined
            : open.snap === "part"
              ? DRAWER_PART
              : DRAWER_FULL
        }
        className="pointer-events-none relative z-10 min-h-0 flex-1 overflow-hidden"
      >
        {legend !== null && open === null && (
          <div className="absolute right-2 bottom-2">{legend}</div>
        )}
      </div>

      {drawerArea && (
        <Drawer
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
          snapPoints={SNAP_POINTS}
          snapPoint={open?.snap === "full" ? DRAWER_FULL : DRAWER_PART}
          onSnapPointChange={(point) => {
            // Closing resets the snap point after the close, so the change
            // goes through the reducer, which ignores it once the drawer has
            // closed.
            if (point === null) return;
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
            className="h-full pb-(--drawer-snap-point-offset)"
            initialFocus={false}
            finalFocus={false}
          >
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
            <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain border-t">
              {shown === "browse" ? browser : details}
            </div>
          </DrawerContent>
        </Drawer>
      )}

      {!cinema && (
        <nav
          aria-label="Map panels"
          data-galaxy-panel="bottom"
          className="relative z-20 flex gap-1.5 border-t bg-background/85 p-2 pb-[max(0.5rem,env(safe-area-inset-bottom))] backdrop-blur"
        >
          <Button
            variant="outline"
            className={cn(dockButton, "flex-1")}
            aria-pressed={open?.which === "browse"}
            onClick={() => dispatch(toggle("browse", "full"))}
          >
            <List aria-hidden />
            Browse
          </Button>
          <Button
            variant="outline"
            className={cn(dockButton, "flex-1")}
            aria-pressed={open?.which === "details"}
            disabled={!focused}
            onClick={() => dispatch(toggle("details", "part"))}
          >
            <Info aria-hidden />
            Details
          </Button>
          <Button
            variant="outline"
            size="icon"
            className={dockButton}
            aria-label="Legend"
            aria-pressed={state.legend}
            onClick={() => dispatch({ type: "toggleLegend" })}
          >
            <BookOpen aria-hidden />
          </Button>
        </nav>
      )}
    </div>
  );
}
