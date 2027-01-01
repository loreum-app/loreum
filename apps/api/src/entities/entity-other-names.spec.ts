import { describe, it, expect, beforeAll, afterAll, beforeEach } from "vitest";
import request from "supertest";
import { INestApplication } from "@nestjs/common";
import { TestingModule } from "@nestjs/testing";
import { Prisma } from "../../generated/prisma/client";
import { PrismaService } from "../prisma/prisma.service";
import {
  createTestApp,
  createAuthenticatedUser,
  cleanDatabase,
} from "../test/helpers";

type Method = "get" | "post" | "put" | "patch" | "delete";

interface NameBound {
  eventId: string | null;
  eventName: string | null;
  eventDate: string | null;
  eventDateWritten: string | null;
  date: string | null;
  dateValue: number | null;
  dateWritten: string | null;
}

const noBound = {
  eventId: null,
  eventName: null,
  eventDate: null,
  eventDateWritten: null,
  dateWritten: null,
};

function dateBound(date: string): NameBound {
  return { ...noBound, date, dateValue: null };
}

function eventBound(id: string, name: string, eventDate: string): NameBound {
  return {
    eventId: id,
    eventName: name,
    eventDate,
    eventDateWritten: null,
    date: null,
    dateValue: null,
    dateWritten: null,
  };
}

describe("Other names for entities (integration)", () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let module: TestingModule;
  let authCookie: string;
  let csrfToken: string;
  let projectSlug: string;

  beforeAll(async () => {
    ({ app, prisma, module } = await createTestApp());
  });

  afterAll(async () => {
    await cleanDatabase(prisma);
    await app.close();
  });

  beforeEach(async () => {
    await cleanDatabase(prisma);
    const auth = await createAuthenticatedUser(prisma, module);
    authCookie = auth.cookie;
    csrfToken = auth.csrfToken;
    const res = await request(app.getHttpServer())
      .post("/v1/projects")
      .set("Cookie", authCookie)
      .set("x-csrf-token", csrfToken)
      .send({ name: "Galaxy", visibility: "PUBLIC" })
      .expect(201);
    projectSlug = res.body.slug;
  });

  function call(method: Method, path: string, body?: object) {
    const req = request(app.getHttpServer())
      [method](`/v1/projects/${projectSlug}${path}`)
      .set("Cookie", authCookie)
      .set("x-csrf-token", csrfToken);
    return body ? req.send(body) : req;
  }

  function publicGet(path: string) {
    return request(app.getHttpServer()).get(`/v1/worlds/${projectSlug}${path}`);
  }

  async function createCharacter(name: string, extra: object = {}) {
    const res = await call("post", "/entities", {
      type: "CHARACTER",
      name,
      ...extra,
    }).expect(201);
    return res.body as { id: string; slug: string; names: unknown[] };
  }

  async function createEvent(
    name: string,
    date: string,
    entitySlugs: string[] = [],
  ) {
    const res = await call("post", "/timeline", {
      name,
      date,
      sortOrder: 0,
      entitySlugs,
    }).expect(201);
    return res.body as { id: string };
  }

  async function namesOf(slug: string) {
    const res = await call("get", `/entities/${slug}`).expect(200);
    return res.body.names as unknown[];
  }

  /** Event name to the display name of `entityId` on it, for every event. */
  function displayNames(
    events: {
      name: string;
      entities: { entity: { id: string; displayName: string | null } }[];
    }[],
    entityId: string,
  ) {
    return Object.fromEntries(
      events.map((e) => [
        e.name,
        e.entities.find((l) => l.entity.id === entityId)?.entity.displayName,
      ]),
    );
  }

  // ── Writing names ───────────────────────────────────────────────────────

  describe("writing", () => {
    it("stores other names in order with their periods and secret flags", async () => {
      const fall = await createEvent("Fall of the Jedi", "0019-05-01");
      const anakin = await createCharacter("Anakin Skywalker", {
        names: [
          {
            name: "Darth Vader",
            start: { eventId: fall.id },
            end: { date: "0023-12-31" },
          },
          { name: "  Ani  ", secret: true },
        ],
      });

      const expected = [
        {
          id: expect.any(String),
          name: "Darth Vader",
          secret: false,
          start: eventBound(fall.id, "Fall of the Jedi", "0019-05-01"),
          end: dateBound("0023-12-31"),
        },
        {
          id: expect.any(String),
          name: "Ani",
          secret: true,
          start: null,
          end: null,
        },
      ];
      expect(anakin.names).toEqual(expected);
      expect(await namesOf(anakin.slug)).toEqual(expected);
    });

    it("replaces the names in the order sent, and removes them all with an empty list", async () => {
      const anakin = await createCharacter("Anakin Skywalker", {
        names: [{ name: "Darth Vader" }, { name: "Ani" }],
      });

      const reordered = await call("patch", `/entities/${anakin.slug}`, {
        names: [{ name: "Ani" }, { name: "Chosen One", secret: true }],
      }).expect(200);
      expect(reordered.body.names).toEqual([
        {
          id: expect.any(String),
          name: "Ani",
          secret: false,
          start: null,
          end: null,
        },
        {
          id: expect.any(String),
          name: "Chosen One",
          secret: true,
          start: null,
          end: null,
        },
      ]);

      await call("patch", `/entities/${anakin.slug}`, { names: [] }).expect(
        200,
      );
      expect(await namesOf(anakin.slug)).toEqual([]);
    });

    it("leaves the names alone when an update does not send them", async () => {
      const anakin = await createCharacter("Anakin Skywalker", {
        names: [{ name: "Darth Vader" }],
      });
      await call("patch", `/entities/${anakin.slug}`, {
        summary: "A Jedi",
      }).expect(200);
      expect(await namesOf(anakin.slug)).toEqual([
        {
          id: expect.any(String),
          name: "Darth Vader",
          secret: false,
          start: null,
          end: null,
        },
      ]);
    });

    it.each([
      {
        rule: "a name that repeats the main name",
        names: [{ name: "anakin  SKYWALKER" }],
        message: '"anakin  SKYWALKER" is already this entity\'s main name.',
      },
      {
        rule: "the same name twice, ignoring case",
        names: [{ name: "Vader" }, { name: "vader" }],
        message: '"vader" is listed twice. Each other name must be different.',
      },
      {
        rule: "a period that ends before it starts",
        names: [
          {
            name: "Darth Vader",
            start: { date: "0023-01-01" },
            end: { date: "0019-01-01" },
          },
        ],
        message: 'The period of "Darth Vader" ends before it starts.',
      },
      {
        rule: "an end given as both an event and a date",
        names: [
          {
            name: "Darth Vader",
            start: { eventId: "some-event", date: "0019-01-01" },
          },
        ],
        message:
          'The start of "Darth Vader" is either an event (eventId) or a date, not both.',
      },
      {
        rule: "a date that is not ISO in a standard-calendar world",
        names: [{ name: "Darth Vader", end: { date: "4 ABY" } }],
        message:
          'The end of "Darth Vader" needs an ISO date (YYYY-MM-DD), because this world uses the standard calendar.',
      },
      {
        rule: "an event from no world of this project",
        names: [{ name: "Darth Vader", start: { eventId: "missing" } }],
        message:
          'The start of "Darth Vader" names an event that is not in this world.',
      },
    ])(
      "rejects $rule and keeps the stored names",
      async ({ names, message }) => {
        const anakin = await createCharacter("Anakin Skywalker", {
          names: [{ name: "Ani" }],
        });
        const res = await call("patch", `/entities/${anakin.slug}`, {
          names,
        }).expect(400);
        expect(res.body.message).toBe(message);
        expect(await namesOf(anakin.slug)).toEqual([
          {
            id: expect.any(String),
            name: "Ani",
            secret: false,
            start: null,
            end: null,
          },
        ]);
      },
    );

    it("rejects a name with reference syntax in it", async () => {
      const res = await call("post", "/entities", {
        type: "CHARACTER",
        name: "Anakin Skywalker",
        names: [{ name: "Vader|Sith" }],
      }).expect(400);
      expect(res.body.message).toEqual([
        "names.0.name can't contain [[, ]], |, or line breaks, because references to it would break.",
      ]);
    });

    it("refuses to rename an entity to one of its other names unless the same change removes it", async () => {
      const anakin = await createCharacter("Anakin Skywalker", {
        names: [{ name: "Darth Vader" }],
      });

      const refused = await call("patch", `/entities/${anakin.slug}`, {
        name: "Darth Vader",
      }).expect(400);
      expect(refused.body.message).toBe(
        '"Darth Vader" is already one of this entity\'s other names. Remove it from the other names in the same change.',
      );

      const swapped = await call("patch", `/entities/${anakin.slug}`, {
        name: "Darth Vader",
        names: [{ name: "Anakin Skywalker" }],
      }).expect(200);
      expect(swapped.body).toMatchObject({
        name: "Darth Vader",
        slug: "darth-vader",
        names: [
          {
            id: expect.any(String),
            name: "Anakin Skywalker",
            secret: false,
            start: null,
            end: null,
          },
        ],
      });
    });

    it("lets two entities share an other name", async () => {
      await createCharacter("Anakin Skywalker", {
        names: [{ name: "The Chosen One" }],
      });
      const rey = await createCharacter("Rey", {
        names: [{ name: "The Chosen One" }],
      });
      expect(rey.names).toEqual([
        {
          id: expect.any(String),
          name: "The Chosen One",
          secret: false,
          start: null,
          end: null,
        },
      ]);
    });
  });

  // ── Finding entities by other names ─────────────────────────────────────

  describe("finding", () => {
    it("lists an entity whose other name contains the query", async () => {
      await createCharacter("Anakin Skywalker", {
        names: [{ name: "Darth Vader", secret: true }],
      });
      await createCharacter("Obi-Wan Kenobi");

      const res = await call("get", "/entities?q=vader").expect(200);
      expect(res.body.map((e: { name: string }) => e.name)).toEqual([
        "Anakin Skywalker",
      ]);
    });

    it("finds an entity by its other name in search and says which name matched", async () => {
      const anakin = await createCharacter("Anakin Skywalker", {
        names: [{ name: "Darth Vader" }],
      });

      const res = await call("get", "/search?q=vader").expect(200);
      expect(res.body).toEqual({
        query: "vader",
        results: [
          {
            kind: "entity",
            id: anakin.id,
            slug: "anakin-skywalker",
            name: "Anakin Skywalker",
            detail: "CHARACTER",
            itemType: null,
            matchedName: "Darth Vader",
            excerpt: null,
            marks: { matchedName: [[6, 11]] },
          },
        ],
        total: 1,
        counts: { character: 1 },
      });
    });

    it("resolves a reference written with an other name to the entity", async () => {
      const anakin = await createCharacter("Anakin Skywalker", {
        names: [{ name: "Darth Vader" }],
      });

      const res = await call(
        "get",
        "/references/resolve?target=Darth%20Vader&target=Character:darth%20vader",
      ).expect(200);
      const target = {
        model: "Entity",
        id: anakin.id,
        name: "Anakin Skywalker",
        slug: "anakin-skywalker",
        kind: "CHARACTER",
        itemTypeId: null,
        itemTypeSlug: null,
        itemTypeName: null,
        summary: null,
        imageUrl: null,
        imageCrop: null,
      };
      expect(res.body).toEqual({
        "Darth Vader": { status: "resolved", target },
        "Character:darth vader": { status: "resolved", target },
      });
    });

    it("reports a name shared by two entities as ambiguous", async () => {
      const anakin = await createCharacter("Anakin Skywalker", {
        names: [{ name: "The Chosen One" }],
      });
      const chosen = await call("post", "/entities", {
        type: "ORGANIZATION",
        name: "The Chosen One",
      }).expect(201);

      const res = await call(
        "get",
        "/references/resolve?target=The%20Chosen%20One",
      ).expect(200);
      const candidate = {
        itemTypeId: null,
        itemTypeSlug: null,
        itemTypeName: null,
        summary: null,
        imageUrl: null,
        imageCrop: null,
      };
      expect(res.body).toEqual({
        "The Chosen One": {
          status: "ambiguous",
          candidates: [
            {
              model: "Entity",
              id: anakin.id,
              name: "Anakin Skywalker",
              slug: "anakin-skywalker",
              kind: "CHARACTER",
              ...candidate,
            },
            {
              model: "Entity",
              id: chosen.body.id,
              name: "The Chosen One",
              // Anakin's other name already has the-chosen-one as its address.
              slug: "the-chosen-one-1",
              kind: "ORGANIZATION",
              ...candidate,
            },
          ],
        },
      });
    });

    it("lists text that links to an entity by an other name as a backlink", async () => {
      const anakin = await createCharacter("Anakin Skywalker", {
        names: [{ name: "Darth Vader" }],
      });
      const article = await call("post", "/lore", {
        title: "The Purge",
        content: "[[Darth Vader]] led the march on the temple.",
      }).expect(201);

      const res = await call(
        "get",
        `/references/backlinks?targetModel=Entity&targetId=${anakin.id}`,
      ).expect(200);
      expect(res.body).toEqual([
        {
          source: {
            model: "LoreArticle",
            id: article.body.id,
            title: "The Purge",
            slug: "the-purge",
            entityType: null,
            itemTypeSlug: null,
            parent: null,
          },
          mentions: [
            {
              field: "content",
              snippet: expect.stringContaining("Darth Vader"),
            },
          ],
        },
      ]);
    });
  });

  // ── Names on the timeline ───────────────────────────────────────────────

  describe("on the timeline", () => {
    async function vaderTimeline() {
      const anakin = await createCharacter("Anakin Skywalker");
      const slugs = [anakin.slug];
      const birth = await createEvent("Birth", "0001-01-01", slugs);
      const fall = await createEvent("Fall of the Jedi", "0019-05-01", slugs);
      const yavin = await createEvent("Battle of Yavin", "0019-09-01", slugs);
      const endor = await createEvent("Battle of Endor", "0023-03-01", slugs);
      const funeral = await createEvent("Funeral", "0023-03-02", slugs);
      await call("patch", `/entities/${anakin.slug}`, {
        names: [
          {
            name: "Darth Vader",
            start: { eventId: fall.id },
            end: { eventId: endor.id },
          },
        ],
      }).expect(200);
      return { anakin, birth, fall, yavin, endor, funeral };
    }

    it("labels a period's custom-calendar dates with the world's current side of year 0", async () => {
      await call("put", "/timeline-config", {
        timelineMode: "custom",
        timelineStart: -50,
        timelineEnd: 40,
        timelineLabelSuffix: " ABY",
        timelineBeforeZeroSuffix: " BBY",
      }).expect(200);
      const anakin = await createCharacter("Anakin Skywalker", {
        names: [
          {
            name: "Darth Vader",
            secret: true,
            start: { dateValue: 0 },
            end: { dateValue: 4 },
          },
        ],
      });
      await call("put", "/timeline-config", {
        timelineMode: "custom",
        timelineStart: -50,
        timelineEnd: 40,
        timelineLabelSuffix: " ABY",
        timelineBeforeZeroSuffix: " BBY",
        timelineZeroSide: "before",
      }).expect(200);

      expect(await namesOf(anakin.slug)).toEqual([
        {
          id: expect.any(String),
          name: "Darth Vader",
          secret: true,
          start: { ...noBound, date: "0 BBY", dateValue: 0 },
          end: { ...noBound, date: "4 ABY", dateValue: 4 },
        },
      ]);
    });

    it("labels a public period's custom-calendar dates on the wiki with the world's current side of year 0", async () => {
      await call("put", "/timeline-config", {
        timelineMode: "custom",
        timelineStart: -50,
        timelineEnd: 40,
        timelineLabelSuffix: " ABY",
        timelineBeforeZeroSuffix: " BBY",
      }).expect(200);
      const anakin = await createCharacter("Anakin Skywalker", {
        names: [{ name: "Darth Vader", start: { dateValue: 0 } }],
      });
      await call("put", "/timeline-config", {
        timelineMode: "custom",
        timelineStart: -50,
        timelineEnd: 40,
        timelineLabelSuffix: " ABY",
        timelineBeforeZeroSuffix: " BBY",
        timelineZeroSide: "before",
      }).expect(200);

      const article = await publicGet(`/entities/${anakin.slug}`).expect(200);
      expect(article.body.names).toEqual([
        {
          id: expect.any(String),
          name: "Darth Vader",
          start: { ...noBound, date: "0 BBY", dateValue: 0 },
          end: null,
        },
      ]);
    });

    it("gives each event the name that applies at its date, ends included", async () => {
      const { anakin } = await vaderTimeline();

      const res = await call("get", "/timeline").expect(200);
      expect(displayNames(res.body, anakin.id)).toEqual({
        Birth: null,
        "Fall of the Jedi": "Darth Vader",
        "Battle of Yavin": "Darth Vader",
        "Battle of Endor": "Darth Vader",
        Funeral: null,
      });
    });

    it("includes the display name on a single event", async () => {
      const { anakin, yavin } = await vaderTimeline();

      const res = await call("get", `/timeline/${yavin.id}`).expect(200);
      expect(res.body.entities).toEqual([
        {
          timelineEventId: yavin.id,
          entityId: anakin.id,
          role: null,
          entity: {
            id: anakin.id,
            name: "Anakin Skywalker",
            slug: "anakin-skywalker",
            type: "CHARACTER",
            displayName: "Darth Vader",
            // No birth status, so no age.
            age: null,
          },
        },
      ]);
    });

    it("applies a period with an open end from its start onwards", async () => {
      const anakin = await createCharacter("Anakin Skywalker", {
        names: [{ name: "Force Ghost", start: { date: "0023-03-02" } }],
      });
      await createEvent("Battle of Endor", "0023-03-01", [anakin.slug]);
      await createEvent("Ewok Feast", "0023-03-02", [anakin.slug]);
      await createEvent("Starkiller", "0057-01-01", [anakin.slug]);

      const res = await call("get", "/timeline").expect(200);
      expect(displayNames(res.body, anakin.id)).toEqual({
        "Battle of Endor": null,
        "Ewok Feast": "Force Ghost",
        Starkiller: "Force Ghost",
      });
    });

    it("shows the same display names on the public timeline", async () => {
      const { anakin } = await vaderTimeline();

      const res = await publicGet("/timeline").expect(200);
      expect(displayNames(res.body, anakin.id)).toEqual({
        Birth: null,
        "Fall of the Jedi": "Darth Vader",
        "Battle of Yavin": "Darth Vader",
        "Battle of Endor": "Darth Vader",
        Funeral: null,
      });
    });

    it("keeps a period in place when its start event is deleted, and relinks the event when the delete is undone", async () => {
      const { anakin, fall } = await vaderTimeline();

      await call("delete", `/timeline/${fall.id}`).expect(204);
      const afterDelete = (await namesOf(anakin.slug)) as {
        start: NameBound;
      }[];
      expect(afterDelete[0]!.start).toEqual(dateBound("0019-05-01"));
      const timeline = await call("get", "/timeline").expect(200);
      expect(displayNames(timeline.body, anakin.id)).toEqual({
        Birth: null,
        "Battle of Yavin": "Darth Vader",
        "Battle of Endor": "Darth Vader",
        Funeral: null,
      });

      const history = await call(
        "get",
        `/history?targetModel=TimelineEvent&targetId=${fall.id}`,
      ).expect(200);
      await call("post", `/history/${history.body.entries[0].id}/undo`).expect(
        200,
      );
      const afterUndo = (await namesOf(anakin.slug)) as { start: NameBound }[];
      expect(afterUndo[0]!.start).toEqual(
        eventBound(fall.id, "Fall of the Jedi", "0019-05-01"),
      );
    });
  });

  describe("undo around a deleted period event", () => {
    async function undoLatest(model: string, targetId: string) {
      const history = await call(
        "get",
        `/history?targetModel=${model}&targetId=${targetId}`,
      ).expect(200);
      await call("post", `/history/${history.body.entries[0].id}/undo`).expect(
        200,
      );
    }

    async function vaderFromFall(extra: object = {}) {
      const fall = await createEvent("Fall of the Jedi", "0019-05-01");
      const anakin = await createCharacter("Anakin Skywalker", {
        names: [{ name: "Darth Vader", start: { eventId: fall.id } }],
        ...extra,
      });
      return { anakin, fall };
    }

    const vaderFrom = (start: NameBound) => [
      {
        id: expect.any(String),
        name: "Darth Vader",
        secret: false,
        start,
        end: null,
      },
    ];
    const fallBound = (id: string) =>
      eventBound(id, "Fall of the Jedi", "0019-05-01");

    it("keeps a name's id when the names are saved again", async () => {
      const { anakin, fall } = await vaderFromFall();
      const [before] = (await namesOf(anakin.slug)) as { id: string }[];

      const res = await call("patch", `/entities/${anakin.slug}`, {
        names: [{ name: "Darth Vader", start: { eventId: fall.id } }],
      }).expect(200);

      expect(res.body.names[0].id).toBe(before!.id);
    });

    it("links the event again when its delete is undone after the names were saved again", async () => {
      const { anakin, fall } = await vaderFromFall();
      await call("delete", `/timeline/${fall.id}`).expect(204);
      await call("patch", `/entities/${anakin.slug}`, {
        names: [{ name: "Darth Vader", start: { date: "0019-05-01" } }],
      }).expect(200);

      await undoLatest("TimelineEvent", fall.id);

      expect(await namesOf(anakin.slug)).toEqual(vaderFrom(fallBound(fall.id)));
    });

    it("undoes an edit that did not touch the names although a period event is gone", async () => {
      const { anakin, fall } = await vaderFromFall({ summary: "A Jedi." });
      await call("patch", `/entities/${anakin.slug}`, {
        summary: "A Sith.",
      }).expect(200);
      await call("delete", `/timeline/${fall.id}`).expect(204);

      await undoLatest("Entity", anakin.id);

      const res = await call("get", `/entities/${anakin.slug}`).expect(200);
      expect(res.body.summary).toBe("A Jedi.");
      expect(res.body.names).toEqual(vaderFrom(dateBound("0019-05-01")));
    });

    it("restores a deleted entity's name with the period event's date when the event is gone", async () => {
      const { anakin, fall } = await vaderFromFall();
      await call("delete", `/entities/${anakin.slug}`).expect(204);
      await call("delete", `/timeline/${fall.id}`).expect(204);

      await undoLatest("Entity", anakin.id);

      expect(await namesOf(anakin.slug)).toEqual(
        vaderFrom(dateBound("0019-05-01")),
      );
    });

    it("links a restored entity's name to its event again when the event's delete was undone first", async () => {
      const { anakin, fall } = await vaderFromFall();
      await call("delete", `/timeline/${fall.id}`).expect(204);
      await call("delete", `/entities/${anakin.slug}`).expect(204);
      await undoLatest("TimelineEvent", fall.id);

      await undoLatest("Entity", anakin.id);

      expect(await namesOf(anakin.slug)).toEqual(vaderFrom(fallBound(fall.id)));
    });

    /** A Fall event with a numeric position, and Vader starting at it. */
    async function vaderFromPlacedFall(date: string) {
      const fall = await call("post", "/timeline", {
        name: "Fall of the Jedi",
        date,
        dateValue: 19,
      }).expect(201);
      const anakin = await createCharacter("Anakin Skywalker", {
        names: [{ name: "Darth Vader", start: { eventId: fall.body.id } }],
      });
      return { anakin, fallId: fall.body.id as string };
    }

    async function namedStart(slug: string) {
      return ((await namesOf(slug)) as { name: string; start: NameBound }[])
        .filter((n) => n.name === "Darth Vader")
        .map((n) => n.start);
    }

    it("links the event again after the names were saved with its value in a custom calendar", async () => {
      await call("put", "/timeline-config", {
        timelineMode: "custom",
        timelineStart: -50,
        timelineEnd: 40,
        timelineLabelSuffix: " ABY",
      }).expect(200);
      const { anakin, fallId } = await vaderFromPlacedFall("The Fall");
      await call("delete", `/timeline/${fallId}`).expect(204);
      await call("patch", `/entities/${anakin.slug}`, {
        names: [
          { name: "Darth Vader", start: { dateValue: 19 } },
          { name: "Lord Vader" },
        ],
      }).expect(200);

      await undoLatest("TimelineEvent", fallId);

      expect(await namedStart(anakin.slug)).toEqual([
        {
          eventId: fallId,
          eventName: "Fall of the Jedi",
          eventDate: "The Fall",
          eventDateWritten: null,
          date: null,
          dateValue: null,
          dateWritten: null,
        },
      ]);
    });

    it("links the event again after the names were saved with its date in a standard calendar", async () => {
      const { anakin, fallId } = await vaderFromPlacedFall("0019-05-01");
      await call("delete", `/timeline/${fallId}`).expect(204);
      await call("patch", `/entities/${anakin.slug}`, {
        names: [
          { name: "Darth Vader", start: { date: "0019-05-01" } },
          { name: "Lord Vader" },
        ],
      }).expect(200);

      await undoLatest("TimelineEvent", fallId);

      expect(await namedStart(anakin.slug)).toEqual([
        eventBound(fallId, "Fall of the Jedi", "0019-05-01"),
      ]);
    });

    it("keeps a name the author set to its event's date without the event when a later edit is undone", async () => {
      const { anakin, fall } = await vaderFromFall();
      await call("delete", `/timeline/${fall.id}`).expect(204);
      await undoLatest("TimelineEvent", fall.id);
      await call("patch", `/entities/${anakin.slug}`, {
        names: [{ name: "Darth Vader", start: { date: "0019-05-01" } }],
      }).expect(200);
      await call("patch", `/entities/${anakin.slug}`, {
        names: [
          { name: "Darth Vader", start: { date: "0019-05-01" } },
          { name: "Lord Vader" },
        ],
      }).expect(200);

      await undoLatest("Entity", anakin.id);

      expect(await namesOf(anakin.slug)).toEqual(
        vaderFrom(dateBound("0019-05-01")),
      );
    });

    it("keeps a renamed name's place on the event when the event's delete is undone", async () => {
      const { anakin, fall } = await vaderFromFall();
      await call("delete", `/timeline/${fall.id}`).expect(204);
      const [vader] = (await namesOf(anakin.slug)) as { id: string }[];
      await call("patch", `/entities/${anakin.slug}`, {
        names: [
          { id: vader!.id, name: "Lord Vader", start: { date: "0019-05-01" } },
        ],
      }).expect(200);

      await undoLatest("TimelineEvent", fall.id);

      expect(await namesOf(anakin.slug)).toEqual([
        {
          id: vader!.id,
          name: "Lord Vader",
          secret: false,
          start: fallBound(fall.id),
          end: null,
        },
      ]);
    });

    it("links a period's end to its event again when the delete is undone after the names were saved", async () => {
      const endor = await createEvent("Battle of Endor", "0023-03-01");
      const anakin = await createCharacter("Anakin Skywalker", {
        names: [
          {
            name: "Darth Vader",
            start: { date: "0019-05-01" },
            end: { eventId: endor.id },
          },
        ],
      });
      await call("delete", `/timeline/${endor.id}`).expect(204);
      await call("patch", `/entities/${anakin.slug}`, {
        names: [
          {
            name: "Darth Vader",
            start: { date: "0019-05-01" },
            end: { date: "0023-03-01" },
          },
        ],
      }).expect(200);

      await undoLatest("TimelineEvent", endor.id);

      expect(await namesOf(anakin.slug)).toEqual([
        {
          id: expect.any(String),
          name: "Darth Vader",
          secret: false,
          start: dateBound("0019-05-01"),
          end: eventBound(endor.id, "Battle of Endor", "0023-03-01"),
        },
      ]);
    });

    it("leaves a period start that was moved or opened in a custom calendar when the delete is undone", async () => {
      await call("put", "/timeline-config", {
        timelineMode: "custom",
        timelineStart: -50,
        timelineEnd: 40,
        timelineLabelSuffix: " ABY",
      }).expect(200);
      const { anakin, fallId } = await vaderFromPlacedFall("The Fall");
      await call("patch", `/entities/${anakin.slug}`, {
        names: [
          { name: "Darth Vader", start: { eventId: fallId } },
          { name: "Lord Vader", start: { eventId: fallId } },
        ],
      }).expect(200);
      await call("delete", `/timeline/${fallId}`).expect(204);
      await call("patch", `/entities/${anakin.slug}`, {
        names: [
          { name: "Darth Vader", start: { dateValue: 20 } },
          { name: "Lord Vader", start: null },
        ],
      }).expect(200);

      await undoLatest("TimelineEvent", fallId);

      const names = (await namesOf(anakin.slug)) as {
        name: string;
        start: NameBound | null;
      }[];
      expect(names.map(({ name, start }) => ({ name, start }))).toEqual([
        {
          name: "Darth Vader",
          start: { ...noBound, date: "20 ABY", dateValue: 20 },
        },
        { name: "Lord Vader", start: null },
      ]);
    });

    it("leaves a period end that was moved or opened in a custom calendar when the delete is undone", async () => {
      await call("put", "/timeline-config", {
        timelineMode: "custom",
        timelineStart: -50,
        timelineEnd: 40,
        timelineLabelSuffix: " ABY",
      }).expect(200);
      const endor = await call("post", "/timeline", {
        name: "Battle of Endor",
        date: "Endor",
        dateValue: 23,
      }).expect(201);
      const endorId = endor.body.id as string;
      const anakin = await createCharacter("Anakin Skywalker", {
        names: [
          { name: "Darth Vader", end: { eventId: endorId } },
          { name: "Lord Vader", end: { eventId: endorId } },
        ],
      });
      await call("delete", `/timeline/${endorId}`).expect(204);
      await call("patch", `/entities/${anakin.slug}`, {
        names: [
          { name: "Darth Vader", end: { dateValue: 24 } },
          { name: "Lord Vader", end: null },
        ],
      }).expect(200);

      await undoLatest("TimelineEvent", endorId);

      const names = (await namesOf(anakin.slug)) as {
        name: string;
        end: NameBound | null;
      }[];
      expect(names.map(({ name, end }) => ({ name, end }))).toEqual([
        {
          name: "Darth Vader",
          end: { ...noBound, date: "24 ABY", dateValue: 24 },
        },
        { name: "Lord Vader", end: null },
      ]);
    });

    it("rejects two names sent with the same id, naming the name that id belongs to", async () => {
      const anakin = await createCharacter("Anakin Skywalker", {
        names: [{ name: "Darth Vader" }],
      });
      const [vader] = (await namesOf(anakin.slug)) as { id: string }[];

      const res = await call("patch", `/entities/${anakin.slug}`, {
        names: [
          { id: vader!.id, name: "Lord Vader" },
          { id: vader!.id, name: "Ani" },
        ],
      }).expect(400);

      expect(res.body.message).toBe('Two names share the id of "Darth Vader".');
    });

    it("clears a marker left on a linked bound when the name is next saved", async () => {
      const { anakin, fall } = await vaderFromFall();
      await call("delete", `/timeline/${fall.id}`).expect(204);
      await undoLatest("TimelineEvent", fall.id);
      // A 0.7.0 undo relinked bounds without clearing their marker.
      await prisma.entityName.updateMany({
        where: { entityId: anakin.id },
        data: { startDetachedEventId: fall.id },
      });

      await call("patch", `/entities/${anakin.slug}`, {
        names: [{ name: "Darth Vader", start: { date: "0019-05-01" } }],
      }).expect(200);

      expect(
        await prisma.entityName.findMany({
          where: { entityId: anakin.id },
          select: { startEventId: true, startDetachedEventId: true },
        }),
      ).toEqual([{ startEventId: null, startDetachedEventId: null }]);
    });

    it("keeps a start date typed after the event was deleted when the delete is undone", async () => {
      const { anakin, fall } = await vaderFromFall();
      await call("delete", `/timeline/${fall.id}`).expect(204);
      await call("patch", `/entities/${anakin.slug}`, {
        names: [{ name: "Darth Vader", start: { date: "0020-01-01" } }],
      }).expect(200);

      await undoLatest("TimelineEvent", fall.id);

      expect(await namesOf(anakin.slug)).toEqual(
        vaderFrom(dateBound("0020-01-01")),
      );
    });

    it("keeps a name moved off its event when a later edit is undone", async () => {
      const { anakin, fall } = await vaderFromFall();
      await call("delete", `/timeline/${fall.id}`).expect(204);
      await undoLatest("TimelineEvent", fall.id);
      await call("patch", `/entities/${anakin.slug}`, {
        names: [{ name: "Darth Vader", start: { date: "0020-01-01" } }],
      }).expect(200);
      await call("patch", `/entities/${anakin.slug}`, {
        names: [
          { name: "Darth Vader", start: { date: "0020-01-01" } },
          { name: "Lord Vader" },
        ],
      }).expect(200);

      await undoLatest("Entity", anakin.id);

      expect(await namesOf(anakin.slug)).toEqual(
        vaderFrom(dateBound("0020-01-01")),
      );
    });

    it("gives a name restored from history recorded before slugs were stored its address again", async () => {
      const { anakin } = await vaderFromFall();
      await call("delete", `/entities/${anakin.slug}`).expect(204);
      // History recorded before this release has no slug on name rows.
      const entry = await prisma.ledgerEntry.findFirstOrThrow({
        where: { targetId: anakin.id, operation: "DELETE" },
      });
      const restore = entry.restoreData as Prisma.JsonObject;
      const rows = restore.rows as Prisma.JsonObject;
      for (const row of rows.entityName as Prisma.JsonObject[]) {
        delete row.slug;
      }
      await prisma.ledgerEntry.update({
        where: { id: entry.id },
        data: { restoreData: restore },
      });

      await undoLatest("Entity", anakin.id);

      const res = await call("get", "/entities/darth-vader").expect(200);
      expect(res.body.slug).toBe(anakin.slug);
      expect(
        await prisma.entityName.findMany({
          where: { entityId: anakin.id },
          select: { name: true, slug: true },
        }),
      ).toEqual([{ name: "Darth Vader", slug: "darth-vader" }]);
    });
  });

  // ── Secret names and the public wiki ────────────────────────────────────

  describe("secret names on the public wiki", () => {
    it("never appears in any public response", async () => {
      const anakin = await createCharacter("Anakin Skywalker", {
        summary: "A Jedi Knight.",
        names: [
          { name: "Darth Vader", secret: true, start: { date: "0019-01-01" } },
          { name: "Hero with No Fear" },
        ],
      });
      await createEvent("Battle of Yavin", "0019-09-01", [anakin.slug]);
      const obiwan = await createCharacter("Obi-Wan Kenobi");
      await call("post", "/relationships", {
        sourceEntitySlug: anakin.slug,
        targetEntitySlug: obiwan.slug,
        label: "apprentice of",
        targetLabel: "master of",
      }).expect(201);

      const responses = await Promise.all(
        [
          "",
          "/search-index",
          "/entities",
          `/entities/${anakin.slug}`,
          "/relationships",
          "/timeline",
          `/references/backlinks?targetModel=Entity&targetId=${anakin.id}`,
          "/references/resolve?target=Anakin%20Skywalker",
        ].map((path) => publicGet(path).expect(200)),
      );
      for (const res of responses) {
        expect(res.text).not.toContain("Darth Vader");
      }

      const article = await publicGet(`/entities/${anakin.slug}`).expect(200);
      expect(article.body.names).toEqual([
        {
          id: expect.any(String),
          name: "Hero with No Fear",
          start: null,
          end: null,
        },
      ]);
      const index = await publicGet("/search-index").expect(200);
      expect(
        index.body.find((e: { id: string }) => e.id === anakin.id).otherNames,
      ).toEqual(["Hero with No Fear"]);
    });

    it("leaves a secret name unresolved for the public and resolved for the owner", async () => {
      const anakin = await createCharacter("Anakin Skywalker", {
        names: [{ name: "Darth Vader", secret: true }],
      });
      const target = "/references/resolve?target=Darth%20Vader";

      const owner = await call("get", target).expect(200);
      expect(owner.body["Darth Vader"]).toEqual({
        status: "resolved",
        target: expect.objectContaining({ id: anakin.id }),
      });
      const visitor = await publicGet(target).expect(200);
      expect(visitor.body).toEqual({ "Darth Vader": { status: "unresolved" } });
    });

    it("keeps text that links by a secret name out of public backlinks", async () => {
      const anakin = await createCharacter("Anakin Skywalker", {
        names: [{ name: "Darth Vader", secret: true }],
      });
      await call("post", "/lore", {
        title: "The Purge",
        content: "[[Darth Vader]] led the march on the temple.",
      }).expect(201);
      const path = `/references/backlinks?targetModel=Entity&targetId=${anakin.id}`;

      const owner = await call("get", path).expect(200);
      expect(
        owner.body.map((b: { source: { title: string } }) => b.source.title),
      ).toEqual(["The Purge"]);
      const visitor = await publicGet(path).expect(200);
      expect(visitor.body).toEqual([]);
    });

    it("uses a secret period name on the owner's timeline but not the public one", async () => {
      const anakin = await createCharacter("Anakin Skywalker", {
        names: [
          { name: "Darth Vader", secret: true, start: { date: "0019-01-01" } },
          { name: "Lord Vader", start: { date: "0019-01-01" } },
        ],
      });
      await createEvent("Battle of Yavin", "0019-09-01", [anakin.slug]);

      const owner = await call("get", "/timeline").expect(200);
      expect(displayNames(owner.body, anakin.id)).toEqual({
        "Battle of Yavin": "Darth Vader",
      });
      const visitor = await publicGet("/timeline").expect(200);
      expect(displayNames(visitor.body, anakin.id)).toEqual({
        "Battle of Yavin": "Lord Vader",
      });
    });
  });

  // ── History and undo ────────────────────────────────────────────────────

  describe("history", () => {
    async function latestEntry(targetId: string) {
      const res = await call(
        "get",
        `/history?targetModel=Entity&targetId=${targetId}`,
      ).expect(200);
      return res.body.entries[0] as {
        id: string;
        changes: unknown[];
      };
    }

    it("records a change to the other names and restores them when it is undone", async () => {
      const anakin = await createCharacter("Anakin Skywalker", {
        names: [{ name: "Darth Vader", start: { date: "0019-01-01" } }],
      });
      await call("patch", `/entities/${anakin.slug}`, {
        names: [{ name: "Ani", secret: true }, { name: "Darth Vader" }],
      }).expect(200);

      const entry = await latestEntry(anakin.id);
      expect(entry.changes).toEqual([
        {
          kind: "list",
          field: "names",
          label: "Other names",
          summary: expect.any(String),
          added: ["1. Ani (secret)", "2. Darth Vader"],
          removed: ["1. Darth Vader (from 0019-01-01)"],
        },
      ]);

      await call("post", `/history/${entry.id}/undo`).expect(200);
      expect(await namesOf(anakin.slug)).toEqual([
        {
          id: expect.any(String),
          name: "Darth Vader",
          secret: false,
          start: dateBound("0019-01-01"),
          end: null,
        },
      ]);
    });

    it("restores an entity's other names when its deletion is undone", async () => {
      const anakin = await createCharacter("Anakin Skywalker", {
        names: [{ name: "Darth Vader", secret: true }],
      });
      await call("delete", `/entities/${anakin.slug}`).expect(204);

      const entry = await latestEntry(anakin.id);
      await call("post", `/history/${entry.id}/undo`).expect(200);
      expect(await namesOf(anakin.slug)).toEqual([
        {
          id: expect.any(String),
          name: "Darth Vader",
          secret: true,
          start: null,
          end: null,
        },
      ]);
    });
  });
});
