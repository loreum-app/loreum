import { INestApplication } from "@nestjs/common";
import { TestingModule } from "@nestjs/testing";
import { describe, it, expect, beforeAll, beforeEach, afterAll } from "vitest";
import {
  createTestApp,
  createAuthenticatedUser,
  cleanDatabase,
} from "../test/helpers";
import { TestMcpClient } from "../test/mcp-client";
import { PrismaService } from "../prisma/prisma.service";
import { ProjectsService } from "../projects/projects.service";
import { ApiKeysService } from "../api-keys/api-keys.service";
import { WorldAccessService } from "../world-access/world-access.service";

// A 3 x 2 pixel PNG.
const PNG = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAMAAAACCAIAAAASFvFNAAAAFElEQVR4nGM8ISfHAAZMEIqBgQEAEy4BCM4gtFgAAAAASUVORK5CYII=",
  "base64",
);

/**
 * The maps tools: creating maps and pinning locations through the maps write
 * tool, removing them through delete, and reading where characters are at a
 * time with get_map, in a custom-calendar world.
 */
describe("MCP maps tools (integration)", () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let module: TestingModule;
  let rw: TestMcpClient;
  let imageId: string;

  beforeAll(async () => {
    ({ app, prisma, module } = await createTestApp());
  });

  beforeEach(async () => {
    await cleanDatabase(prisma);
    const { user } = await createAuthenticatedUser(prisma, module, {
      email: "mcp-maps@example.com",
    });
    const projects = module.get(ProjectsService);
    const project = await projects.create(user.id, { name: "Mapped World" });
    const viewer = await module
      .get(WorldAccessService)
      .resolve(project.slug, { userId: user.id }, "author");
    await projects.saveTimelineConfig(viewer, {
      timelineMode: "custom",
    });
    const key = await module.get(ApiKeysService).create(project.id, user.id, {
      name: "rw",
      permissions: "READ_WRITE",
    });
    rw = new TestMcpClient(app, `/v1/mcp/${project.slug}`, key.key);
    imageId = (
      await call<{ id: string }>("upload_image", {
        data: PNG.toString("base64"),
      })
    ).id;
    await call("entities", {
      create: [
        { type: "LOCATION", name: "Tatooine" },
        { type: "LOCATION", name: "Death Star" },
        { type: "LOCATION", name: "Dagobah" },
        { type: "CHARACTER", name: "Obi-Wan" },
      ],
    });
  });

  afterAll(async () => {
    await cleanDatabase(prisma);
    await app.close();
  });

  async function call<T>(name: string, args: object): Promise<T> {
    const res = await rw.call<T>(name, args);
    expect(res.ok, res.text).toBe(true);
    return res.data;
  }

  async function createGalaxyMap() {
    await call("maps", {
      create: [{ name: "The Galaxy", imageId }],
      place_pins: [
        {
          mapSlug: "the-galaxy",
          pins: [
            { locationSlug: "tatooine", x: 0.2, y: 0.8 },
            { locationSlug: "death-star", x: 0.5, y: 0.5 },
          ],
        },
      ],
    });
  }

  it("creates a map and pins locations in one history entry", async () => {
    const result = await call<{
      historyEntryId: string;
      results: { create: { slug: string }[]; place_pins: unknown[][] };
    }>("maps", {
      create: [{ name: "The Galaxy", imageId }],
      place_pins: [
        {
          mapSlug: "the-galaxy",
          pins: [{ locationSlug: "tatooine", x: 0.2, y: 0.8 }],
        },
      ],
    });

    expect(result.results.create[0]!.slug).toBe("the-galaxy");
    expect(result.results.place_pins[0]).toEqual([
      {
        entityId: expect.any(String),
        name: "Tatooine",
        slug: "tatooine",
        x: 0.2,
        y: 0.8,
        waypoint: false,
        maps: [],
      },
    ]);

    await call("undo_change", { entryId: result.historyEntryId });

    expect(await prisma.map.count()).toBe(0);
  });

  it("reads where a character is at a time, and keeps them where they died", async () => {
    await createGalaxyMap();
    const events = await call<{
      results: { create_events: { id: string }[] };
    }>("timeline", {
      create_events: [
        {
          name: "Exile",
          date: "19 BBY",
          dateValue: -19,
          locationSlug: "tatooine",
          entitySlugs: ["obi-wan"],
        },
        {
          name: "Duel on the Death Star",
          date: "0",
          dateValue: 0,
          locationSlug: "death-star",
          entitySlugs: ["obi-wan"],
        },
        {
          name: "Vision on Dagobah",
          date: "3",
          dateValue: 3,
          locationSlug: "dagobah",
          entitySlugs: ["obi-wan"],
        },
      ],
    });
    const [, duel] = events.results.create_events;
    await call("entities", {
      update: [
        {
          entitySlug: "obi-wan",
          statuses: [{ status: "Deceased", eventId: duel!.id }],
        },
      ],
    });

    const read = await call<Record<string, unknown>>("get_map", {
      mapSlug: "the-galaxy",
      at: 5,
      within: 2,
      entitySlug: "obi-wan",
    });

    expect(read.at).toEqual({
      position: 5,
      positions: [
        {
          entity: "Obi-Wan",
          entitySlug: "obi-wan",
          location: "Death Star",
          locationSlug: "death-star",
          onThisMap: true,
          since: 0,
          because: {
            kind: "event",
            id: duel!.id,
            name: "Duel on the Death Star",
          },
          dead: true,
        },
      ],
      events: [
        {
          id: events.results.create_events[2]!.id,
          name: "Vision on Dagobah",
          start: 3,
          end: 3,
          location: "Dagobah",
          locationSlug: "dagobah",
          onThisMap: false,
        },
      ],
      scenes: [],
    });
    expect(read.travel).toEqual({
      entity: "Obi-Wan",
      path: [
        {
          at: -19,
          location: "Tatooine",
          locationSlug: "tatooine",
          onThisMap: true,
          because: {
            kind: "event",
            id: events.results.create_events[0]!.id,
            name: "Exile",
          },
        },
        {
          at: 0,
          location: "Death Star",
          locationSlug: "death-star",
          onThisMap: true,
          because: {
            kind: "event",
            id: duel!.id,
            name: "Duel on the Death Star",
          },
        },
      ],
    });
  });

  it("removes a pin and a map with the delete tool", async () => {
    await createGalaxyMap();

    await call("delete", {
      items: [
        { kind: "map_pin", slug: "the-galaxy", locationSlug: "tatooine" },
      ],
    });
    expect(
      (
        await prisma.mapPlacement.findMany({
          select: { entity: { select: { slug: true } } },
        })
      ).map((p) => p.entity.slug),
    ).toEqual(["death-star"]);

    const deleted = await call<{ historyEntryId: string }>("delete", {
      items: [{ kind: "map", slug: "the-galaxy" }],
    });
    expect(await prisma.map.count()).toBe(0);

    await call("undo_change", { entryId: deleted.historyEntryId });
    expect(await prisma.mapPlacement.count()).toBe(1);
  });

  it("lists maps with the place each shows and its pin count", async () => {
    await createGalaxyMap();
    await call("maps", {
      create: [{ name: "Mos Eisley", imageId, locationSlug: "tatooine" }],
    });

    expect(await call("list_maps", {})).toEqual([
      {
        id: expect.any(String),
        slug: "mos-eisley",
        name: "Mos Eisley",
        imageId,
        width: 3,
        height: 2,
        location: {
          id: expect.any(String),
          name: "Tatooine",
          slug: "tatooine",
        },
        pinCount: 0,
      },
      {
        id: expect.any(String),
        slug: "the-galaxy",
        name: "The Galaxy",
        imageId,
        width: 3,
        height: 2,
        // MCP results leave out empty fields.
        pinCount: 2,
      },
    ]);
  });

  it("draws a route that travel paths follow, and reads it back", async () => {
    await createGalaxyMap();
    const [exile, duel] = (
      await call<{ results: { create_events: { id: string }[] } }>("timeline", {
        create_events: [
          {
            name: "Exile",
            date: "19 BBY",
            dateValue: -19,
            locationSlug: "tatooine",
            entitySlugs: ["obi-wan"],
          },
          {
            name: "Duel on the Death Star",
            date: "0",
            dateValue: 0,
            locationSlug: "death-star",
            entitySlugs: ["obi-wan"],
          },
        ],
      })
    ).results.create_events;

    const drawn = await call<{ results: { set_routes: unknown[][] } }>("maps", {
      set_routes: [
        {
          mapSlug: "the-galaxy",
          routes: [
            {
              fromSlug: "tatooine",
              toSlug: "death-star",
              waypoints: [
                { x: 0.3, y: 0.7 },
                { x: 0.4, y: 0.6 },
              ],
              name: "Hyperspace lane",
            },
          ],
        },
      ],
    });
    const [route] = drawn.results.set_routes[0] as { id: string }[];

    const read = await call<Record<string, unknown>>("get_map", {
      mapSlug: "the-galaxy",
      entitySlug: "obi-wan",
    });

    // Waypoints are listed from the from end, which may be either place.
    const fromTatooine = [
      { x: 0.3, y: 0.7 },
      { x: 0.4, y: 0.6 },
    ];
    const routes = read.routes as {
      fromSlug: string;
      waypoints: unknown[];
    }[];
    expect(routes).toEqual([
      expect.objectContaining({ id: route!.id, name: "Hyperspace lane" }),
    ]);
    expect(routes[0]!.waypoints).toEqual(
      routes[0]!.fromSlug === "tatooine"
        ? fromTatooine
        : [...fromTatooine].reverse(),
    );
    expect(read.travel).toEqual({
      entity: "Obi-Wan",
      path: [
        {
          at: -19,
          location: "Tatooine",
          locationSlug: "tatooine",
          onThisMap: true,
          because: { kind: "event", id: exile!.id, name: "Exile" },
        },
        {
          at: 0,
          location: "Death Star",
          locationSlug: "death-star",
          onThisMap: true,
          because: {
            kind: "event",
            id: duel!.id,
            name: "Duel on the Death Star",
          },
          byRoute: { id: route!.id, name: "Hyperspace lane" },
        },
      ],
    });
  });

  it("records a journey with its own route and reads travelers on the way", async () => {
    await createGalaxyMap();
    await call("entities", {
      update: [{ entitySlug: "dagobah", location: { waypoint: true } }],
    });
    // 10 per pixel: the image is 3 pixels wide.
    await call("maps", {
      update: [
        { mapSlug: "the-galaxy", distanceAcross: 30, distanceUnit: "parsecs" },
      ],
    });
    const [journey] = (
      await call<{ results: { create_events: { id: string }[] } }>("timeline", {
        create_events: [
          {
            name: "To the Death Star",
            date: "0",
            dateValue: 0,
            endDateValue: 4,
            travelledFromSlug: "tatooine",
            locationSlug: "death-star",
            entitySlugs: ["obi-wan"],
          },
        ],
      })
    ).results.create_events;
    await call("maps", {
      set_routes: [
        {
          mapSlug: "the-galaxy",
          routes: [
            {
              fromSlug: "tatooine",
              toSlug: "death-star",
              // 0.9 pixels across, then 0.6 pixels up: 15 parsecs.
              waypoints: [{ x: 0.5, y: 0.8 }],
              eventId: journey!.id,
            },
          ],
        },
      ],
    });

    const read = await call<{
      routes: unknown[];
      journeys: unknown[];
      at: { positions: unknown[] };
    }>("get_map", { mapSlug: "the-galaxy", at: 1 });

    expect(read.journeys).toEqual([
      {
        eventId: journey!.id,
        name: "To the Death Star",
        leaves: 0,
        arrives: 4,
        from: {
          location: "Tatooine",
          locationSlug: "tatooine",
          onThisMap: true,
        },
        to: {
          location: "Death Star",
          locationSlug: "death-star",
          onThisMap: true,
        },
        travelers: ["obi-wan"],
        routeId: expect.any(String),
        length: 15,
        unit: "parsecs",
      },
    ]);
    expect(read.routes).toEqual([
      expect.objectContaining({
        journey: { eventId: journey!.id, name: "To the Death Star" },
        length: 15,
        unit: "parsecs",
      }),
    ]);
    expect(read.at.positions).toEqual([
      expect.objectContaining({
        entitySlug: "obi-wan",
        locationSlug: "tatooine",
        onTheWay: {
          to: {
            location: "Death Star",
            locationSlug: "death-star",
            onThisMap: true,
          },
          progress: 0.25,
        },
      }),
    ]);
    const dagobah = await prisma.location.findFirstOrThrow({
      where: { entity: { slug: "dagobah" } },
    });
    expect(dagobah.waypoint).toBe(true);
  });

  it("refuses adding a traveler who is at another place when the journey leaves", async () => {
    await call("entities", { create: [{ type: "CHARACTER", name: "Yoda" }] });
    const [, journey] = (
      await call<{ results: { create_events: { id: string }[] } }>("timeline", {
        create_events: [
          {
            name: "Exile on Dagobah",
            date: "19 BBY",
            dateValue: -19,
            locationSlug: "dagobah",
            entitySlugs: ["yoda"],
          },
          {
            name: "To the Death Star",
            date: "0",
            dateValue: 0,
            endDateValue: 4,
            travelledFromSlug: "tatooine",
            locationSlug: "death-star",
            entitySlugs: ["obi-wan"],
          },
        ],
      })
    ).results.create_events;

    const res = await rw.call("timeline", {
      update_events: [
        { eventId: journey!.id, entitySlugs: ["obi-wan", "yoda"] },
      ],
    });

    expect(res.ok).toBe(false);
    expect(res.text).toContain(
      "Everyone on a journey leaves from Tatooine. Yoda is at Dagobah.",
    );
    const stored = await prisma.timelineEventEntity.findMany({
      where: { timelineEventId: journey!.id },
      select: { entity: { select: { slug: true } } },
    });
    expect(stored).toEqual([{ entity: { slug: "obi-wan" } }]);
  });

  it("refuses a journey's route that doesn't join the journey's places", async () => {
    await createGalaxyMap();
    const [event] = (
      await call<{ results: { create_events: { id: string }[] } }>("timeline", {
        create_events: [
          {
            name: "A gathering",
            date: "0",
            dateValue: 0,
            locationSlug: "tatooine",
          },
        ],
      })
    ).results.create_events;

    const res = await rw.call("maps", {
      set_routes: [
        {
          mapSlug: "the-galaxy",
          routes: [
            {
              fromSlug: "tatooine",
              toSlug: "death-star",
              waypoints: [],
              eventId: event!.id,
            },
          ],
        },
      ],
    });

    expect(res.ok).toBe(false);
    expect(res.text).toContain(
      "A journey's route joins the place the journey leaves from and the place it arrives at.",
    );
  });

  const OUTLINE = [
    { x: 0.1, y: 0.1 },
    { x: 0.4, y: 0.1 },
    { x: 0.4, y: 0.4 },
  ];

  it("creates a map with layers, and pins, routes, and regions on them, in one history entry", async () => {
    const saved = await call<{ historyEntryId: string }>("maps", {
      create: [{ name: "The Galaxy", imageId }],
      set_layers: [
        {
          mapSlug: "the-galaxy",
          layers: [{ name: "Trade" }, { name: "Rebel bases" }],
          order: ["Rebel bases", "Trade"],
        },
      ],
      place_pins: [
        {
          mapSlug: "the-galaxy",
          pins: [
            { locationSlug: "tatooine", x: 0.2, y: 0.8 },
            { locationSlug: "dagobah", x: 0.5, y: 0.5, layer: "rebel bases" },
          ],
        },
      ],
      set_routes: [
        {
          mapSlug: "the-galaxy",
          routes: [
            {
              fromSlug: "tatooine",
              toSlug: "dagobah",
              waypoints: [],
              layer: "Trade",
            },
          ],
        },
      ],
      set_regions: [
        {
          mapSlug: "the-galaxy",
          regions: [
            {
              name: "Outer Rim",
              shapes: [
                { points: OUTLINE },
                { points: [], start: { dateValue: 4 } },
              ],
              color: "teal",
              entitySlug: "tatooine",
              layer: "Trade",
            },
          ],
        },
      ],
    });

    expect(await call("get_map", { mapSlug: "the-galaxy" })).toMatchObject({
      layers: [
        { name: "Rebel bases", shownAtFirst: true, secret: false },
        { name: "Trade", shownAtFirst: true, secret: false },
      ],
      pins: [{ slug: "dagobah", layer: "Rebel bases" }, { slug: "tatooine" }],
      routes: [{ layer: "Trade" }],
      regions: [
        {
          name: "Outer Rim",
          shapes: [
            { points: OUTLINE },
            { points: [], start: { dateValue: 4 }, at: 4 },
          ],
          color: "teal",
          entity: { slug: "tatooine" },
          layer: "Trade",
        },
      ],
    });

    await call("undo_change", { entryId: saved.historyEntryId });
    expect(await prisma.map.count()).toBe(0);
    expect(await prisma.mapLayer.count()).toBe(0);
  });

  it("changes a layer and a region it has, and removes them with the delete tool", async () => {
    await createGalaxyMap();
    const drawn = await call<{
      results: {
        set_layers: { id: string }[][];
        set_regions: { id: string }[][];
      };
    }>("maps", {
      set_layers: [{ mapSlug: "the-galaxy", layers: [{ name: "Trade" }] }],
      set_regions: [
        {
          mapSlug: "the-galaxy",
          regions: [
            {
              name: "Rim",
              shapes: [{ points: OUTLINE }],
              color: "red",
              layer: "Trade",
            },
          ],
        },
      ],
    });
    const layerId = drawn.results.set_layers[0]![0]!.id;
    const regionId = drawn.results.set_regions[0]![0]!.id;

    await call("maps", {
      set_layers: [
        {
          mapSlug: "the-galaxy",
          layers: [{ name: "trade", newName: "Lanes", shownAtFirst: false }],
        },
      ],
      set_regions: [
        {
          mapSlug: "the-galaxy",
          regions: [{ id: regionId, name: "Outer Rim" }],
        },
      ],
    });
    expect(await call("get_map", { mapSlug: "the-galaxy" })).toMatchObject({
      layers: [{ id: layerId, name: "Lanes", shownAtFirst: false }],
      regions: [
        { id: regionId, name: "Outer Rim", color: "red", layer: "Lanes" },
      ],
    });

    await call("delete", {
      items: [{ kind: "map_layer", slug: "the-galaxy", id: layerId }],
    });
    expect(await prisma.mapLayer.count()).toBe(0);
    expect(await prisma.mapRegion.findFirst()).toMatchObject({
      id: regionId,
      layerId: null,
    });

    await call("delete", {
      items: [{ kind: "map_region", slug: "the-galaxy", id: regionId }],
    });
    expect(await prisma.mapRegion.count()).toBe(0);
  });

  it("refuses a layer the map doesn't have and saves nothing", async () => {
    await createGalaxyMap();

    const res = await rw.call("maps", {
      place_pins: [
        {
          mapSlug: "the-galaxy",
          pins: [{ locationSlug: "dagobah", x: 0.5, y: 0.5, layer: "Bases" }],
        },
      ],
    });

    expect(res.ok).toBe(false);
    expect(res.text).toContain("This map has no layer called");
    expect(await prisma.mapPlacement.count()).toBe(2);
  });

  it("removes a route with the delete tool and keeps its pins", async () => {
    await createGalaxyMap();
    const drawn = await call<{ results: { set_routes: { id: string }[][] } }>(
      "maps",
      {
        set_routes: [
          {
            mapSlug: "the-galaxy",
            routes: [
              { fromSlug: "tatooine", toSlug: "death-star", waypoints: [] },
            ],
          },
        ],
      },
    );

    await call("delete", {
      items: [
        {
          kind: "map_route",
          slug: "the-galaxy",
          id: drawn.results.set_routes[0]![0]!.id,
        },
      ],
    });

    expect(await prisma.mapRoute.count()).toBe(0);
    expect(await prisma.mapPlacement.count()).toBe(2);
  });
});
