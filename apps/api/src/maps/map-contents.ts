import {
  MAP_REGION_COLORS,
  type MapContents,
  type MapLayer,
  type MapPin,
  type MapRegion,
  type MapRoute,
} from "@loreum/types";
import type { Prisma } from "../../generated/prisma/client";
import type { Tx } from "../audit/record-snapshot";
import type { Visibility } from "../world-access/visibility";
import { loadStatusCalendar } from "../entities/entity-statuses";
import {
  regionShapeSelect,
  regionShapeViews,
  shapesShownTo,
  shapesVersion,
} from "./map-region-shapes";
import { storedPoints } from "./map-points";
import { secretRowsWhere } from "../entities/shown-secrets";

/*
 * What is drawn on a map: its layers, pins, routes, and regions, and which of
 * them a reader who isn't an author receives. Every read of a map goes
 * through contentsShownTo and pinsShownTo.
 */

/** A map, as reads that need its world's calendar name it. */
export interface MapKey {
  projectId: string;
  id: string;
}

/** The pins of a map with the other maps that show each pinned place. */
export async function pinsOf(db: Tx, mapId: string): Promise<MapPin[]> {
  const placements = await db.mapPlacement.findMany({
    where: { mapId },
    orderBy: [{ entity: { name: "asc" } }, { entityId: "asc" }],
    select: {
      x: true,
      y: true,
      layerId: true,
      entity: {
        select: {
          id: true,
          name: true,
          slug: true,
          location: { select: { waypoint: true } },
          mapsShowing: {
            where: { id: { not: mapId } },
            orderBy: [{ name: "asc" }, { id: "asc" }],
            select: { slug: true, name: true },
          },
        },
      },
    },
  });
  return placements.map(({ x, y, layerId, entity }) => ({
    entityId: entity.id,
    name: entity.name,
    slug: entity.slug,
    x,
    y,
    waypoint: entity.location?.waypoint ?? false,
    layerId,
    maps: entity.mapsShowing,
  }));
}

/** The routes of a map, by the names of their ends. */
export async function routesOf(db: Tx, mapId: string): Promise<MapRoute[]> {
  const rows = await db.mapRoute.findMany({
    where: { mapId },
    select: {
      id: true,
      fromEntityId: true,
      toEntityId: true,
      name: true,
      waypoints: true,
      eventId: true,
      layerId: true,
      from: { select: { entity: { select: { name: true } } } },
      to: { select: { entity: { select: { name: true } } } },
    },
  });
  return rows
    .sort(
      (a, b) =>
        a.from.entity.name.localeCompare(b.from.entity.name) ||
        a.to.entity.name.localeCompare(b.to.entity.name) ||
        a.id.localeCompare(b.id),
    )
    .map((row) => ({
      id: row.id,
      fromEntityId: row.fromEntityId,
      toEntityId: row.toEntityId,
      name: row.name,
      waypoints: storedPoints(`Map route ${row.id}`, row.waypoints),
      eventId: row.eventId,
      layerId: row.layerId,
    }));
}

/** The layers of a map in the author's order, as authors read them. */
export async function layersOf(
  db: Tx,
  mapId: string,
): Promise<Required<MapLayer>[]> {
  return db.mapLayer.findMany({
    where: { mapId },
    orderBy: [{ sortOrder: "asc" }, { id: "asc" }],
    select: { id: true, name: true, shownAtFirst: true, secret: true },
  });
}

const byName = (
  a: { id: string; name: string },
  b: { id: string; name: string },
) => a.name.localeCompare(b.name) || (a.id < b.id ? -1 : 1);

/** The regions of a map by name, with every shape, as authors read them. */
export async function regionsOf(
  db: Tx,
  { projectId, id: mapId }: MapKey,
): Promise<MapRegion[]> {
  const [calendar, rows] = await Promise.all([
    loadStatusCalendar(db, projectId),
    db.mapRegion.findMany({
      where: { mapId },
      select: {
        id: true,
        name: true,
        color: true,
        layerId: true,
        entity: { select: { id: true, name: true, slug: true, type: true } },
        shapes: { select: regionShapeSelect },
      },
    }),
  ]);
  return rows
    .map((row) => {
      const color = MAP_REGION_COLORS.find((known) => known === row.color);
      if (!color) {
        throw new Error(`Map region ${row.id} has an unknown color`);
      }
      return {
        ...row,
        color,
        // An entity's type is checked when a region is given to it.
        entity: row.entity as MapRegion["entity"],
        shapes: regionShapeViews(row.shapes, calendar),
        shapesVersion: shapesVersion(row.shapes),
      };
    })
    .sort(byName);
}

export async function contentsOf(db: Tx, map: MapKey): Promise<MapContents> {
  const [layers, pins, routes, regions] = await Promise.all([
    layersOf(db, map.id),
    pinsOf(db, map.id),
    routesOf(db, map.id),
    regionsOf(db, map),
  ]);
  return { layers, pins, routes, regions };
}

/**
 * The maps a reader may open: a restricted reader doesn't see the map of a
 * place that is hidden from them. Whatever is drawn on a map is theirs only
 * when the map is.
 */
export function mapsShownTo(reader: Visibility): Prisma.MapWhereInput {
  if (!reader.restricted) return {};
  return {
    OR: [
      { locationId: null },
      // `is` is needed: Prisma matches no map with a place for a bare
      // `location: {}`, the filter of a reader from whom nothing is hidden.
      {
        location: {
          is: {
            ...reader.where.entity(),
            ...secretRowsWhere(reader.shownSecrets),
          },
        },
      },
    ],
  };
}

/** The pins a reader may see, for counts. */
export function pinsShownTo(reader: Visibility): Prisma.MapPlacementWhereInput {
  if (!reader.restricted) return {};
  return {
    entity: reader.where.entity(),
    OR: [{ layerId: null }, { layer: { is: { secret: false } } }],
  };
}

export interface ShownContents extends Omit<MapContents, "layers"> {
  /**
   * The layers a reader gets, given the routes they get. The caller passes
   * the routes because a journey's route is shown only with its journey,
   * which is decided after these contents (see MapViewService.build).
   * Authors get every layer. Anyone else gets a layer only when a pin, one
   * of those routes, or a region they get is on it: the name of a layer
   * whose contents are all hidden could describe them, and one that is
   * empty would give the change away when something hidden was put on it.
   */
  layersHolding(routes: readonly { layerId: string | null }[]): MapLayer[];
  /**
   * Whether the map leaves out a journey between these two places: one of
   * them is pinned on a secret layer, or the journey's own route is on one.
   */
  hidesJourney(event: {
    id: string;
    locationId: string;
    travelledFromId: string;
  }): boolean;
}

/**
 * A map's contents as a reader receives them. Authors get everything. Anyone
 * else gets no secret layer and nothing on one, no pin of a hidden place, no
 * route with an end they don't get, no region of a hidden record, and no
 * shape of a region from an event they don't get or after the cutoff. The
 * names of places and of regions' records are those they go by at the story
 * cutoff.
 */
export function contentsShownTo(
  reader: Visibility,
  stored: MapContents,
): ShownContents {
  if (!reader.restricted) {
    return {
      ...stored,
      layersHolding: () => stored.layers,
      hidesJourney: () => false,
    };
  }
  const asOf = reader.hidden!.asOf;
  const secretLayers = new Set(
    stored.layers.filter((layer) => layer.secret).map((layer) => layer.id),
  );
  const onSecretLayer = (item: { layerId: string | null }) =>
    item.layerId !== null && secretLayers.has(item.layerId);

  const secretPins = new Set(
    stored.pins.filter(onSecretLayer).map((pin) => pin.entityId),
  );
  const secretRoutes = new Set(
    stored.routes.filter(onSecretLayer).map((route) => route.eventId),
  );
  const pins = stored.pins
    .filter((pin) => !onSecretLayer(pin) && !reader.hides(pin.entityId))
    .map((pin) => ({ ...pin, ...asOf.get(pin.entityId) }));
  const pinned = new Set(pins.map((pin) => pin.entityId));

  // Both ends of a route are pins of its map.
  const routes = stored.routes.filter(
    (route) =>
      !onSecretLayer(route) &&
      pinned.has(route.fromEntityId) &&
      pinned.has(route.toEntityId),
  );
  const regions = stored.regions
    .filter(
      (region) => !onSecretLayer(region) && !reader.hides(region.entity?.id),
    )
    // Without shapesVersion, which would show that a hidden shape changed.
    .map(({ id, name, color, layerId, entity, shapes }) => ({
      id,
      name,
      color,
      layerId,
      entity,
      shapes: shapesShownTo(reader, shapes),
    }))
    // One that is on the map only in shapes the reader doesn't get.
    .filter((region) => region.shapes.some((shape) => shape.points.length))
    .map((region) => {
      const known = region.entity && asOf.get(region.entity.id);
      if (!known) return region;
      // The author wrote the region's name, which may hold the record's
      // later one, so the record's name at the cutoff stands in for it.
      return {
        ...region,
        name: known.name,
        entity: { ...region.entity!, ...known },
      };
    })
    .sort(byName);
  const layerOf = (item: { layerId: string | null }) => item.layerId;

  return {
    layersHolding: (shownRoutes) => {
      const holding = new Set(
        [...pins, ...shownRoutes, ...regions].map(layerOf),
      );
      return stored.layers
        .filter((layer) => !secretLayers.has(layer.id) && holding.has(layer.id))
        .map(({ id, name, shownAtFirst }) => ({ id, name, shownAtFirst }));
    },
    pins,
    routes,
    regions,
    hidesJourney: ({ id, locationId, travelledFromId }) =>
      secretPins.has(locationId) ||
      secretPins.has(travelledFromId) ||
      secretRoutes.has(id),
  };
}
