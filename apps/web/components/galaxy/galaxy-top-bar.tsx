"use client";

import type { ReactNode } from "react";
import {
  Maximize,
  PanelLeftOpen,
  PanelRightOpen,
  RotateCcw,
  ZoomIn,
  ZoomOut,
} from "lucide-react";
import { Button } from "@loreum/ui/button";
import { ToggleGroup, ToggleGroupItem } from "@loreum/ui/toggle-group";
import type { FocusArrangement } from "@/lib/galaxy/layout";
import type {
  GalaxyAction,
  GalaxyPanel,
  GalaxyState,
} from "@/lib/galaxy/state";
import { cn } from "@/lib/utils";

export interface GalaxyTopBarProps {
  focused: boolean;
  /** The entity connect mode starts from, or null when connect mode is off. */
  connectingFrom: string | null;
  /**
   * The primary pointer is coarse (a touch screen), which usually has no Esc
   * key, so the status names the Cancel button instead.
   */
  touch: boolean;
  arrangement: FocusArrangement;
  /** The direction the map can't zoom any further (GalaxyState.zoomLimit). */
  zoomLimit: GalaxyState["zoomLimit"];
  /**
   * A phone's bar has no room for the zoom and arrangement controls, so its
   * layout shows them (ViewControls) over the map.
   */
  compact?: boolean;
  /** Collapsed panels, each shown as a button that opens it again. */
  collapsedPanels: GalaxyPanel[];
  /** The page's own actions, shown at the end of the bar. */
  toolbar?: ReactNode;
  dispatch: (action: GalaxyAction) => void;
  /** Overrides the bar's placement, which is over the top of the scene. */
  className?: string;
}

const PANEL_TABS: Record<GalaxyPanel, { label: string; icon: ReactNode }> = {
  browser: { label: "Show entity browser", icon: <PanelLeftOpen /> },
  detail: { label: "Show details", icon: <PanelRightOpen /> },
};

// Touch screens get 44 px targets.
const iconButton = "size-9 pointer-coarse:size-11";
// At its limit a zoom button keeps the keyboard's focus, so it is only marked
// as disabled.
const zoomButton = cn(
  iconButton,
  "bg-card/90 backdrop-blur aria-disabled:cursor-default aria-disabled:opacity-50",
);

/**
 * The map's controls along the top of the scene. The bar lets pointer events
 * through between its controls so the scene can still be dragged there.
 */
export function GalaxyTopBar({
  focused,
  connectingFrom,
  touch,
  arrangement,
  zoomLimit,
  compact = false,
  collapsedPanels,
  toolbar,
  dispatch,
  className,
}: GalaxyTopBarProps) {
  return (
    <div
      role="toolbar"
      aria-label="Map controls"
      data-galaxy-panel="top"
      className={cn(
        "pointer-events-none absolute inset-x-0 top-0 z-20 flex flex-wrap items-center gap-2 p-2 *:pointer-events-auto",
        className,
      )}
    >
      {collapsedPanels.map((panel) => (
        <Button
          key={panel}
          variant="outline"
          size="icon"
          className={iconButton}
          aria-label={PANEL_TABS[panel].label}
          onClick={() => dispatch({ type: "togglePanel", panel })}
        >
          {PANEL_TABS[panel].icon}
        </Button>
      ))}
      <Button
        variant="outline"
        size="icon"
        className={iconButton}
        aria-label="Reset view"
        onClick={() => dispatch({ type: "resetView" })}
      >
        <RotateCcw />
      </Button>
      {!compact && (
        <ViewControls
          focused={focused}
          arrangement={arrangement}
          zoomLimit={zoomLimit}
          dispatch={dispatch}
        />
      )}
      {connectingFrom !== null && (
        <ConnectStatus
          source={connectingFrom}
          touch={touch}
          onCancel={() => dispatch({ type: "cancelConnect" })}
        />
      )}
      <div className="ml-auto flex items-center gap-2">
        {toolbar}
        <Button
          variant="outline"
          size="icon"
          className={iconButton}
          aria-label="Full screen"
          onClick={() => dispatch({ type: "toggleFullScreen" })}
        >
          <Maximize />
        </Button>
      </div>
    </div>
  );
}

/** Zooms the map and, while something is focused, arranges its connections. */
export function ViewControls({
  focused,
  arrangement,
  zoomLimit,
  dispatch,
}: Pick<
  GalaxyTopBarProps,
  "focused" | "arrangement" | "zoomLimit" | "dispatch"
>) {
  return (
    <>
      <div className="flex gap-1">
        <Button
          variant="outline"
          size="icon"
          className={zoomButton}
          aria-label="Zoom in"
          disabled={zoomLimit === "in"}
          focusableWhenDisabled
          onClick={() => dispatch({ type: "zoom", direction: 1 })}
        >
          <ZoomIn />
        </Button>
        <Button
          variant="outline"
          size="icon"
          className={zoomButton}
          aria-label="Zoom out"
          disabled={zoomLimit === "out"}
          focusableWhenDisabled
          onClick={() => dispatch({ type: "zoom", direction: -1 })}
        >
          <ZoomOut />
        </Button>
      </div>
      {focused && (
        <div className="flex items-center gap-1 rounded-lg border bg-card/90 p-0.5 backdrop-blur">
          <ToggleGroup
            aria-label="Arrangement"
            spacing={0}
            value={[arrangement]}
            onValueChange={(value: string[]) => {
              const next = value[0];
              // A pressed item stays pressed; the group never empties.
              if (next === "sphere" || next === "disc") {
                dispatch({ type: "setArrangement", arrangement: next });
              }
            }}
          >
            <ToggleGroupItem value="sphere" className="pointer-coarse:h-11">
              Sphere
            </ToggleGroupItem>
            <ToggleGroupItem value="disc" className="pointer-coarse:h-11">
              Disc
            </ToggleGroupItem>
          </ToggleGroup>
          <Button
            variant="ghost"
            className="pointer-coarse:h-11"
            disabled={arrangement !== "disc"}
            onClick={() => dispatch({ type: "faceView" })}
          >
            Face view
          </Button>
        </div>
      )}
    </>
  );
}

/** Connect mode's status, shown wherever the map's controls are. */
function ConnectStatus({
  source,
  touch,
  onCancel,
}: {
  source: string;
  touch: boolean;
  onCancel: () => void;
}) {
  return (
    <div className="flex items-center gap-2 rounded-lg border border-signal bg-background/90 py-0.5 pr-0.5 pl-3 backdrop-blur">
      <p role="status" className="text-sm text-signal-text">
        Pick an entity to connect to {source}, or{" "}
        {touch ? "tap Cancel" : "press Esc"}
      </p>
      <Button
        variant="ghost"
        size="sm"
        className="pointer-coarse:h-11"
        onClick={onCancel}
      >
        Cancel
      </Button>
    </div>
  );
}
