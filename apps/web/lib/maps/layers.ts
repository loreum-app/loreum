import type { MapContents, MapLayer, MapView } from "@loreum/types";
import { storedMapChoice } from "./stored-choice";

/*
 * Which of a map's layers a reader sees. The choice is theirs alone: hiding a
 * layer changes nothing for anyone else.
 */

/** Layers the reader turned on or off, by id; others follow shownAtFirst. */
export type LayerChoices = Readonly<Record<string, boolean>>;

const NO_CHOICES: LayerChoices = {};

export function parseLayerChoices(stored: string | null): LayerChoices {
  let parsed: unknown = null;
  try {
    parsed = stored === null ? null : JSON.parse(stored);
  } catch {
    // Unreadable text leaves every layer as its author set it.
  }
  if (typeof parsed !== "object" || parsed === null) return NO_CHOICES;
  return Object.fromEntries(
    Object.entries(parsed).filter(
      (entry): entry is [string, boolean] => typeof entry[1] === "boolean",
    ),
  );
}

export const useLayerChoices = storedMapChoice(
  "loreum.map-layers.",
  parseLayerChoices,
  NO_CHOICES,
);

export function hiddenLayerIds(
  layers: readonly MapLayer[],
  choices: LayerChoices,
): ReadonlySet<string> {
  return new Set(
    layers
      .filter(({ id, shownAtFirst }) => !(choices[id] ?? shownAtFirst))
      .map(({ id }) => id),
  );
}

/** How many pins, routes, and regions are on a layer; null for the base map. */
export function countOnLayer(
  { pins, routes, regions }: Pick<MapContents, "pins" | "routes" | "regions">,
  layerId: string | null,
): number {
  return [...pins, ...routes, ...regions].filter(
    (item) => item.layerId === layerId,
  ).length;
}

/**
 * The map without what is on hidden layers, and without the routes whose
 * ends are hidden with them. `hiddenJourneys` are the events of the journeys
 * left out: the travelers still made them, so the lists of who is where stay
 * right, but the map doesn't draw them.
 */
export function withoutLayers(
  view: MapView,
  hidden: ReadonlySet<string>,
): { view: MapView; hiddenJourneys: ReadonlySet<string> } {
  if (hidden.size === 0) return { view, hiddenJourneys: new Set() };
  const shown = ({ layerId }: { layerId: string | null }) =>
    layerId === null || !hidden.has(layerId);
  const pins = view.pins.filter(shown);
  const hiddenPins = new Set(
    view.pins.filter((pin) => !shown(pin)).map((pin) => pin.entityId),
  );
  const routes = view.routes.filter(
    (route) =>
      shown(route) &&
      !hiddenPins.has(route.fromEntityId) &&
      !hiddenPins.has(route.toEntityId),
  );
  const routesLeftOut = new Set(
    view.routes.filter((route) => !routes.includes(route)),
  );
  return {
    view: { ...view, pins, routes, regions: view.regions.filter(shown) },
    hiddenJourneys: new Set([
      ...[...routesLeftOut].flatMap(({ eventId }) => eventId ?? []),
      ...view.events
        .filter(
          ({ fromLocationId, locationId }) =>
            fromLocationId !== null &&
            (hiddenPins.has(fromLocationId) || hiddenPins.has(locationId)),
        )
        .map(({ id }) => id),
    ]),
  };
}
