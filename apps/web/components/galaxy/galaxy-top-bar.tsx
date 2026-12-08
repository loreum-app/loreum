"use client";

import type { ReactNode } from "react";
import {
  BookOpen,
  Clapperboard,
  PanelLeftOpen,
  PanelRightOpen,
  RotateCcw,
  Search,
} from "lucide-react";
import { Button } from "@loreum/ui/button";
import { ToggleGroup, ToggleGroupItem } from "@loreum/ui/toggle-group";
import type { FocusArrangement } from "@/lib/galaxy/layout";
import type { GalaxyAction, GalaxyPanel } from "@/lib/galaxy/state";

export interface GalaxyTopBarProps {
  focused: boolean;
  arrangement: FocusArrangement;
  legend: boolean;
  /** Collapsed panels, each shown as a button that opens it again. */
  collapsedPanels: GalaxyPanel[];
  /** Opens the entity browser drawer; given only on phones. */
  onBrowse?: () => void;
  /** The page's own actions, shown at the end of the bar. */
  toolbar?: ReactNode;
  dispatch: (action: GalaxyAction) => void;
}

const PANEL_TABS: Record<GalaxyPanel, { label: string; icon: ReactNode }> = {
  browser: { label: "Show entity browser", icon: <PanelLeftOpen /> },
  detail: { label: "Show details", icon: <PanelRightOpen /> },
};

// Touch screens get 44 px targets.
const iconButton = "size-9 pointer-coarse:size-11";

/**
 * The map's controls along the top of the scene. The bar lets pointer events
 * through between its controls so the scene can still be dragged there.
 */
export function GalaxyTopBar({
  focused,
  arrangement,
  legend,
  collapsedPanels,
  onBrowse,
  toolbar,
  dispatch,
}: GalaxyTopBarProps) {
  return (
    <div
      role="toolbar"
      aria-label="Map controls"
      data-galaxy-panel="top"
      className="pointer-events-none absolute inset-x-0 top-0 z-20 flex flex-wrap items-center gap-2 p-2 *:pointer-events-auto"
    >
      {onBrowse && (
        <Button
          variant="outline"
          size="icon"
          className={iconButton}
          aria-label="Browse entities"
          onClick={onBrowse}
        >
          <Search />
        </Button>
      )}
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
        disabled={!focused}
        onClick={() => dispatch({ type: "focus", id: null })}
      >
        <RotateCcw />
      </Button>
      {focused && (
        <div className="flex items-center gap-1 rounded-lg border bg-background/80 p-0.5 backdrop-blur">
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
      <div className="ml-auto flex items-center gap-2">
        {toolbar}
        <Button
          variant="outline"
          size="icon"
          className={iconButton}
          aria-label="Legend"
          aria-pressed={legend}
          onClick={() => dispatch({ type: "toggleLegend" })}
        >
          <BookOpen />
        </Button>
        <Button
          variant="outline"
          size="icon"
          className={iconButton}
          aria-label="Cinema mode"
          onClick={() => dispatch({ type: "toggleCinema" })}
        >
          <Clapperboard />
        </Button>
      </div>
    </div>
  );
}
