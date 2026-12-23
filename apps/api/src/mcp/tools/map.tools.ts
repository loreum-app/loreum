import { NotFoundException } from "@nestjs/common";
import { z } from "zod";
import {
  countVisits,
  journeyRoutesByEvent,
  lineLength,
  MAX_ROUTE_WAYPOINTS,
  positionsAt,
  routesByEnds,
  travelLeg,
  travelPath,
  type MapLife,
  type MapPointLike,
} from "@loreum/references";
import type { MapView } from "@loreum/types";
import {
  MAX_DISTANCE_UNIT_LENGTH,
  MAX_ROUTE_NAME_LENGTH,
  MapsService,
} from "../../maps/maps.service";
import { MapViewService } from "../../maps/map-view.service";
import { WorldAccessService } from "../../world-access/world-access.service";
import { McpAuthContext } from "../../oauth/oauth.types";
import { auditContextFromMcp } from "../../audit/audit.types";
import { ToolRegistrar, mcpViewer, slugArg, textResult } from "../tool-utils";

const POSITION_NOTE =
  "Positions are timeline positions: calendar years in standard-calendar worlds (2040.5 is the middle of 2040), the world's own values in custom-calendar worlds.";

const coordinate = (axis: "x" | "y") =>
  z
    .number()
    .min(0)
    .max(1)
    .describe(
      axis === "x"
        ? "From the image's left edge (0) to its right edge (1)"
        : "From the image's top edge (0) to its bottom edge (1)",
    );

/** The view's names by id, for positions and paths. */
function placeNames(view: MapView) {
  const pinned = new Set(view.pins.map((pin) => pin.entityId));
  const places = new Map(view.locations.map((place) => [place.id, place]));
  return (locationId: string) => {
    const place = places.get(locationId);
    return {
      location: place?.name ?? null,
      locationSlug: place?.slug ?? null,
      onThisMap: pinned.has(locationId),
    };
  };
}

function sourceNames(view: MapView) {
  const names = new Map<string, string>([
    ...view.events.map((event) => [event.id, event.name] as const),
    ...view.scenes.map((scene) => [scene.id, scene.title] as const),
  ]);
  return (source: { kind: "event" | "scene"; id: string }) => ({
    kind: source.kind,
    id: source.id,
    name: names.get(source.id) ?? null,
  });
}

/**
 * Reads of a map: its pins, where entities are at a time, and where one
 * entity traveled, with the same rule the web app's map uses.
 */
function readMap(
  view: MapView,
  options: { at?: number; within: number; entitySlug?: string },
) {
  const lives = new Map<string, MapLife>(
    view.travelers.map((t) => [t.id, { deaths: t.deaths }]),
  );
  const counted = countVisits(view.visits, lives);
  const place = placeNames(view);
  const source = sourceNames(view);
  const travelers = new Map(view.travelers.map((t) => [t.id, t]));

  const pinsById = new Map(view.pins.map((pin) => [pin.entityId, pin]));
  const routes = routesByEnds(view.routes);
  const journeyRoutes = journeyRoutesByEvent(view.routes);
  const eventNames = new Map(view.events.map((event) => [event.id, event]));
  const { distanceAcross, distanceUnit } = view.map;
  // Lengths only when the map has a scale.
  const length = (points: readonly MapPointLike[] | null) =>
    points && distanceAcross !== null
      ? {
          length: Number(
            lineLength(points, view.map, distanceAcross).toFixed(2),
          ),
          unit: distanceUnit,
        }
      : {};
  const journeys = view.events.filter((event) => event.fromLocationId);
  const result: Record<string, unknown> = {
    map: view.map,
    pins: view.pins,
    routes: view.routes.map((route) => {
      const from = pinsById.get(route.fromEntityId);
      const to = pinsById.get(route.toEntityId);
      return {
        id: route.id,
        name: route.name,
        from: from?.name ?? null,
        fromSlug: from?.slug ?? null,
        to: to?.name ?? null,
        toSlug: to?.slug ?? null,
        journey: route.eventId
          ? {
              eventId: route.eventId,
              name: eventNames.get(route.eventId)?.name ?? null,
            }
          : null,
        waypoints: route.waypoints,
        ...length(from && to ? [from, ...route.waypoints, to] : null),
      };
    }),
    journeys: journeys.map((event) => {
      const from = pinsById.get(event.fromLocationId!);
      const to = pinsById.get(event.locationId);
      const leg =
        from && to
          ? travelLeg(from, to, routes, journeyRoutes.get(event.id) ?? null)
          : null;
      return {
        eventId: event.id,
        name: event.name,
        leaves: event.start,
        arrives: event.end,
        from: place(event.fromLocationId!),
        to: place(event.locationId),
        travelers: event.entityIds.map((id) => travelers.get(id)?.slug ?? id),
        routeId: leg?.route?.id ?? null,
        ...length(leg?.points ?? null),
      };
    }),
    eventCount: view.events.length,
    sceneCount: view.scenes.length,
  };

  if (options.at !== undefined) {
    const at = options.at;
    const from = at - options.within;
    const to = at + options.within;
    result.at = {
      position: at,
      positions: positionsAt(counted, lives, at).map((position) => ({
        entity: travelers.get(position.entityId)?.name ?? null,
        entitySlug: travelers.get(position.entityId)?.slug ?? null,
        ...place(position.locationId),
        since: position.since,
        because: source(position.source),
        dead: position.dead,
        // On the way from location on a journey: how far along, by time.
        ...(position.journey
          ? {
              onTheWay: {
                to: place(position.journey.toLocationId),
                progress: Number(position.journey.progress.toFixed(3)),
              },
            }
          : {}),
      })),
      events: view.events
        .filter((event) => event.start <= to && event.end >= from)
        .map((event) => ({
          id: event.id,
          name: event.name,
          start: event.start,
          end: event.end,
          ...place(event.locationId),
        })),
      scenes: view.scenes
        .filter((scene) => scene.at >= from && scene.at <= to)
        .map((scene) => ({
          id: scene.id,
          title: scene.title,
          at: scene.at,
          work: scene.work.title,
          ...place(scene.locationId),
        })),
    };
  }

  if (options.entitySlug !== undefined) {
    const traveler = view.travelers.find((t) => t.slug === options.entitySlug);
    if (!traveler) {
      throw new NotFoundException(
        `"${options.entitySlug}" takes part in no event or scene that has a location.`,
      );
    }
    const path = travelPath(
      counted.get(traveler.id) ?? [],
      Number.POSITIVE_INFINITY,
    );
    result.travel = {
      entity: traveler.name,
      path: path.map((visit, index) => {
        // The route the map draws from the previous stop, when both stops
        // are pinned here and the author drew one between them.
        const from = pinsById.get(path[index - 1]?.locationId ?? "");
        const to = pinsById.get(visit.locationId);
        const journeyRoute =
          visit.source.kind === "event"
            ? (journeyRoutes.get(visit.source.id) ?? null)
            : null;
        const leg =
          from && to ? travelLeg(from, to, routes, journeyRoute) : null;
        return {
          at: visit.at,
          ...place(visit.locationId),
          because: source(visit.source),
          ...(leg?.route
            ? { byRoute: { id: leg.route.id, name: leg.route.name } }
            : {}),
        };
      }),
    };
  }
  return result;
}

export function registerMapTools(
  reg: ToolRegistrar,
  ctx: McpAuthContext,
  deps: {
    maps: MapsService;
    mapViews: MapViewService;
    worldAccess: WorldAccessService;
  },
) {
  reg.tool(
    "list_maps",
    {
      title: "List maps",
      description:
        "The world's maps: each map's slug, name, image (imageId, width and height in pixels), the location it shows (a city map shows its city; that location's pins on other maps open it), and how many locations are pinned on it.",
      access: "read",
      input: z.object({}),
    },
    async () => deps.maps.list(ctx.projectId, await reg.visibility()),
  );

  reg.tool(
    "get_map",
    {
      title: "Get map",
      description: `One map with its pins (locations placed on the image; x and y are fractions of the image from its top-left corner, maps lists other maps that show the pinned place, and waypoint marks a minor place), routes (lines drawn between two pins, through waypoints listed from the from pin: a road, followed by travel between those places, or a journey's own route), and journeys (events with a travelled-from place: travelers leave from at leaves and arrive at to at arrives). With a scale (map.distanceAcross, the distance across the image's width in map.distanceUnit), routes and journeys have a length. Pass at for where entities are at that point in the story and the events and scenes then: an entity is at the location of the latest event it took part in, or scene it appeared in, that has a location and starts at or before at; events and scenes after its death don't move it (dead: true); between a journey's leaving and arriving it is onTheWay from its location, with progress the share of the journey's time passed. Pass entitySlug for the places that entity went, in order, with byRoute on a stop reached along a route. ${POSITION_NOTE}`,
      access: "read",
      input: z.object({
        mapSlug: slugArg("map"),
        at: z
          .number()
          .optional()
          .describe("A timeline position to read positions and events at"),
        within: z
          .number()
          .min(0)
          .optional()
          .describe(
            "With at: also list events and scenes this far before or after it. Defaults to 0, those at at itself.",
          ),
        entitySlug: slugArg("entity")
          .optional()
          .describe("An entity whose travels to list"),
      }),
    },
    async ({ mapSlug, at, within, entitySlug }) => {
      const { project } = await mcpViewer(deps.worldAccess, ctx, "read");
      const view = await deps.mapViews.build(
        project,
        mapSlug,
        await reg.visibility(),
      );
      return readMap(view, { at, within: within ?? 0, entitySlug });
    },
  );

  reg.operation(
    "create_map",
    {
      description:
        "Create a map from an image uploaded to this world (imageId from upload_image). locationSlug names the place the map shows, such as a city for a city map.",
      input: z.object({
        name: z.string().min(1).max(100),
        imageId: z.string().min(1).max(64).describe("Id from upload_image"),
        locationSlug: slugArg("location").optional(),
      }),
    },
    async (input) => {
      const { map } = await deps.maps.create(
        ctx.projectId,
        input,
        auditContextFromMcp(ctx),
      );
      return map;
    },
  );

  reg.operation(
    "update_map",
    {
      description:
        "Rename a map (its slug changes; the response has the new one), replace its image (pins keep their place on the image), set the place it shows (null clears it), or set its scale: distanceAcross, the distance across the image's full width, in distanceUnit (send both; both null clear the scale). With a scale, get_map gives routes and journeys a length.",
      input: z.object({
        mapSlug: slugArg("map"),
        name: z.string().min(1).max(100).optional(),
        imageId: z.string().min(1).max(64).optional(),
        locationSlug: slugArg("location").nullable().optional(),
        distanceAcross: z
          .number()
          .positive()
          .nullable()
          .optional()
          .describe("The distance across the image's full width"),
        distanceUnit: z
          .string()
          .min(1)
          .max(MAX_DISTANCE_UNIT_LENGTH)
          .nullable()
          .optional()
          .describe("Such as miles, km, or leagues"),
      }),
    },
    async ({ mapSlug, ...updates }) => {
      const { map } = await deps.maps.update(
        ctx.projectId,
        mapSlug,
        updates,
        auditContextFromMcp(ctx),
      );
      return map;
    },
  );

  reg.operation(
    "place_map_pins",
    {
      description:
        "Pin locations on a map, or move pins they already have. A location has at most one pin per map and can be pinned on several maps. Returns the map's pins.",
      input: z.object({
        mapSlug: slugArg("map"),
        pins: z
          .array(
            z.object({
              locationSlug: slugArg("location"),
              x: coordinate("x"),
              y: coordinate("y"),
            }),
          )
          .min(1)
          .max(100),
      }),
    },
    async ({ mapSlug, pins }) => {
      const result = await deps.maps.placePins(
        ctx.projectId,
        mapSlug,
        pins,
        auditContextFromMcp(ctx),
      );
      return result.pins;
    },
  );

  reg.operation(
    "set_map_routes",
    {
      description: `Draw routes on a map between two pinned locations. A road, such as a sea lane, has no eventId: travel paths between those places follow it either way, and a pair of places has at most one road per map, so drawing one for a pair that has a road replaces its waypoints and name. A journey's route has eventId, the id of a timeline event with a travelled-from place, and joins that place and the event's location; only that journey follows it, and drawing it again replaces it. Returns the map's routes.`,
      input: z.object({
        mapSlug: slugArg("map"),
        routes: z
          .array(
            z.object({
              fromSlug: slugArg("location").describe(
                "The location pinned at the route's start",
              ),
              toSlug: slugArg("location").describe(
                "The location pinned at the route's end",
              ),
              waypoints: z
                .array(z.object({ x: coordinate("x"), y: coordinate("y") }))
                .max(MAX_ROUTE_WAYPOINTS)
                .describe(
                  "The points the route passes through between the two pins, in order from fromSlug; empty for a straight line",
                ),
              name: z
                .string()
                .max(MAX_ROUTE_NAME_LENGTH)
                .nullable()
                .optional()
                .describe("A name such as The Ember Road"),
              eventId: z
                .string()
                .min(1)
                .max(64)
                .optional()
                .describe(
                  "The journey this route belongs to: a timeline event id; leave out for a road",
                ),
            }),
          )
          .min(1)
          .max(100),
      }),
    },
    async ({ mapSlug, routes }) => {
      const result = await deps.maps.setRoutes(
        ctx.projectId,
        mapSlug,
        routes,
        auditContextFromMcp(ctx),
      );
      return result.routes;
    },
  );

  reg.operation(
    "remove_map_route",
    {
      description:
        "Take a route off a map; its pins stay. routeId comes from get_map.",
      input: z.object({
        mapSlug: slugArg("map"),
        routeId: z.string().min(1).max(64),
      }),
    },
    async ({ mapSlug, routeId }) => {
      await deps.maps.deleteRoutes(
        ctx.projectId,
        mapSlug,
        [routeId],
        auditContextFromMcp(ctx),
      );
      return textResult(`Removed route "${routeId}" from map "${mapSlug}".`);
    },
  );

  reg.operation(
    "delete_map",
    {
      description:
        "Delete a map with its pins and routes; the locations stay. undo_change restores the map with its pins and routes.",
      input: z.object({ mapSlug: slugArg("map") }),
    },
    async ({ mapSlug }) => {
      await deps.maps.delete(ctx.projectId, mapSlug, auditContextFromMcp(ctx));
      return textResult(`Deleted map "${mapSlug}".`);
    },
  );

  reg.operation(
    "remove_map_pin",
    {
      description:
        "Take a location's pin off a map, with the routes that end there; the location stays.",
      input: z.object({
        mapSlug: slugArg("map"),
        locationSlug: slugArg("location"),
      }),
    },
    async ({ mapSlug, locationSlug }) => {
      await deps.maps.removePins(
        ctx.projectId,
        mapSlug,
        [locationSlug],
        auditContextFromMcp(ctx),
      );
      return textResult(`Removed "${locationSlug}" from map "${mapSlug}".`);
    },
  );
}
