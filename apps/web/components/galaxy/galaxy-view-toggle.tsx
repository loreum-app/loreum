"use client";

import { List, Map as MapIcon } from "lucide-react";
import { ToggleGroup, ToggleGroupItem } from "@loreum/ui/toggle-group";
import type { GalaxyView as GalaxyViewName } from "@/lib/galaxy/url-state";

/**
 * The view the address asks for: `?view=list` opens the list, and the map is
 * the default. Call it only in the browser.
 */
export function readAddressView(): GalaxyViewName {
  return new URLSearchParams(window.location.search).get("view") === "list"
    ? "list"
    : "map";
}

const viewListeners = new Set<() => void>();

/**
 * Calls back when the address's view may have changed: the reader went Back
 * or Forward, or writeAddressView changed it. For useSyncExternalStore with
 * readAddressView.
 */
export function subscribeToAddressView(onChange: () => void): () => void {
  viewListeners.add(onChange);
  window.addEventListener("popstate", onChange);
  return () => {
    viewListeners.delete(onChange);
    window.removeEventListener("popstate", onChange);
  };
}

/** Keeps the view in the address without a navigation; the map isn't written. */
export function writeAddressView(view: GalaxyViewName) {
  const params = new URLSearchParams(window.location.search);
  if (view === "list") params.set("view", "list");
  else params.delete("view");
  const query = params.toString();
  const { pathname, hash } = window.location;
  window.history.replaceState(
    null,
    "",
    `${pathname}${query ? `?${query}` : ""}${hash}`,
  );
  for (const listener of viewListeners) listener();
}

/** The Map and List switch for a relationships page. */
export function GalaxyViewToggle({
  view,
  onChange,
}: {
  view: GalaxyViewName;
  onChange: (view: GalaxyViewName) => void;
}) {
  return (
    <ToggleGroup
      aria-label="View"
      variant="outline"
      spacing={0}
      className="bg-background"
      value={[view]}
      onValueChange={(value: string[]) => {
        const next = value[0];
        // A pressed item stays pressed; the group never empties.
        if (next === "map" || next === "list") onChange(next);
      }}
    >
      <ToggleGroupItem value="map" className="pointer-coarse:h-11">
        <MapIcon />
        <span className="max-sm:sr-only @max-[40rem]:sr-only">Map</span>
      </ToggleGroupItem>
      <ToggleGroupItem value="list" className="pointer-coarse:h-11">
        <List />
        <span className="max-sm:sr-only @max-[40rem]:sr-only">List</span>
      </ToggleGroupItem>
    </ToggleGroup>
  );
}
