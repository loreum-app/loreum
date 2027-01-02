import { describe, it, expect, beforeAll, afterAll, beforeEach } from "vitest";
import request from "supertest";
import { INestApplication } from "@nestjs/common";
import { TestingModule } from "@nestjs/testing";
import { PrismaService } from "../prisma/prisma.service";
import {
  createTestApp,
  createAuthenticatedUser,
  cleanDatabase,
} from "../test/helpers";

// A 3 x 2 pixel PNG.
const PNG = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAMAAAACCAIAAAASFvFNAAAAFElEQVR4nGM8ISfHAAZMEIqBgQEAEy4BCM4gtFgAAAAASUVORK5CYII=",
  "base64",
);

type Method = "get" | "post" | "patch" | "put" | "delete";

interface Auth {
  cookie: string;
  csrfToken: string;
}

const HISTORY_HEADER = "loreum-history-entry";

/**
 * Maps in a custom-calendar world where 19 BBY is -19 and 4 ABY is 4: maps
 * from uploaded images, location pins with history and undo, where events
 * are set, and the view the map draws from.
 */
describe("Maps (integration)", () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let module: TestingModule;
  let owner: Auth;
  let slug: string;
  let imageId: string;

  beforeAll(async () => {
    ({ app, prisma, module } = await createTestApp());
  });

  afterAll(async () => {
    await cleanDatabase(prisma);
    await app.close();
  });

  beforeEach(async () => {
    await cleanDatabase(prisma);
    owner = await createAuthenticatedUser(prisma, module);
    slug = await createProject(owner, "Map World");
    await call("put", "/timeline-config", {
      timelineMode: "custom",
      timelineLabelSuffix: " ABY",
      timelineBeforeZeroSuffix: " BBY",
    }).expect(200);
    imageId = await upload(owner, slug);
    for (const name of ["Tatooine", "Yavin 4", "Coruscant", "Hoth"]) {
      await call("post", "/entities", { type: "LOCATION", name }).expect(201);
    }
  });

  async function createProject(auth: Auth, name: string): Promise<string> {
    const res = await request(app.getHttpServer())
      .post("/v1/projects")
      .set("Cookie", auth.cookie)
      .set("x-csrf-token", auth.csrfToken)
      .send({ name })
      .expect(201);
    return res.body.slug as string;
  }

  async function upload(auth: Auth, project: string): Promise<string> {
    const res = await request(app.getHttpServer())
      .post(`/v1/projects/${project}/images`)
      .set("Cookie", auth.cookie)
      .set("x-csrf-token", auth.csrfToken)
      .attach("file", PNG, { filename: "map.png", contentType: "image/png" })
      .expect(201);
    return res.body.id as string;
  }

  function call(method: Method, path: string, body?: object) {
    const req = request(app.getHttpServer())
      [method](`/v1/projects/${slug}${path}`)
      .set("Cookie", owner.cookie)
      .set("x-csrf-token", owner.csrfToken);
    return body ? req.send(body) : req;
  }

  async function createMap(name: string, extra: object = {}) {
    const res = await call("post", "/maps", { name, imageId, ...extra }).expect(
      201,
    );
    return res.body as { id: string; slug: string };
  }

  async function pinsOf(mapSlug: string) {
    const res = await call("get", `/maps/${mapSlug}`).expect(200);
    return (res.body.pins as { slug: string; x: number; y: number }[]).map(
      (pin) => [pin.slug, pin.x, pin.y],
    );
  }

  function undo(entryId: string) {
    return call("post", `/history/${entryId}/undo`);
  }

  describe("maps", () => {
    it("creates a map from an uploaded image with the image's size", async () => {
      const res = await call("post", "/maps", {
        name: "The Galaxy",
        imageId,
      }).expect(201);

      expect(res.body).toEqual({
        id: expect.any(String),
        slug: "the-galaxy",
        name: "The Galaxy",
        imageId,
        width: 3,
        height: 2,
        location: null,
        pinCount: 0,
        distanceAcross: null,
        distanceUnit: null,
      });
      expect(res.headers[HISTORY_HEADER]).toEqual(expect.any(String));
    });

    it("saves nothing over a name or place that changed since it was read", async () => {
      const map = (await call("post", "/maps", { name: "The Galaxy", imageId }))
        .body;
      await call("patch", "/maps/the-galaxy", {
        locationSlug: "hoth",
        expected: { location: null },
      }).expect(200);

      const refused = await call("patch", "/maps/the-galaxy", {
        name: "The Core",
        locationSlug: "coruscant",
        expected: { name: "The Galaxy", location: null },
      }).expect(409);

      expect(refused.body).toMatchObject({
        error: "changed_meanwhile",
        fields: ["location"],
      });
      const saved = await prisma.map.findUniqueOrThrow({
        where: { id: map.id },
        include: { location: true },
      });
      expect([saved.name, saved.location?.name]).toEqual([
        "The Galaxy",
        "Hoth",
      ]);
    });

    it("refuses an image uploaded to another world", async () => {
      const otherSlug = await createProject(owner, "Other World");
      const otherImage = await upload(owner, otherSlug);

      const res = await call("post", "/maps", {
        name: "Stolen",
        imageId: otherImage,
      }).expect(400);

      expect(res.body.message).toBe(
        `imageId "${otherImage}" is not an image uploaded to this world.`,
      );
      expect(await prisma.map.count()).toBe(0);
    });

    it("refuses a place that is not a location", async () => {
      await call("post", "/entities", {
        type: "CHARACTER",
        name: "Luke",
      }).expect(201);

      const res = await call("post", "/maps", {
        name: "Luke's map",
        imageId,
        locationSlug: "luke",
      }).expect(400);

      expect(res.body.message).toBe(
        'locationSlug "luke" is a character, not a location.',
      );
    });

    it("lists a map of a place among the maps of that place's pins", async () => {
      const galaxy = await createMap("The Galaxy");
      await createMap("Coruscant City", { locationSlug: "coruscant" });
      await call("put", `/maps/${galaxy.slug}/pins/coruscant`, {
        x: 0.5,
        y: 0.5,
      }).expect(200);

      const res = await call("get", `/maps/${galaxy.slug}`).expect(200);

      expect(res.body.pins).toEqual([
        {
          entityId: expect.any(String),
          name: "Coruscant",
          slug: "coruscant",
          x: 0.5,
          y: 0.5,
          waypoint: false,
          layerId: null,
          maps: [{ slug: "coruscant-city", name: "Coruscant City" }],
        },
      ]);
    });

    it("restores a deleted map with its pins when the delete is undone", async () => {
      const galaxy = await createMap("The Galaxy");
      await call("put", `/maps/${galaxy.slug}/pins/tatooine`, {
        x: 0.2,
        y: 0.7,
      }).expect(200);
      const deleted = await call("delete", `/maps/${galaxy.slug}`).expect(204);
      expect(await prisma.mapPlacement.count()).toBe(0);

      await undo(deleted.headers[HISTORY_HEADER]!).expect(200);

      expect(await pinsOf(galaxy.slug)).toEqual([["tatooine", 0.2, 0.7]]);
    });
  });

  describe("pins", () => {
    let galaxy: { id: string; slug: string };

    beforeEach(async () => {
      galaxy = await createMap("The Galaxy");
    });

    it("places a location, moves it, and removes it", async () => {
      await call("put", `/maps/${galaxy.slug}/pins/tatooine`, {
        x: 0.2,
        y: 0.7,
      }).expect(200);
      await call("put", `/maps/${galaxy.slug}/pins/hoth`, {
        x: 0.9,
        y: 0.1,
      }).expect(200);
      const moved = await call("put", `/maps/${galaxy.slug}/pins/tatooine`, {
        x: 0.25,
        y: 0.75,
      }).expect(200);
      expect(
        (moved.body as { slug: string; x: number; y: number }[]).map((p) => [
          p.slug,
          p.x,
          p.y,
        ]),
      ).toEqual([
        ["hoth", 0.9, 0.1],
        ["tatooine", 0.25, 0.75],
      ]);

      await call("delete", `/maps/${galaxy.slug}/pins/hoth`).expect(200);

      expect(await pinsOf(galaxy.slug)).toEqual([["tatooine", 0.25, 0.75]]);
    });

    it("puts a moved pin back where it was when the move is undone", async () => {
      await call("put", `/maps/${galaxy.slug}/pins/tatooine`, {
        x: 0.2,
        y: 0.7,
      }).expect(200);
      const moved = await call("put", `/maps/${galaxy.slug}/pins/tatooine`, {
        x: 0.6,
        y: 0.4,
      }).expect(200);

      await undo(moved.headers[HISTORY_HEADER]!).expect(200);

      expect(await pinsOf(galaxy.slug)).toEqual([["tatooine", 0.2, 0.7]]);
    });

    it("describes a pin change in the map's history", async () => {
      await call("put", `/maps/${galaxy.slug}/pins/tatooine`, {
        x: 0.2,
        y: 0.7,
      }).expect(200);

      const res = await call(
        "get",
        `/history?targetModel=Map&targetId=${galaxy.id}`,
      ).expect(200);

      expect(res.body.entries[0]).toMatchObject({
        operation: "UPDATE",
        record: { kind: "map", name: "The Galaxy" },
        changes: [
          {
            kind: "list",
            field: "pins",
            label: "Pins",
            added: ["Tatooine at 20%, 70%"],
            removed: [],
          },
        ],
      });
    });

    it("pins a location on several maps", async () => {
      const outerRim = await createMap("Outer Rim");
      await call("put", `/maps/${galaxy.slug}/pins/tatooine`, {
        x: 0.2,
        y: 0.7,
      }).expect(200);
      await call("put", `/maps/${outerRim.slug}/pins/tatooine`, {
        x: 0.5,
        y: 0.5,
      }).expect(200);

      expect(await pinsOf(galaxy.slug)).toEqual([["tatooine", 0.2, 0.7]]);
      expect(await pinsOf(outerRim.slug)).toEqual([["tatooine", 0.5, 0.5]]);
    });

    it("refuses a position off the image", async () => {
      await call("put", `/maps/${galaxy.slug}/pins/tatooine`, {
        x: 1.2,
        y: 0.5,
      }).expect(400);

      expect(await prisma.mapPlacement.count()).toBe(0);
    });

    it("refuses to pin an entity that is not a location", async () => {
      await call("post", "/entities", {
        type: "CHARACTER",
        name: "Luke",
      }).expect(201);

      const res = await call("put", `/maps/${galaxy.slug}/pins/luke`, {
        x: 0.5,
        y: 0.5,
      }).expect(400);

      expect(res.body.message).toBe(
        'locationSlug "luke" is a character, not a location.',
      );
    });

    it("brings a deleted location's pins back when its delete is undone", async () => {
      await call("put", `/maps/${galaxy.slug}/pins/tatooine`, {
        x: 0.2,
        y: 0.7,
      }).expect(200);
      const tatooine = await prisma.entity.findFirstOrThrow({
        where: { slug: "tatooine" },
      });
      await call("delete", "/entities/tatooine").expect(204);
      expect(await pinsOf(galaxy.slug)).toEqual([]);

      const entries = await call(
        "get",
        `/history?targetModel=Entity&targetId=${tatooine.id}`,
      ).expect(200);
      await undo(entries.body.entries[0].id).expect(200);

      expect(await pinsOf(galaxy.slug)).toEqual([["tatooine", 0.2, 0.7]]);
    });
  });

  describe("routes", () => {
    let galaxy: { id: string; slug: string };
    let ids: Record<string, string>;

    beforeEach(async () => {
      galaxy = await createMap("The Galaxy");
      for (const [location, x, y] of [
        ["tatooine", 0.2, 0.7],
        ["yavin-4", 0.8, 0.3],
        ["hoth", 0.9, 0.1],
      ] as const) {
        await call("put", `/maps/${galaxy.slug}/pins/${location}`, {
          x,
          y,
        }).expect(200);
      }
      const rows = await prisma.entity.findMany({
        select: { id: true, slug: true },
      });
      ids = Object.fromEntries(rows.map((row) => [row.slug, row.id]));
    });

    /** The map's routes as [from, to, name, waypoints from `from`] by slug. */
    async function routesOf(mapSlug: string, from: string, to: string) {
      const res = await call("get", `/maps/${mapSlug}`).expect(200);
      return (
        res.body.routes as {
          fromEntityId: string;
          toEntityId: string;
          name: string | null;
          waypoints: { x: number; y: number }[];
        }[]
      ).map((route) => {
        // Stored ends are in id order; read them in the order asked for.
        const forwards = route.fromEntityId === ids[from];
        return [
          from,
          to,
          route.name,
          forwards ? route.waypoints : [...route.waypoints].reverse(),
        ];
      });
    }

    function drawEmberRoad(extra: object = {}) {
      return call("post", `/maps/${galaxy.slug}/routes`, {
        fromSlug: "tatooine",
        toSlug: "yavin-4",
        waypoints: [
          { x: 0.4, y: 0.8 },
          { x: 0.6, y: 0.5 },
        ],
        name: "The Ember Road",
        ...extra,
      });
    }

    it("draws a route between two pins and shows it in the map view", async () => {
      const res = await drawEmberRoad().expect(201);

      expect(res.headers[HISTORY_HEADER]).toEqual(expect.any(String));
      const forwards = ids.tatooine! < ids["yavin-4"]!;
      const waypoints = [
        { x: 0.4, y: 0.8 },
        { x: 0.6, y: 0.5 },
      ];
      expect(res.body).toEqual([
        {
          id: expect.any(String),
          fromEntityId: forwards ? ids.tatooine : ids["yavin-4"],
          toEntityId: forwards ? ids["yavin-4"] : ids.tatooine,
          name: "The Ember Road",
          waypoints: forwards ? waypoints : [...waypoints].reverse(),
          eventId: null,
          layerId: null,
        },
      ]);
      const view = await call("get", `/maps/${galaxy.slug}`).expect(200);
      expect(view.body.routes).toEqual(res.body);
    });

    it("refuses a route to a location without a pin on this map", async () => {
      await call("post", "/entities", {
        type: "LOCATION",
        name: "Dagobah",
      }).expect(201);

      const res = await call("post", `/maps/${galaxy.slug}/routes`, {
        fromSlug: "tatooine",
        toSlug: "dagobah",
        waypoints: [],
      }).expect(400);

      expect(res.body.message).toBe(
        '"dagobah" has no pin on this map; a route runs between pins.',
      );
      expect(await prisma.mapRoute.count()).toBe(0);
    });

    it("refuses a second route between the same places drawn the other way", async () => {
      await drawEmberRoad().expect(201);

      const res = await call("post", `/maps/${galaxy.slug}/routes`, {
        fromSlug: "yavin-4",
        toSlug: "tatooine",
        waypoints: [{ x: 0.5, y: 0.5 }],
      }).expect(409);

      expect(res.body.message).toBe(
        '"yavin-4" and "tatooine" already have a road on this map; change that one instead.',
      );
      expect(await routesOf(galaxy.slug, "tatooine", "yavin-4")).toEqual([
        [
          "tatooine",
          "yavin-4",
          "The Ember Road",
          [
            { x: 0.4, y: 0.8 },
            { x: 0.6, y: 0.5 },
          ],
        ],
      ]);
    });

    it("refuses the second of two roads drawn at once between the same places with the same message", async () => {
      const [first, second] = await Promise.all([
        drawEmberRoad(),
        call("post", `/maps/${galaxy.slug}/routes`, {
          fromSlug: "yavin-4",
          toSlug: "tatooine",
          waypoints: [{ x: 0.5, y: 0.5 }],
        }),
      ]);

      const statuses = [first.status, second.status].sort();
      const refused = first.status === 409 ? first : second;
      expect({ statuses, message: refused.body.message }).toEqual({
        statuses: [201, 409],
        message:
          refused === first
            ? '"tatooine" and "yavin-4" already have a road on this map; change that one instead.'
            : '"yavin-4" and "tatooine" already have a road on this map; change that one instead.',
      });
    });

    it("refuses a waypoint off the image and too many waypoints", async () => {
      await drawEmberRoad({ waypoints: [{ x: 0.5, y: 1.5 }] }).expect(400);
      await drawEmberRoad({
        waypoints: Array.from({ length: 501 }, () => ({ x: 0.5, y: 0.5 })),
      }).expect(400);

      expect(await prisma.mapRoute.count()).toBe(0);
    });

    it("refuses a route from a place to itself", async () => {
      const res = await call("post", `/maps/${galaxy.slug}/routes`, {
        fromSlug: "hoth",
        toSlug: "hoth",
        waypoints: [],
      }).expect(400);

      expect(res.body.message).toBe("A route joins two different places.");
    });

    it("puts a reshaped and renamed route back when the change is undone", async () => {
      const drawn = await drawEmberRoad().expect(201);
      const route = drawn.body[0] as {
        id: string;
        waypoints: { x: number; y: number }[];
      };

      const changed = await call(
        "patch",
        `/maps/${galaxy.slug}/routes/${route.id}`,
        { waypoints: [{ x: 0.5, y: 0.2 }], name: "" },
      ).expect(200);
      expect(changed.body[0]).toMatchObject({
        name: null,
        waypoints: [{ x: 0.5, y: 0.2 }],
      });

      await undo(changed.headers[HISTORY_HEADER]!).expect(200);

      expect(await routesOf(galaxy.slug, "tatooine", "yavin-4")).toEqual([
        [
          "tatooine",
          "yavin-4",
          "The Ember Road",
          [
            { x: 0.4, y: 0.8 },
            { x: 0.6, y: 0.5 },
          ],
        ],
      ]);
    });

    it("removes a route and brings it back when the removal is undone", async () => {
      const drawn = await drawEmberRoad().expect(201);

      const removed = await call(
        "delete",
        `/maps/${galaxy.slug}/routes/${drawn.body[0].id}`,
      ).expect(200);
      expect(removed.body).toEqual([]);
      expect(await pinsOf(galaxy.slug)).toHaveLength(3);

      await undo(removed.headers[HISTORY_HEADER]!).expect(200);

      expect(await routesOf(galaxy.slug, "tatooine", "yavin-4")).toHaveLength(
        1,
      );
    });

    it("keeps a map's routes when a pin move is undone", async () => {
      await drawEmberRoad().expect(201);
      const moved = await call("put", `/maps/${galaxy.slug}/pins/tatooine`, {
        x: 0.1,
        y: 0.9,
      }).expect(200);

      await undo(moved.headers[HISTORY_HEADER]!).expect(200);

      expect(await pinsOf(galaxy.slug)).toEqual([
        ["hoth", 0.9, 0.1],
        ["tatooine", 0.2, 0.7],
        ["yavin-4", 0.8, 0.3],
      ]);
      expect(await routesOf(galaxy.slug, "tatooine", "yavin-4")).toEqual([
        [
          "tatooine",
          "yavin-4",
          "The Ember Road",
          [
            { x: 0.4, y: 0.8 },
            { x: 0.6, y: 0.5 },
          ],
        ],
      ]);
    });

    it("removes a pin's routes with the pin and restores both on undo", async () => {
      await drawEmberRoad().expect(201);

      const removed = await call(
        "delete",
        `/maps/${galaxy.slug}/pins/yavin-4`,
      ).expect(200);
      expect(await routesOf(galaxy.slug, "tatooine", "yavin-4")).toEqual([]);

      await undo(removed.headers[HISTORY_HEADER]!).expect(200);

      expect(await routesOf(galaxy.slug, "tatooine", "yavin-4")).toEqual([
        [
          "tatooine",
          "yavin-4",
          "The Ember Road",
          [
            { x: 0.4, y: 0.8 },
            { x: 0.6, y: 0.5 },
          ],
        ],
      ]);
    });

    it("removes a deleted location's routes and restores them when the delete is undone", async () => {
      await drawEmberRoad().expect(201);
      await call("delete", "/entities/yavin-4").expect(204);
      expect(await prisma.mapRoute.count()).toBe(0);

      const entries = await call(
        "get",
        `/history?targetModel=Entity&targetId=${ids["yavin-4"]}`,
      ).expect(200);
      await undo(entries.body.entries[0].id).expect(200);

      expect(await routesOf(galaxy.slug, "tatooine", "yavin-4")).toEqual([
        [
          "tatooine",
          "yavin-4",
          "The Ember Road",
          [
            { x: 0.4, y: 0.8 },
            { x: 0.6, y: 0.5 },
          ],
        ],
      ]);
    });

    it("restores a deleted map with its routes when the delete is undone", async () => {
      await drawEmberRoad().expect(201);
      const deleted = await call("delete", `/maps/${galaxy.slug}`).expect(204);

      await undo(deleted.headers[HISTORY_HEADER]!).expect(200);

      expect(await routesOf(galaxy.slug, "tatooine", "yavin-4")).toHaveLength(
        1,
      );
    });

    it("refuses to restore a deleted location's route whose other pin was removed since", async () => {
      await drawEmberRoad().expect(201);
      await call("delete", "/entities/yavin-4").expect(204);
      await call("delete", `/maps/${galaxy.slug}/pins/tatooine`).expect(200);
      const entries = await call(
        "get",
        `/history?targetModel=Entity&targetId=${ids["yavin-4"]}`,
      ).expect(200);

      const res = await undo(entries.body.entries[0].id).expect(409);

      expect(res.body.message).toBe(
        "This change can't be undone: a route ends at a pin that was removed since. Place the pin again first.",
      );
      expect(await prisma.entity.count({ where: { slug: "yavin-4" } })).toBe(0);
    });

    it("describes drawing and reshaping a route in the map's history", async () => {
      const drawn = await drawEmberRoad().expect(201);
      await call("patch", `/maps/${galaxy.slug}/routes/${drawn.body[0].id}`, {
        waypoints: [{ x: 0.5, y: 0.5 }],
      }).expect(200);

      const res = await call(
        "get",
        `/history?targetModel=Map&targetId=${galaxy.id}`,
      ).expect(200);

      const [reshaped, added] = res.body.entries as { changes: unknown[] }[];
      expect(reshaped!.changes).toEqual([
        expect.objectContaining({
          kind: "other",
          field: "routeShapes",
          summary: "Reshaped a route",
        }),
      ]);
      const ends =
        ids.tatooine! < ids["yavin-4"]!
          ? "Tatooine to Yavin 4"
          : "Yavin 4 to Tatooine";
      expect(added!.changes).toEqual([
        expect.objectContaining({
          kind: "list",
          field: "routes",
          added: [`The Ember Road (${ends})`],
          removed: [],
        }),
      ]);
    });
  });

  describe("where events are set", () => {
    it("sets, changes, and clears an event's location", async () => {
      const created = await call("post", "/timeline", {
        name: "Battle of Yavin",
        date: "0 ABY",
        dateValue: 0,
        locationSlug: "yavin-4",
      }).expect(201);
      expect(created.body.location).toEqual({
        id: expect.any(String),
        name: "Yavin 4",
        slug: "yavin-4",
      });

      const cleared = await call("patch", `/timeline/${created.body.id}`, {
        locationSlug: null,
      }).expect(200);

      expect(cleared.body.location).toBeNull();
      expect(cleared.body.locationId).toBeNull();
    });

    it("refuses a location that is not a location entity", async () => {
      await call("post", "/entities", {
        type: "CHARACTER",
        name: "Luke",
      }).expect(201);

      const res = await call("post", "/timeline", {
        name: "Battle of Yavin",
        date: "0 ABY",
        dateValue: 0,
        locationSlug: "luke",
      }).expect(400);

      expect(res.body.message).toBe(
        'locationSlug "luke" is a character, not a location.',
      );
    });

    it("restores an event's location when the location's delete is undone", async () => {
      const event = await call("post", "/timeline", {
        name: "Battle of Hoth",
        date: "3 ABY",
        dateValue: 3,
        locationSlug: "hoth",
      }).expect(201);
      const hoth = await prisma.entity.findFirstOrThrow({
        where: { slug: "hoth" },
      });
      await call("delete", "/entities/hoth").expect(204);
      const entries = await call(
        "get",
        `/history?targetModel=Entity&targetId=${hoth.id}`,
      ).expect(200);

      await undo(entries.body.entries[0].id).expect(200);

      const res = await call("get", `/timeline/${event.body.id}`).expect(200);
      expect(res.body.location).toEqual({
        id: hoth.id,
        name: "Hoth",
        slug: "hoth",
      });
    });
  });

  describe("map view", () => {
    it("places participants and cast at the locations of events and scenes", async () => {
      const galaxy = await createMap("The Galaxy");
      await call("put", `/maps/${galaxy.slug}/pins/yavin-4`, {
        x: 0.8,
        y: 0.3,
      }).expect(200);
      const luke = await call("post", "/entities", {
        type: "CHARACTER",
        name: "Luke",
      }).expect(201);
      const han = await call("post", "/entities", {
        type: "CHARACTER",
        name: "Han",
      }).expect(201);
      const born = await call("post", "/timeline", {
        name: "Luke is born",
        date: "19 BBY",
        dateValue: -19,
        locationSlug: "tatooine",
        // A location among the participants doesn't travel.
        entitySlugs: ["luke", "tatooine"],
      }).expect(201);
      const yavin = await call("post", "/timeline", {
        name: "Battle of Yavin",
        date: "0 ABY",
        dateValue: 0,
        significance: "critical",
        locationSlug: "yavin-4",
        entitySlugs: ["luke"],
      }).expect(201);
      // An event without a location moves nobody.
      await call("post", "/timeline", {
        name: "Somewhere",
        date: "1 ABY",
        dateValue: 1,
        entitySlugs: ["luke"],
      }).expect(201);
      const work = await call("post", "/storyboard/works", {
        title: "A New Hope",
        chronologicalOrder: 1,
        releaseOrder: 1,
      }).expect(201);
      const chapter = await call(
        "post",
        `/storyboard/works/${work.body.slug}/chapters`,
        { title: "Medal ceremony", sequenceNumber: 1 },
      ).expect(201);
      const scene = await call("post", "/storyboard/scenes", {
        chapterId: chapter.body.id,
        sequenceNumber: 1,
        title: "The throne room",
        locationSlug: "yavin-4",
        timelineEventId: yavin.body.id,
        characterSlugs: ["han"],
      }).expect(201);

      const res = await call("get", `/maps/${galaxy.slug}`).expect(200);

      expect(res.body.events).toEqual([
        {
          id: born.body.id,
          name: "Luke is born",
          start: -19,
          end: -19,
          significance: "moderate",
          eraId: null,
          locationId: expect.any(String),
          fromLocationId: null,
          entityIds: [luke.body.id],
        },
        {
          id: yavin.body.id,
          name: "Battle of Yavin",
          start: 0,
          end: 0,
          significance: "critical",
          eraId: null,
          locationId: expect.any(String),
          fromLocationId: null,
          entityIds: [luke.body.id],
        },
      ]);
      expect(res.body.scenes).toEqual([
        {
          id: scene.body.id,
          title: "The throne room",
          at: 0,
          locationId: expect.any(String),
          work: { slug: "a-new-hope", title: "A New Hope" },
          entityIds: [han.body.id],
        },
      ]);
      const locationName = new Map(
        (res.body.locations as { id: string; name: string }[]).map((l) => [
          l.id,
          l.name,
        ]),
      );
      expect(
        (
          res.body.visits as {
            entityId: string;
            locationId: string;
            at: number;
            source: { kind: string; id: string };
          }[]
        ).map((v) => [
          v.entityId,
          locationName.get(v.locationId),
          v.at,
          v.source,
        ]),
      ).toEqual([
        [luke.body.id, "Tatooine", -19, { kind: "event", id: born.body.id }],
        [luke.body.id, "Yavin 4", 0, { kind: "event", id: yavin.body.id }],
        [han.body.id, "Yavin 4", 0, { kind: "scene", id: scene.body.id }],
      ]);
      expect(
        (res.body.travelers as { name: string }[]).map((t) => t.name),
      ).toEqual(["Han", "Luke"]);
      expect(res.body.range).toEqual({ start: -19, end: 0 });
    });
  });

  describe("GET /worlds/:slug/maps", () => {
    let galaxy: { id: string; slug: string };
    let lukeId: string;

    beforeEach(async () => {
      galaxy = await createMap("The Galaxy");
      for (const [location, x] of [
        ["tatooine", 0.2],
        ["yavin-4", 0.8],
        ["hoth", 0.9],
      ] as const) {
        await call("put", `/maps/${galaxy.slug}/pins/${location}`, {
          x,
          y: 0.5,
        }).expect(200);
      }
      const luke = await call("post", "/entities", {
        type: "CHARACTER",
        name: "Luke",
      }).expect(201);
      lukeId = luke.body.id;
      await call("post", "/timeline", {
        name: "Luke is born",
        date: "19 BBY",
        dateValue: -19,
        locationSlug: "tatooine",
        entitySlugs: ["luke"],
      }).expect(201);
      const yavin = await call("post", "/timeline", {
        name: "Battle of Yavin",
        date: "0 ABY",
        dateValue: 0,
        locationSlug: "yavin-4",
        entitySlugs: ["luke"],
      }).expect(201);
      const hoth = await call("post", "/timeline", {
        name: "Battle of Hoth",
        date: "3 ABY",
        dateValue: 3,
        locationSlug: "hoth",
        entitySlugs: ["luke"],
      }).expect(201);
      // Hoth is first known at the Battle of Hoth.
      await call("patch", "/entities/hoth", {
        statuses: [{ status: "Founded", eventId: hoth.body.id }],
      }).expect(200);
      // A secret death the public map must not reveal.
      await call("patch", "/entities/luke", {
        statuses: [{ status: "Died", eventId: yavin.body.id, secret: true }],
      }).expect(200);
      await call("post", "/maps", {
        name: "Echo Base",
        imageId,
        locationSlug: "hoth",
      }).expect(201);
    });

    const wiki = (path: string) =>
      request(app.getHttpServer()).get(`/v1/worlds/${slug}${path}`);

    it("is not found while the world is private", async () => {
      await wiki("/maps").expect(404);
      await wiki(`/maps/${galaxy.slug}`).expect(404);
    });

    it("shows the story up to the cutoff without secret status changes", async () => {
      await call("patch", "", { visibility: "PUBLIC" }).expect(200);
      await call("put", "/timeline-config", {
        publicUntil: { dateValue: 1 },
      }).expect(200);

      const res = await wiki(`/maps/${galaxy.slug}`).expect(200);

      expect(res.body.pins.map((p: { slug: string }) => p.slug)).toEqual([
        "tatooine",
        "yavin-4",
      ]);
      expect(res.body.events.map((e: { name: string }) => e.name)).toEqual([
        "Luke is born",
        "Battle of Yavin",
      ]);
      expect(res.body.visits.map((v: { at: number }) => v.at)).toEqual([
        -19, 0,
      ]);
      expect(res.body.travelers).toEqual([
        {
          id: lukeId,
          slug: "luke",
          name: "Luke",
          type: "CHARACTER",
          deaths: [],
        },
      ]);
      expect(res.body.locations.map((l: { slug: string }) => l.slug)).toEqual([
        "tatooine",
        "yavin-4",
      ]);
      expect(res.body.range).toEqual({ start: -19, end: 0 });
    });

    it("names a pin by the name its place goes by at the cutoff", async () => {
      const settled = await call("post", "/timeline", {
        name: "Tatooine is settled",
        date: "20 BBY",
        dateValue: -20,
      }).expect(201);
      const renamed = await call("post", "/timeline", {
        name: "Tatooine is renamed",
        date: "2 ABY",
        dateValue: 2,
      }).expect(201);
      // Called Tatoo Prime until 2 ABY, after the cutoff.
      await call("patch", "/entities/tatooine", {
        names: [
          {
            name: "Tatoo Prime",
            start: { eventId: settled.body.id },
            end: { eventId: renamed.body.id },
          },
        ],
      }).expect(200);
      await call("patch", "", { visibility: "PUBLIC" }).expect(200);
      await call("put", "/timeline-config", {
        publicUntil: { dateValue: 1 },
      }).expect(200);

      const res = await wiki(`/maps/${galaxy.slug}`).expect(200);

      const shown = (rows: { name: string; slug: string }[]) =>
        rows.map((row) => [row.name, row.slug]);
      expect({
        pins: shown(res.body.pins),
        locations: shown(res.body.locations),
      }).toEqual({
        pins: [
          ["Tatoo Prime", "tatoo-prime"],
          ["Yavin 4", "yavin-4"],
        ],
        locations: [
          ["Tatoo Prime", "tatoo-prime"],
          ["Yavin 4", "yavin-4"],
        ],
      });
    });

    it("keeps a journey arriving after the cutoff on the way without telling when it arrives", async () => {
      // Luke died at Yavin, so a pilot who survived it travels instead.
      const wedge = await call("post", "/entities", {
        type: "CHARACTER",
        name: "Wedge",
      }).expect(201);
      await call("post", "/timeline", {
        name: "Wedge survives Yavin",
        date: "0 ABY",
        dateValue: 0,
        locationSlug: "yavin-4",
        entitySlugs: ["wedge"],
      }).expect(201);
      const journey = await call("post", "/timeline", {
        name: "Wedge sets out for Tatooine",
        date: "0.5 ABY",
        dateValue: 0.5,
        endDateValue: 2,
        locationSlug: "tatooine",
        travelledFromSlug: "yavin-4",
        entitySlugs: ["wedge"],
      }).expect(201);
      await call("patch", "", { visibility: "PUBLIC" }).expect(200);
      await call("put", "/timeline-config", {
        publicUntil: { dateValue: 1 },
      }).expect(200);

      const res = await wiki(`/maps/${galaxy.slug}`).expect(200);

      const id = journey.body.id as string;
      expect({
        event: res.body.events
          .filter((event: { id: string }) => event.id === id)
          .map((event: { start: number; end: number }) => [
            event.start,
            event.end,
          ]),
        visits: res.body.visits.filter(
          (visit: { source: { id: string } }) => visit.source.id === id,
        ),
      }).toEqual({
        event: [[0.5, 1]],
        visits: [
          {
            entityId: wedge.body.id,
            locationId: expect.any(String),
            at: 0.5,
            source: { kind: "event", id },
            journey: { toLocationId: expect.any(String), arrives: null },
          },
        ],
      });
    });

    it("leaves out a map of a place the cutoff hides", async () => {
      await call("patch", "", { visibility: "PUBLIC" }).expect(200);
      await call("put", "/timeline-config", {
        publicUntil: { dateValue: 1 },
      }).expect(200);

      const list = await wiki("/maps").expect(200);
      expect(list.body.map((m: { slug: string }) => m.slug)).toEqual([
        "the-galaxy",
      ]);
      await wiki("/maps/echo-base").expect(404);
      const overview = await wiki("").expect(200);
      expect(overview.body.counts.maps).toBe(1);
    });

    it("leaves out routes to places the cutoff hides", async () => {
      for (const [fromSlug, toSlug] of [
        ["tatooine", "yavin-4"],
        ["yavin-4", "hoth"],
      ]) {
        await call("post", `/maps/${galaxy.slug}/routes`, {
          fromSlug,
          toSlug,
          waypoints: [{ x: 0.5, y: 0.5 }],
          name: `${fromSlug} road`,
        }).expect(201);
      }
      await call("patch", "", { visibility: "PUBLIC" }).expect(200);
      await call("put", "/timeline-config", {
        publicUntil: { dateValue: 1 },
      }).expect(200);

      const res = await wiki(`/maps/${galaxy.slug}`).expect(200);

      expect(res.body.routes).toEqual([
        {
          id: expect.any(String),
          fromEntityId: expect.any(String),
          toEntityId: expect.any(String),
          name: "tatooine road",
          waypoints: [{ x: 0.5, y: 0.5 }],
          eventId: null,
          layerId: null,
        },
      ]);
    });

    it("shows every map and pin of a public world without a cutoff", async () => {
      await call("patch", "", { visibility: "PUBLIC" }).expect(200);

      const list = await wiki("/maps").expect(200);
      const view = await wiki(`/maps/${galaxy.slug}`).expect(200);

      expect(list.body.map((m: { slug: string }) => m.slug)).toEqual([
        "echo-base",
        "the-galaxy",
      ]);
      expect(view.body.pins).toEqual([
        {
          entityId: expect.any(String),
          name: "Hoth",
          slug: "hoth",
          x: 0.9,
          y: 0.5,
          waypoint: false,
          layerId: null,
          maps: [{ slug: "echo-base", name: "Echo Base" }],
        },
        expect.objectContaining({ slug: "tatooine" }),
        expect.objectContaining({ slug: "yavin-4" }),
      ]);
    });
  });
});
