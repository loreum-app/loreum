import { describe, it, expect, beforeAll, afterAll, beforeEach } from "vitest";
import request from "supertest";
import { INestApplication } from "@nestjs/common";
import { TestingModule } from "@nestjs/testing";
import { PrismaService } from "../prisma/prisma.service";
import { MapsService } from "./maps.service";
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
        arrivalEventId: null,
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
      // Back from the woods, where the first journey left them.
      await recordJourney({
        fromSlug: "woods",
        to: { slug: "village" },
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

    it("refuses travelers who are at another place when it leaves and saves nothing", async () => {
      await call("put", `/maps/${mapSlug}/pins/castle`, {
        x: 0.5,
        y: 0.1,
      }).expect(200);

      const res = await recordJourney({
        fromSlug: "woods",
        to: { slug: "castle" },
      }).expect(400);

      expect(res.body.message).toBe(
        "Everyone on a journey leaves from Woods. John, Chris, Tammy are at Village.",
      );
      expect(
        (await view()).events.map((e: { name: string }) => e.name),
      ).toEqual(["Harvest festival"]);
    });

    it("refuses travelers who are still on the way to another place", async () => {
      await recordJourney({ to: { slug: "woods" } }).expect(201);

      const res = await recordJourney({
        travelerSlugs: ["john"],
        fromSlug: "woods",
        to: { slug: "village" },
        date: "4",
        dateValue: 4,
        endDateValue: 5,
      }).expect(400);

      expect(res.body.message).toBe(
        "Everyone on a journey leaves from Woods. John is on the way to Woods.",
      );
    });

    it("lets travelers leave from where they arrived on the day they arrive", async () => {
      await recordJourney({ to: { slug: "woods" } }).expect(201);

      await recordJourney({
        fromSlug: "woods",
        to: { slug: "village" },
        date: "6",
        dateValue: 6,
        endDateValue: 9,
      }).expect(201);
    });

    it("lets a traveler with no place yet join the others", async () => {
      await call("post", "/entities", {
        type: "CHARACTER",
        name: "Ann",
      }).expect(201);

      await recordJourney({
        travelerSlugs: ["john", "ann"],
        to: { slug: "woods" },
      }).expect(201);
    });
  });

  describe("arrival events", () => {
    const summary = async (eventId: string) => {
      const event = (await call("get", `/timeline/${eventId}`).expect(200))
        .body;
      return {
        name: event.name,
        date: event.date,
        dateValue: event.dateValue,
        endDateValue: event.endDateValue,
        location: event.location.slug,
        travelledFrom: event.travelledFrom,
        travelers: event.entities
          .map((link: { entity: { slug: string } }) => link.entity.slug)
          .sort(),
      };
    };

    it("creates an event at the destination when the travelers arrive, in the journey's history entry", async () => {
      const res = await recordJourney({
        to: { slug: "woods" },
        arrivalEvent: { name: "Reaching the woods" },
      }).expect(201);

      expect(await summary(res.body.arrivalEventId)).toEqual({
        name: "Reaching the woods",
        date: "6",
        dateValue: 6,
        endDateValue: null,
        location: "woods",
        travelledFrom: null,
        travelers: ["chris", "john", "tammy"],
      });
      const operationOf = async (eventId: string) =>
        (
          await call(
            "get",
            `/history?targetModel=TimelineEvent&targetId=${eventId}`,
          ).expect(200)
        ).body.entries[0].operationId;
      const journeyOperation = await operationOf(res.body.eventId);
      expect(journeyOperation).toEqual(expect.any(String));
      expect(await operationOf(res.body.arrivalEventId)).toBe(journeyOperation);
    });

    it("names the arrival event after the destination when no name is given", async () => {
      const res = await recordJourney({
        to: { slug: "woods" },
        arrivalEvent: {},
      }).expect(201);

      expect((await summary(res.body.arrivalEventId)).name).toBe(
        "Arrival at Woods",
      );
    });

    it("labels the arrival with the world's calendar instead of the label the request sends", async () => {
      await call("put", "/timeline-config", {
        timelineLabelPrefix: "Year ",
        timelineLabelSuffix: " AR",
      }).expect(200);

      const res = await recordJourney({
        to: { slug: "woods" },
        date: "Year 2 AR",
        endDate: "Day of lies",
        endDateValue: 6.5,
        arrivalEvent: {},
      }).expect(201);

      const arrival = await summary(res.body.arrivalEventId);
      expect([arrival.date, arrival.dateValue]).toEqual(["Year 6.5 AR", 6.5]);
    });

    it("dates the arrival event with the ISO arrival date in a standard calendar", async () => {
      await call("put", "/timeline-config", {
        timelineMode: "standard",
      }).expect(200);

      const res = await recordJourney({
        to: { slug: "woods" },
        date: "1492-03-21",
        dateValue: undefined,
        endDate: "1492-04-04",
        endDateValue: undefined,
        arrivalEvent: {},
      }).expect(201);

      const arrival = (
        await call("get", `/timeline/${res.body.arrivalEventId}`).expect(200)
      ).body;
      expect([arrival.date, arrival.endDate]).toEqual(["1492-04-04", null]);
    });

    it("removes the journey and its arrival event with one undo", async () => {
      const res = await recordJourney({
        to: { slug: "woods" },
        arrivalEvent: {},
      }).expect(201);

      await call("post", `/history/${res.headers[HISTORY_HEADER]}/undo`).expect(
        200,
      );

      await call("get", `/timeline/${res.body.eventId}`).expect(404);
      await call("get", `/timeline/${res.body.arrivalEventId}`).expect(404);
      expect((await view()).routes).toEqual([]);
    });

    it("refuses an arrival event name that would break links and saves nothing", async () => {
      await recordJourney({
        to: { slug: "woods" },
        arrivalEvent: { name: "Arrival [[at]] the woods" },
      }).expect(400);

      expect((await view()).routes).toEqual([]);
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

    it("removes a journey's route when the journey goes elsewhere, and lets a route to the new place be drawn", async () => {
      const journey = await recordJourney({ to: { slug: "woods" } }).expect(
        201,
      );
      await call("put", `/maps/${mapSlug}/pins/castle`, {
        x: 0.5,
        y: 0.9,
      }).expect(200);

      await call("patch", `/timeline/${journey.body.eventId}`, {
        locationSlug: "castle",
      }).expect(200);

      expect((await view()).routes).toEqual([]);
      // Journey routes are drawn through MCP, which calls the service.
      const { id: projectId } = await prisma.project.findUniqueOrThrow({
        where: { slug },
        select: { id: true },
      });
      await module.get(MapsService).createRoute(projectId, mapSlug, {
        fromSlug: "village",
        toSlug: "castle",
        waypoints: [{ x: 0.3, y: 0.8 }],
        eventId: journey.body.eventId,
      });
      expect(
        (await view()).routes.map(
          (route: { eventId: string; waypoints: object[] }) => [
            route.eventId,
            route.waypoints,
          ],
        ),
      ).toEqual([[journey.body.eventId, [{ x: 0.3, y: 0.8 }]]]);
    });

    it("removes a journey's route when the event stops being a journey", async () => {
      const journey = await recordJourney({ to: { slug: "woods" } }).expect(
        201,
      );

      await call("patch", `/timeline/${journey.body.eventId}`, {
        travelledFromSlug: null,
      }).expect(200);

      // The map view already leaves out routes of events that aren't
      // journeys, so the stored rows are checked.
      expect(
        await prisma.mapRoute.findMany({
          where: { eventId: journey.body.eventId },
        }),
      ).toEqual([]);
    });

    it("keeps a journey's route when an edit leaves its places as they are", async () => {
      const journey = await recordJourney({ to: { slug: "woods" } }).expect(
        201,
      );

      await call("patch", `/timeline/${journey.body.eventId}`, {
        locationSlug: "woods",
        travelledFromSlug: "village",
        name: "Into the woods",
      }).expect(200);

      expect(
        (await view()).routes.map((route: { id: string }) => route.id),
      ).toEqual([journey.body.routeId]);
    });

    it("puts the journey's places and its route back with one undo", async () => {
      const journey = await recordJourney({ to: { slug: "woods" } }).expect(
        201,
      );
      await call("put", `/maps/${mapSlug}/pins/castle`, {
        x: 0.5,
        y: 0.9,
      }).expect(200);
      const moved = await call("patch", `/timeline/${journey.body.eventId}`, {
        locationSlug: "castle",
      }).expect(200);

      await call(
        "post",
        `/history/${moved.headers[HISTORY_HEADER]}/undo`,
      ).expect(200);

      const event = await call(
        "get",
        `/timeline/${journey.body.eventId}`,
      ).expect(200);
      expect(event.body.location.slug).toBe("woods");
      expect((await view()).routes).toEqual([
        expect.objectContaining({
          id: journey.body.routeId,
          eventId: journey.body.eventId,
          waypoints: [{ x: 0.5, y: 0.2 }],
        }),
      ]);
    });

    describe("when the destination is deleted", () => {
      async function deleteWoods() {
        const woods = await prisma.entity.findFirstOrThrow({
          where: { slug: "woods" },
        });
        await call("delete", "/entities/woods").expect(204);
        const entries = await call(
          "get",
          `/history?targetModel=Entity&targetId=${woods.id}`,
        ).expect(200);
        return entries.body.entries[0].id as string;
      }

      const placesOf = async (eventId: string) => {
        const event = await call("get", `/timeline/${eventId}`).expect(200);
        return {
          location: event.body.location?.slug ?? null,
          travelledFrom: event.body.travelledFrom?.slug ?? null,
        };
      };

      it("ends the journey, so its event can still be edited", async () => {
        const journey = await recordJourney({ to: { slug: "woods" } }).expect(
          201,
        );

        await deleteWoods();

        expect(await placesOf(journey.body.eventId)).toEqual({
          location: null,
          travelledFrom: null,
        });
        await call("patch", `/timeline/${journey.body.eventId}`, {
          name: "Lost in the woods",
        }).expect(200);
      });

      it("puts the journey, its places, and its route back when the delete is undone", async () => {
        const journey = await recordJourney({ to: { slug: "woods" } }).expect(
          201,
        );
        const entryId = await deleteWoods();

        await call("post", `/history/${entryId}/undo`).expect(200);

        expect(await placesOf(journey.body.eventId)).toEqual({
          location: "woods",
          travelledFrom: "village",
        });
        expect((await view()).routes).toEqual([
          expect.objectContaining({
            id: journey.body.routeId,
            eventId: journey.body.eventId,
          }),
        ]);
      });

      it("leaves an event the author has set somewhere else as it is when the delete is undone", async () => {
        const journey = await recordJourney({ to: { slug: "woods" } }).expect(
          201,
        );
        const entryId = await deleteWoods();
        await call("patch", `/timeline/${journey.body.eventId}`, {
          locationSlug: "castle",
        }).expect(200);

        await call("post", `/history/${entryId}/undo`).expect(200);

        expect(await placesOf(journey.body.eventId)).toEqual({
          location: "castle",
          travelledFrom: null,
        });
      });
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

  /**
   * Edits to a journey's event through the timeline API get the departure
   * check recording one does. John leaves the village for the woods at 2
   * and arrives at 6.
   */
  describe("editing a journey's travelers and departure", () => {
    let eventId: string;

    beforeEach(async () => {
      const journey = await recordJourney({
        travelerSlugs: ["john"],
        to: { slug: "woods" },
      }).expect(201);
      eventId = journey.body.eventId;
    });

    async function travelers() {
      const event = await call("get", `/timeline/${eventId}`).expect(200);
      return event.body.entities
        .map((link: { entity: { slug: string } }) => link.entity.slug)
        .sort();
    }

    it("refuses a traveler who is at another place when it leaves", async () => {
      await call("post", "/entities", {
        type: "CHARACTER",
        name: "Ann",
      }).expect(201);
      await call("post", "/timeline", {
        name: "Ann at the castle",
        date: "1",
        dateValue: 1,
        locationSlug: "castle",
        entitySlugs: ["ann"],
      }).expect(201);

      const res = await call("patch", `/timeline/${eventId}`, {
        entitySlugs: ["john", "ann"],
      }).expect(400);

      expect(res.body.message).toBe(
        "Everyone on a journey leaves from Village. Ann is at Castle.",
      );
      expect(await travelers()).toEqual(["john"]);
    });

    it("refuses a leaving date when a traveler is at another place", async () => {
      await call("post", "/timeline", {
        name: "John at the castle",
        date: "3",
        dateValue: 3,
        locationSlug: "castle",
        entitySlugs: ["john"],
      }).expect(201);

      const res = await call("patch", `/timeline/${eventId}`, {
        date: "4",
        dateValue: 4,
      }).expect(400);

      expect(res.body.message).toBe(
        "Everyone on a journey leaves from Village. John is at Castle.",
      );
      const event = await call("get", `/timeline/${eventId}`).expect(200);
      expect(event.body.dateValue).toBe(2);
    });

    it("refuses a location as a traveler", async () => {
      const res = await call("patch", `/timeline/${eventId}`, {
        entitySlugs: ["john", "castle"],
      }).expect(400);

      expect(res.body.message).toBe(
        '"castle" is a location; travelers are characters and other entities that move.',
      );
      expect(await travelers()).toEqual(["john"]);
    });

    it("moves the leaving date without the journey's own departure counting against it", async () => {
      await call("patch", `/timeline/${eventId}`, {
        date: "3",
        dateValue: 3,
      }).expect(200);
    });

    it("refuses a journey created through the timeline API whose traveler is elsewhere", async () => {
      const res = await call("post", "/timeline", {
        name: "Back to the village",
        date: "3",
        dateValue: 3,
        endDateValue: 4,
        travelledFromSlug: "woods",
        locationSlug: "village",
        entitySlugs: ["chris"],
      }).expect(400);

      expect(res.body.message).toBe(
        "Everyone on a journey leaves from Woods. Chris is at Village.",
      );
    });

    it("renames and describes a journey whose traveler was already elsewhere when it leaves", async () => {
      // Recorded after the journey, so John is at the castle when it leaves.
      await call("post", "/timeline", {
        name: "John at the castle",
        date: "1.5",
        dateValue: 1.5,
        locationSlug: "castle",
        entitySlugs: ["john"],
      }).expect(201);

      // The edit sheet sends every field, unchanged ones included.
      const res = await call("patch", `/timeline/${eventId}`, {
        name: "Into the woods",
        description: "John sets out alone.",
        date: "2",
        dateValue: 2,
        endDateValue: 6,
        locationSlug: "woods",
        travelledFromSlug: "village",
      }).expect(200);

      expect({
        name: res.body.name,
        description: res.body.description,
      }).toEqual({
        name: "Into the woods",
        description: "John sets out alone.",
      });
    });

    it("undoes an accepted change of travelers", async () => {
      await call("post", "/entities", {
        type: "CHARACTER",
        name: "Ann",
      }).expect(201);
      const added = await call("patch", `/timeline/${eventId}`, {
        entitySlugs: ["john", "ann", "chris"],
      }).expect(200);
      expect(await travelers()).toEqual(["ann", "chris", "john"]);

      await call(
        "post",
        `/history/${added.headers[HISTORY_HEADER]}/undo`,
      ).expect(200);

      expect(await travelers()).toEqual(["john"]);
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
