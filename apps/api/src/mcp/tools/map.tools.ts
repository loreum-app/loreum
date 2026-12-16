import { NotFoundException } from "@nestjs/common";
import { z } from "zod";
import {
  countVisits,
  MAX_ROUTE_WAYPOINTS,
  positionsAt,
  routesByEnds,
  travelLeg,
  travelPath,
  type MapLife,
} from "@loreum/references";
import type { MapView } from "@loreum/types";
import { MAX_ROUTE_NAME_LENGTH, MapsService } from "../../maps/maps.service";
import { MapViewService } from "../../maps/map-view.service";
import { ProjectsService } from "../../projects/projects.service";
import { McpAuthContext } from "../../oauth/oauth.types";
import { auditContextFromMcp } from "../../audit/audit.types";
import { ToolRegistrar, slugArg, textResult } from "../tool-utils";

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
  const result: Record<string, unknown> = {
    map: view.map,
    pins: view.pins,
    routes: view.routes.map((route) => ({
      id: route.id,
      name: route.name,
      from: pinsById.get(route.fromEntityId)?.name ?? null,
      fromSlug: pinsById.get(route.fromEntityId)?.slug ?? null,
      to: pinsById.get(route.toEntityId)?.name ?? null,
      toSlug: pinsById.get(route.toEntityId)?.slug ?? null,
      waypoints: route.waypoints,
    })),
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
        const leg = from && to ? travelLeg(from, to, routes) : null;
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
    projects: ProjectsService;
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
    async () => deps.maps.list(ctx.projectId),
  );

  reg.tool(
    "get_map",
    {
      title: "Get map",
      description: `One map with its pins (locations placed on the image; x and y are fractions of the image from its top-left corner, and maps lists other maps that show the pinned place) and routes (lines drawn between two pins, through waypoints listed from the from pin; travel between those places follows them). Pass at for where entities are at that point in the story and the events and scenes then: an entity is at the location of the latest event it took part in, or scene it appeared in, that has a location and starts at or before at; events and scenes after its death don't move it (dead: true). Pass entitySlug for the places that entity went, in order, with byRoute on a stop reached along a route. ${POSITION_NOTE}`,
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
      const project = await deps.projects.findBySlug(
        await deps.projects.currentSlug(ctx.projectId),
        ctx.ownerId,
      );
      const view = await deps.mapViews.build(project, mapSlug, "workspace");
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
        "Rename a map (its slug changes; the response has the new one), replace its image (pins keep their place on the image), or set the place it shows (null clears it).",
      input: z.object({
        mapSlug: slugArg("map"),
        name: z.string().min(1).max(100).optional(),
        imageId: z.string().min(1).max(64).optional(),
        locationSlug: slugArg("location").nullable().optional(),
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
      description: `Draw routes on a map between two pinned locations, such as a road or a sea lane; travel paths between those places follow the route either way. A pair of places has at most one route per map, so drawing one for a pair that has a route replaces its waypoints and name. Returns the map's routes.`,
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
