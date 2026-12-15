import {
  countVisits,
  positionsAt,
  travelPath,
  type CountedVisits,
  type MapLife,
} from "@loreum/references";
import type {
  MapEvent,
  MapPin,
  MapPlace,
  MapScene,
  MapTraveler,
  MapView,
} from "@loreum/types";
import { sliderSteps } from "@/lib/galaxy/time";
import { withinTimeline } from "@/lib/galaxy/view-range";

/*
 * What a map shows at a point in the story, computed in the browser from the
 * map view so moving the time slider makes no requests. Where an entity is
 * follows the shared rule in @loreum/references (map-positions).
 */

export interface MapModel {
  view: MapView;
  /** The span the slider covers; null when nothing has a timeline position. */
  range: { start: number; end: number } | null;
  steps: { small: number; large: number };
  /** Where the slider opens. */
  openingAt: number;
  pinsById: ReadonlyMap<string, MapPin>;
  placesById: ReadonlyMap<string, MapPlace>;
  travelersById: ReadonlyMap<string, MapTraveler>;
  lives: ReadonlyMap<string, MapLife>;
  counted: CountedVisits;
}

export function buildMapModel(view: MapView): MapModel {
  const lives = new Map<string, MapLife>(
    view.travelers.map((traveler) => [
      traveler.id,
      { deaths: traveler.deaths },
    ]),
  );
  // The owner's opening range, as the relationship map uses it, when it
  // overlaps the timeline; otherwise all of it.
  const range =
    withinTimeline(view.calendar.mapRange, view.range) ?? view.range;
  return {
    view,
    range,
    steps: range ? sliderSteps(range) : { small: 1, large: 5 },
    openingAt: range?.start ?? 0,
    pinsById: new Map(view.pins.map((pin) => [pin.entityId, pin])),
    placesById: new Map(view.locations.map((place) => [place.id, place])),
    travelersById: new Map(view.travelers.map((t) => [t.id, t])),
    lives,
    counted: countVisits(view.visits, lives),
  };
}

/** The travelers at one pinned place, by name. */
export interface PlaceGroup {
  pin: MapPin;
  travelers: { traveler: MapTraveler; dead: boolean }[];
}

/**
 * Who is at each pinned place at `at`, by place name. Travelers at places
 * not pinned on this map are left out, and so are the dead unless
 * `includeDead` is set.
 */
export function groupsAt(
  model: MapModel,
  at: number,
  includeDead: boolean,
): PlaceGroup[] {
  const byPlace = new Map<string, PlaceGroup>();
  for (const position of positionsAt(model.counted, model.lives, at)) {
    if (position.dead && !includeDead) continue;
    const pin = model.pinsById.get(position.locationId);
    const traveler = model.travelersById.get(position.entityId);
    if (!pin || !traveler) continue;
    const group = byPlace.get(pin.entityId) ?? { pin, travelers: [] };
    group.travelers.push({ traveler, dead: position.dead });
    byPlace.set(pin.entityId, group);
  }
  return [...byPlace.values()]
    .map((group) => ({
      ...group,
      travelers: group.travelers.sort((a, b) =>
        a.traveler.name.localeCompare(b.traveler.name),
      ),
    }))
    .sort((a, b) => a.pin.name.localeCompare(b.pin.name));
}

/** Where a traveler is at `at`, pinned on this map or not; null before any visit. */
export function placeOf(
  model: MapModel,
  travelerId: string,
  at: number,
): { place: MapPlace | null; onMap: boolean; dead: boolean } | null {
  const visits = model.counted.get(travelerId);
  if (!visits) return null;
  const [position] = positionsAt(
    new Map([[travelerId, visits]]),
    model.lives,
    at,
  );
  if (!position) return null;
  return {
    place: model.placesById.get(position.locationId) ?? null,
    onMap: model.pinsById.has(position.locationId),
    dead: position.dead,
  };
}

/**
 * The legs of a traveler's path up to `at` that this map can draw: each
 * from one pinned place to the next. A stop at a place off the map breaks
 * the path there.
 */
export function pathLegs(
  model: MapModel,
  travelerId: string,
  at: number,
): { from: MapPin; to: MapPin }[] {
  const path = travelPath(model.counted.get(travelerId) ?? [], at);
  const legs: { from: MapPin; to: MapPin }[] = [];
  for (let index = 1; index < path.length; index++) {
    const from = model.pinsById.get(path[index - 1]!.locationId);
    const to = model.pinsById.get(path[index]!.locationId);
    if (from && to) legs.push({ from, to });
  }
  return legs;
}

/** Events at pinned places whose span comes within `tolerance` of `at`. */
export function eventsNear(
  model: MapModel,
  at: number,
  tolerance: number,
): MapEvent[] {
  return model.view.events.filter(
    (event) =>
      model.pinsById.has(event.locationId) &&
      event.start - tolerance <= at &&
      at <= event.end + tolerance,
  );
}

/** Scenes at pinned places within `tolerance` of `at`. */
export function scenesNear(
  model: MapModel,
  at: number,
  tolerance: number,
): MapScene[] {
  return model.view.scenes.filter(
    (scene) =>
      model.pinsById.has(scene.locationId) &&
      Math.abs(scene.at - at) <= tolerance,
  );
}

/** Every event and scene set at one place, in timeline order. */
export function storyAt(
  model: MapModel,
  locationId: string,
): (
  | { kind: "event"; at: number; event: MapEvent }
  | { kind: "scene"; at: number; scene: MapScene }
)[] {
  return [
    ...model.view.events
      .filter((event) => event.locationId === locationId)
      .map((event) => ({ kind: "event" as const, at: event.start, event })),
    ...model.view.scenes
      .filter((scene) => scene.locationId === locationId)
      .map((scene) => ({ kind: "scene" as const, at: scene.at, scene })),
  ].sort((a, b) => a.at - b.at);
}
