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
 * Journeys, waypoints, and map scale in a custom-calendar world. John,
 * Chris, and Tammy start in the village and travel to the woods.
 */
describe("Map journeys (integration)", () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let module: TestingModule;
  let owner: Auth;
  let slug: string;
  let mapSlug: string;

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
    const project = await request(app.getHttpServer())
      .post("/v1/projects")
      .set("Cookie", owner.cookie)
      .set("x-csrf-token", owner.csrfToken)
      .send({ name: "Journey World" })
      .expect(201);
    slug = project.body.slug as string;
    await call("put", "/timeline-config", { timelineMode: "custom" }).expect(
      200,
    );
    const image = await request(app.getHttpServer())
      .post(`/v1/projects/${slug}/images`)
      .set("Cookie", owner.cookie)
      .set("x-csrf-token", owner.csrfToken)
      .attach("file", PNG, { filename: "map.png", contentType: "image/png" })
      .expect(201);
    for (const name of ["Village", "Woods", "Castle"]) {
      await call("post", "/entities", { type: "LOCATION", name }).expect(201);
    }
    for (const name of ["John", "Chris", "Tammy"]) {
      await call("post", "/entities", { type: "CHARACTER", name }).expect(201);
    }
    const map = await call("post", "/maps", {
      name: "The Valley",
      imageId: image.body.id,
    }).expect(201);
    mapSlug = map.body.slug;
    await call("put", `/maps/${mapSlug}/pins/village`, {
      x: 0.1,
      y: 0.5,
    }).expect(200);
    await call("put", `/maps/${mapSlug}/pins/woods`, {
      x: 0.9,
      y: 0.5,
    }).expect(200);
    await call("post", "/timeline", {
      name: "Harvest festival",
      date: "1",
      dateValue: 1,
      locationSlug: "village",
      entitySlugs: ["john", "chris", "tammy"],
    }).expect(201);
  });

  function call(method: Method, path: string, body?: object) {
    const req = request(app.getHttpServer())
      [method](`/v1/projects/${slug}${path}`)
      .set("Cookie", owner.cookie)
      .set("x-csrf-token", owner.csrfToken);
    return body ? req.send(body) : req;
  }

  function recordJourney(body: object) {
    return call("post", `/maps/${mapSlug}/journeys`, {
      travelerSlugs: ["john", "chris", "tammy"],
      fromSlug: "village",
      waypoints: [{ x: 0.5, y: 0.2 }],
      date: "2",
      dateValue: 2,
      endDateValue: 6,
      ...body,
    });
  }

  const view = async () =>
    (await call("get", `/maps/${mapSlug}`).expect(200)).body;

  describe("recording a journey", () => {
    it("creates the new place, its pin, the journey's event, and its route", async () => {
      const res = await recordJourney({
        to: { newPlace: { name: "Ford camp", x: 0.6, y: 0.8, waypoint: true } },
      }).expect(201);

      expect(res.body).toEqual({
        eventId: expect.any(String),
        toSlug: "ford-camp",
        routeId: expect.any(String),
      });
      const camp = await call("get", "/entities/ford-camp").expect(200);
      expect(camp.body.location.waypoint).toBe(true);
      const event = await call("get", `/timeline/${res.body.eventId}`).expect(
        200,
      );
      expect({
        name: event.body.name,
        dateValue: event.body.dateValue,
        endDateValue: event.body.endDateValue,
        location: event.body.location.slug,
        travelledFrom: event.body.travelledFrom.slug,
        travelers: event.body.entities
          .map((link: { entity: { slug: string } }) => link.entity.slug)
          .sort(),
      }).toEqual({
        name: "Journey to Ford camp",
        dateValue: 2,
        endDateValue: 6,
        location: "ford-camp",
        travelledFrom: "village",
        travelers: ["chris", "john", "tammy"],
      });
      const map = await view();
      expect(
        map.pins.map((pin: { slug: string; waypoint: boolean }) => [
          pin.slug,
          pin.waypoint,
        ]),
      ).toEqual([
        ["ford-camp", true],
        ["village", false],
        ["woods", false],
      ]);
      expect(map.routes).toEqual([
        expect.objectContaining({
          id: res.body.routeId,
          eventId: res.body.eventId,
        }),
      ]);
    });

    it("makes a departure visit with the journey and an arrival visit for each traveler", async () => {
      const res = await recordJourney({ to: { slug: "woods" } }).expect(201);
      const map = await view();
      const ids = new Map(
        map.locations.map((place: { id: string; slug: string }) => [
          place.id,
          place.slug,
        ]),
      );
      const john = map.travelers.find(
        (traveler: { slug: string }) => traveler.slug === "john",
      ).id;

      expect(
        map.visits
          .filter(
            (visit: { entityId: string; source: { id: string } }) =>
              visit.entityId === john && visit.source.id === res.body.eventId,
          )
          .map(
            (visit: {
              locationId: string;
              at: number;
              journey: { toLocationId: string; arrives: number } | null;
            }) => [
              ids.get(visit.locationId),
              visit.at,
              visit.journey && {
                to: ids.get(visit.journey.toLocationId),
                arrives: visit.journey.arrives,
              },
            ],
          ),
      ).toEqual([
        ["village", 2, { to: "woods", arrives: 6 }],
        ["woods", 6, null],
      ]);
    });

    it("pins an existing location that has no pin here and makes it the destination", async () => {
      const res = await recordJourney({
        to: { slug: "castle", pin: { x: 0.4, y: 0.9 } },
      }).expect(201);

      expect(res.body.toSlug).toBe("castle");
      const map = await view();
      expect(
        map.pins.map((pin: { slug: string; x: number; y: number }) => [
          pin.slug,
          pin.x,
          pin.y,
        ]),
      ).toEqual([
        ["castle", 0.4, 0.9],
        ["village", 0.1, 0.5],
        ["woods", 0.9, 0.5],
      ]);
      const castle = await call("get", "/entities/castle").expect(200);
      expect(castle.body.location.waypoint).toBe(false);
    });

    it("refuses to pin again a destination that already has a pin here", async () => {
      const res = await recordJourney({
        to: { slug: "woods", pin: { x: 0.4, y: 0.9 } },
      }).expect(400);

      expect(res.body.message).toBe(
        '"woods" already has a pin on this map; finish the journey at that pin.',
      );
      expect((await call("get", "/timeline").expect(200)).body).toHaveLength(1);
    });

    it("finishes at an existing pin without creating a place or a pin", async () => {
      await recordJourney({ to: { slug: "woods" } }).expect(201);

      const map = await view();
      expect(map.pins.map((pin: { slug: string }) => pin.slug)).toEqual([
        "village",
        "woods",
      ]);
      const places = await call("get", "/entities?type=LOCATION").expect(200);
      expect(places.body).toHaveLength(3);
    });

    it("undoes the whole journey with one undo", async () => {
      const res = await recordJourney({
        to: { newPlace: { name: "Ford camp", x: 0.6, y: 0.8, waypoint: true } },
      }).expect(201);
      const entryId = res.headers[HISTORY_HEADER];
      expect(entryId).toEqual(expect.any(String));

      await call("post", `/history/${entryId}/undo`).expect(200);

      await call("get", "/entities/ford-camp").expect(404);
      await call("get", `/timeline/${res.body.eventId}`).expect(404);
      const map = await view();
      expect(map.pins.map((pin: { slug: string }) => pin.slug)).toEqual([
        "village",
        "woods",
      ]);
      expect(map.routes).toEqual([]);
    });

    it("lets two journeys and a road join the same places by different ways", async () => {
      await call("post", `/maps/${mapSlug}/routes`, {
        fromSlug: "village",
        toSlug: "woods",
        waypoints: [{ x: 0.5, y: 0.5 }],
        name: "The old road",
      }).expect(201);
      await recordJourney({
        to: { slug: "woods" },
        waypoints: [{ x: 0.5, y: 0.1 }],
      }).expect(201);
      await recordJourney({
        to: { slug: "woods" },
        waypoints: [{ x: 0.5, y: 0.9 }],
        date: "7",
        dateValue: 7,
        endDateValue: 8,
      }).expect(201);

      const map = await view();
      expect(
        map.routes
          .map(
            (route: {
              name: string | null;
              eventId: string | null;
              waypoints: { y: number }[];
            }) => [route.name, route.eventId !== null, route.waypoints[0]!.y],
          )
          .sort(
            (a: [unknown, unknown, number], b: [unknown, unknown, number]) =>
              a[2] - b[2],
          ),
      ).toEqual([
        [null, true, 0.1],
        ["The old road", false, 0.5],
        [null, true, 0.9],
      ]);
    });

    it("refuses a journey that arrives before it leaves", async () => {
      const res = await recordJourney({
        to: { slug: "woods" },
        endDateValue: 1,
      }).expect(400);

      expect(res.body.message).toBe(
        "A journey arrives no earlier than it leaves.",
      );
    });

    it("refuses a location as a traveler and saves nothing", async () => {
      const res = await recordJourney({
        to: { newPlace: { name: "Ford camp", x: 0.6, y: 0.8, waypoint: true } },
        travelerSlugs: ["john", "castle"],
      }).expect(400);

      expect(res.body.message).toBe(
        '"castle" is a location; travelers are characters and other entities that move.',
      );
      await call("get", "/entities/ford-camp").expect(404);
    });

    it("refuses a journey to the place it leaves from", async () => {
      await recordJourney({ to: { slug: "village" } }).expect(400);
    });
  });

  describe("journey events", () => {
    it("refuses a travelled-from place on an event without an end date", async () => {
      const res = await call("post", "/timeline", {
        name: "Off to the woods",
        date: "2",
        dateValue: 2,
        locationSlug: "woods",
        travelledFromSlug: "village",
      }).expect(400);

      expect(res.body.message).toBe(
        "A journey needs an end date: when it arrives.",
      );
    });

    it("refuses a travelled-from place on an event without a destination", async () => {
      const res = await call("post", "/timeline", {
        name: "Off somewhere",
        date: "2",
        dateValue: 2,
        endDateValue: 3,
        travelledFromSlug: "village",
      }).expect(400);

      expect(res.body.message).toBe(
        "A journey needs a location: where it arrives. Set locationSlug, or clear travelledFromSlug.",
      );
    });

    it("deletes a journey's route with its event and restores it on undo", async () => {
      const journey = await recordJourney({ to: { slug: "woods" } }).expect(
        201,
      );

      await call("delete", `/timeline/${journey.body.eventId}`).expect(204);
      expect((await view()).routes).toEqual([]);

      const entries = await call(
        "get",
        `/history?targetModel=TimelineEvent&targetId=${journey.body.eventId}`,
      ).expect(200);
      const deleteEntry = entries.body.entries.find(
        (entry: { operation: string }) => entry.operation === "DELETE",
      );
      await call("post", `/history/${deleteEntry.id}/undo`).expect(200);

      expect((await view()).routes).toEqual([
        expect.objectContaining({
          id: journey.body.routeId,
          eventId: journey.body.eventId,
        }),
      ]);
    });
  });

  describe("map scale", () => {
    it("sets and clears a map's scale", async () => {
      const set = await call("patch", `/maps/${mapSlug}`, {
        distanceAcross: 120,
        distanceUnit: " leagues ",
      }).expect(200);
      expect([set.body.distanceAcross, set.body.distanceUnit]).toEqual([
        120,
        "leagues",
      ]);

      const cleared = await call("patch", `/maps/${mapSlug}`, {
        distanceAcross: null,
        distanceUnit: null,
      }).expect(200);
      expect([cleared.body.distanceAcross, cleared.body.distanceUnit]).toEqual([
        null,
        null,
      ]);
    });

    it("refuses a distance without a unit", async () => {
      const res = await call("patch", `/maps/${mapSlug}`, {
        distanceAcross: 120,
      }).expect(400);

      expect(res.body.message).toBe(
        "A scale is a positive distanceAcross with a distanceUnit of 1 to 40 characters; send both, or both null to clear it.",
      );
    });

    it("puts the earlier scale back when the change is undone", async () => {
      await call("patch", `/maps/${mapSlug}`, {
        distanceAcross: 120,
        distanceUnit: "miles",
      }).expect(200);
      const change = await call("patch", `/maps/${mapSlug}`, {
        distanceAcross: 30,
        distanceUnit: "km",
      }).expect(200);

      await call(
        "post",
        `/history/${change.headers[HISTORY_HEADER]}/undo`,
      ).expect(200);

      const map = (await view()).map;
      expect([map.distanceAcross, map.distanceUnit]).toEqual([120, "miles"]);
    });
  });

  describe("public wiki", () => {
    const wiki = (path: string) =>
      request(app.getHttpServer()).get(`/v1/worlds/${slug}${path}`);

    it("draws waypoints on the map and leaves them out of the list of places", async () => {
      await recordJourney({
        to: { newPlace: { name: "Ford camp", x: 0.6, y: 0.8, waypoint: true } },
      }).expect(201);
      await call("patch", "", { visibility: "PUBLIC" }).expect(200);

      const places = await wiki("/entities?type=LOCATION").expect(200);
      expect(places.body.map((place: { slug: string }) => place.slug)).toEqual([
        "castle",
        "village",
        "woods",
      ]);
      const map = await wiki(`/maps/${mapSlug}`).expect(200);
      expect(map.body.pins.map((pin: { slug: string }) => pin.slug)).toContain(
        "ford-camp",
      );
    });

    it("leaves out a journey whose starting place the cutoff hides", async () => {
      const journey = await recordJourney({ to: { slug: "woods" } }).expect(
        201,
      );
      const founding = await call("post", "/timeline", {
        name: "The village is founded",
        date: "5",
        dateValue: 5,
      }).expect(201);
      await call("patch", "/entities/village", {
        statuses: [{ status: "Founded", eventId: founding.body.id }],
      }).expect(200);
      await call("patch", "", { visibility: "PUBLIC" }).expect(200);
      await call("put", "/timeline-config", {
        publicUntil: { dateValue: 4 },
      }).expect(200);

      const map = await wiki(`/maps/${mapSlug}`).expect(200);

      expect(
        map.body.events.map((event: { id: string }) => event.id),
      ).not.toContain(journey.body.eventId);
      expect(map.body.routes).toEqual([]);
    });
  });
});
