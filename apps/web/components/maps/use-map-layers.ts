"use client";

import { useMemo, useState } from "react";
import type { MapRegion, MapView } from "@loreum/types";
import {
  hiddenLayerIds,
  useLayerChoices,
  withoutLayers,
} from "@/lib/maps/layers";

/**
 * The layers a reader has hidden on a map, the map without them, and, for a
 * writer, the layer that new things go on.
 */
export function useMapLayers(view: MapView) {
  const [choices, setChoices] = useLayerChoices(view.map.id);
  const [chosenTarget, setTarget] = useState<string | null>(null);
  const hiddenIds = useMemo(
    () => hiddenLayerIds(view.layers, choices),
    [view.layers, choices],
  );
  const shown = useMemo(
    () => withoutLayers(view, hiddenIds),
    [view, hiddenIds],
  );
  // A deleted layer leaves new things to the base map.
  const target = view.layers.some(({ id }) => id === chosenTarget)
    ? chosenTarget
    : null;
  const show = (layerId: string, visible: boolean) =>
    setChoices({ ...choices, [layerId]: visible });

  return {
    hiddenIds,
    shown,
    show,
    target,
    setTarget,
    /** The target for something being added, which shows a hidden layer. */
    addToTarget: (): string | null => {
      if (target !== null && hiddenIds.has(target)) show(target, true);
      return target;
    },
    showsRegion: ({ layerId }: MapRegion) =>
      layerId === null || !hiddenIds.has(layerId),
  };
}
