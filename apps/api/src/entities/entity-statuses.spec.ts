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

type Method = "get" | "post" | "patch" | "put" | "delete";

function change(
  status: string,
  event: { id: string; name: string; date: string },
  secret = false,
) {
  return {
    id: expect.any(String),
    status,
    secret,
    eventId: event.id,
    eventName: event.name,
    eventDate: event.date,
    eventDateWritten: null,
    needsEvent: false,
  };
}

describe("Entity status changes (integration)", () => {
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

  async function createEntity(
    name: string,
    extra: object = {},
    type = "CHARACTER",
  ) {
    const res = await call("post", "/entities", {
      type,
      name,
      ...extra,
    }).expect(201);
    return res.body as { id: string; slug: string; statuses: unknown[] };
  }

  async function createEvent(name: string, date: string, more: object = {}) {
    const res = await call("post", "/timeline", {
      name,
      date,
      sortOrder: 0,
      ...more,
    }).expect(201);
    return { id: res.body.id as string, name, date };
  }

  async function statusesOf(slug: string) {
    const res = await call("get", `/entities/${slug}`).expect(200);
    return res.body.statuses as unknown[];
  }

  // ── Writing ─────────────────────────────────────────────────────────────

  describe("writing", () => {
    it("returns status changes in the order of their events' dates, whatever order they were sent in", async () => {
      const birth = await createEvent("Birth", "0001-01-01");
      const fall = await createEvent("Fall of the Jedi", "0019-05-01");
      const endor = await createEvent("Battle of Endor", "0023-03-01");

      const anakin = await createEntity("Anakin Skywalker", {
        statuses: [
          { status: "Deceased", eventId: endor.id },
          { status: "Alive", eventId: birth.id },
          { status: "Sith Lord", eventId: fall.id, secret: true },
        ],
      });

      const expected = [
        change("Alive", birth),
        change("Sith Lord", fall, true),
        change("Deceased", endor),
      ];
      expect(anakin.statuses).toEqual(expected);
      expect(await statusesOf(anakin.slug)).toEqual(expected);
    });

    it("keeps changes at the same event in the order they were sent", async () => {
      const order66 = await createEvent("Order 66", "0019-05-01");

      const jedi = await createEntity(
        "Jedi Order",
        {
          statuses: [
            { status: "Purged", eventId: order66.id },
            { status: "Underground", eventId: order66.id },
          ],
        },
        "ORGANIZATION",
      );

      expect(jedi.statuses).toEqual([
        change("Purged", order66),
        change("Underground", order66),
      ]);
    });

    it("reorders changes at the same event when an update sends them in a new order", async () => {
      const order66 = await createEvent("Order 66", "0019-05-01");
      const jedi = await createEntity(
        "Jedi Order",
        {
          statuses: [
            { status: "Purged", eventId: order66.id },
            { status: "Underground", eventId: order66.id },
          ],
        },
        "ORGANIZATION",
      );

      const res = await call("patch", `/entities/${jedi.slug}`, {
        statuses: [
          { status: "Underground", eventId: order66.id },
          { status: "Purged", eventId: order66.id },
        ],
      }).expect(200);

      const expected = [
        change("Underground", order66),
        change("Purged", order66),
      ];
      expect(res.body.statuses).toEqual(expected);
      expect(await statusesOf(jedi.slug)).toEqual(expected);
    });

    it("moves a status change when its event moves to another date", async () => {
      const birth = await createEvent("Birth", "0001-01-01");
      const exile = await createEvent("Exile", "0005-01-01");
      const ben = await createEntity("Ben Kenobi", {
        statuses: [
          { status: "Alive", eventId: birth.id },
          { status: "Missing", eventId: exile.id },
        ],
      });

      await call("patch", `/timeline/${exile.id}`, {
        date: "0000-06-01",
      }).expect(200);

      expect(await statusesOf(ben.slug)).toEqual([
        change("Missing", { ...exile, date: "0000-06-01" }),
        change("Alive", birth),
      ]);
    });

    it("stores a label typed with different case or spacing in the spelling the world already uses", async () => {
      const birth = await createEvent("Birth", "0001-01-01");
      const death = await createEvent("Death", "0050-01-01");
      await createEntity("Shmi Skywalker", {
        statuses: [{ status: "Held  Captive", eventId: birth.id }],
      });

      const luke = await createEntity("Luke Skywalker", {
        statuses: [
          { status: "  held captive ", eventId: birth.id },
          { status: "deceased", eventId: death.id },
        ],
      });

      expect(luke.statuses).toEqual([
        change("Held Captive", birth),
        change("Deceased", death),
      ]);
    });

    it("rejects a status change without an event", async () => {
      const res = await call("post", "/entities", {
        type: "CHARACTER",
        name: "Anakin Skywalker",
        statuses: [{ status: "Deceased" }],
      }).expect(400);

      expect(res.body.message).toBe(
        'The status "Deceased" needs a timeline event (eventId).',
      );
    });

    it("rejects an event from another world", async () => {
      const other = await request(app.getHttpServer())
        .post("/v1/projects")
        .set("Cookie", authCookie)
        .set("x-csrf-token", csrfToken)
        .send({ name: "Other" })
        .expect(201);
      const foreign = await request(app.getHttpServer())
        .post(`/v1/projects/${other.body.slug}/timeline`)
        .set("Cookie", authCookie)
        .set("x-csrf-token", csrfToken)
        .send({ name: "Elsewhere", date: "0001-01-01", sortOrder: 0 })
        .expect(201);

      const res = await call("post", "/entities", {
        type: "CHARACTER",
        name: "Anakin Skywalker",
        statuses: [{ status: "Alive", eventId: foreign.body.id }],
      }).expect(400);

      expect(res.body.message).toBe(
        'The status "Alive" names an event that is not in this world.',
      );
    });

    it("rejects the same status twice at one event", async () => {
      const birth = await createEvent("Birth", "0001-01-01");

      const res = await call("post", "/entities", {
        type: "CHARACTER",
        name: "Anakin Skywalker",
        statuses: [
          { status: "Alive", eventId: birth.id },
          { status: "alive", eventId: birth.id },
        ],
      }).expect(400);

      expect(res.body.message).toBe(
        '"Alive" is listed twice at the event "Birth". Remove one of them.',
      );
    });

    it("replaces the changes on update, keeps them when an update leaves them out, and removes them with an empty list", async () => {
      const birth = await createEvent("Birth", "0001-01-01");
      const death = await createEvent("Death", "0050-01-01");
      const anakin = await createEntity("Anakin Skywalker", {
        statuses: [{ status: "Alive", eventId: birth.id }],
      });

      const replaced = await call("patch", `/entities/${anakin.slug}`, {
        statuses: [{ status: "Deceased", eventId: death.id }],
      }).expect(200);
      expect(replaced.body.statuses).toEqual([change("Deceased", death)]);

      await call("patch", `/entities/${anakin.slug}`, {
        summary: "A Jedi Knight.",
      }).expect(200);
      expect(await statusesOf(anakin.slug)).toEqual([
        change("Deceased", death),
      ]);

      await call("patch", `/entities/${anakin.slug}`, {
        statuses: [],
      }).expect(200);
      expect(await statusesOf(anakin.slug)).toEqual([]);
    });

    it("writes dates in the world's custom calendar labels", async () => {
      await call("put", "/timeline-config", {
        timelineMode: "custom",
        timelineStart: -50,
        timelineEnd: 40,
        timelineLabelSuffix: " ABY",
        timelineBeforeZeroSuffix: " BBY",
      }).expect(200);
      const birth = await createEvent("Birth of Anakin", "41 BBY", {
        dateValue: -41,
      });
      const endor = await createEvent("Battle of Endor", "4 ABY", {
        dateValue: 4,
      });

      const anakin = await createEntity("Anakin Skywalker", {
        statuses: [
          { status: "Deceased", eventId: endor.id },
          { status: "Alive", eventId: birth.id },
        ],
      });

      expect(anakin.statuses).toEqual([
        change("Alive", { ...birth, date: "41 BBY" }),
        change("Deceased", { ...endor, date: "4 ABY" }),
      ]);
    });

    it("writes a status at year 0 on the side of zero the world chose", async () => {
      await call("put", "/timeline-config", {
        timelineMode: "custom",
        timelineStart: -50,
        timelineEnd: 40,
        timelineLabelSuffix: " ABY",
        timelineBeforeZeroSuffix: " BBY",
        timelineZeroSide: "before",
      }).expect(200);
      const yavin = await createEvent("Battle of Yavin", "0 BBY", {
        dateValue: 0,
      });

      const luke = await createEntity("Luke Skywalker", {
        statuses: [{ status: "Rebel pilot", eventId: yavin.id }],
      });

      expect(luke.statuses).toEqual([
        change("Rebel pilot", { ...yavin, date: "0 BBY" }),
      ]);
    });

    it("keeps accepting the deprecated status field", async () => {
      const anakin = await createEntity("Anakin Skywalker", {
        character: { status: "deceased" },
      });

      const res = await call("get", `/entities/${anakin.slug}`).expect(200);
      expect(res.body.character.status).toBe("deceased");
      expect(res.body.statuses).toEqual([]);
    });
  });

  // ── Label suggestions ───────────────────────────────────────────────────

  describe("label suggestions", () => {
    it("suggests the world's labels alphabetically, then the defaults it has not used", async () => {
      const birth = await createEvent("Birth", "0001-01-01");
      await createEntity("Anakin Skywalker", {
        statuses: [
          { status: "Sith Lord", eventId: birth.id, secret: true },
          { status: "alive", eventId: birth.id },
        ],
      });

      const res = await call("get", "/status-labels").expect(200);

      expect(res.body).toEqual([
        "Alive",
        "Sith Lord",
        "Deceased",
        "Missing",
        "Imprisoned",
        "Founded",
        "Dissolved",
      ]);
    });
  });

  // ── Deleted events ──────────────────────────────────────────────────────

  describe("when an event is deleted", () => {
    async function anakinWithDeath() {
      const birth = await createEvent("Birth", "0001-01-01");
      const death = await createEvent("Battle of Endor", "0023-03-01");
      const anakin = await createEntity("Anakin Skywalker", {
        statuses: [
          { status: "Alive", eventId: birth.id },
          { status: "Deceased", eventId: death.id },
        ],
      });
      await call("delete", `/timeline/${death.id}`).expect(204);
      return { anakin, birth, death };
    }

    const orphaned = {
      id: expect.any(String),
      status: "Deceased",
      secret: false,
      eventId: null,
      eventName: null,
      eventDate: "0023-03-01",
      eventDateWritten: null,
      needsEvent: true,
    };

    it("keeps the change at the event's date and flags it as needing a new event", async () => {
      const { anakin, birth } = await anakinWithDeath();

      expect(await statusesOf(anakin.slug)).toEqual([
        change("Alive", birth),
        orphaned,
      ]);
    });

    it("keeps a change that needs an event when it is sent back by id", async () => {
      const { anakin, birth } = await anakinWithDeath();
      const [, deceased] = (await statusesOf(anakin.slug)) as {
        id: string;
      }[];

      const res = await call("patch", `/entities/${anakin.slug}`, {
        statuses: [
          { status: "Alive", eventId: birth.id },
          { status: "Deceased", id: deceased!.id },
        ],
      }).expect(200);

      expect(res.body.statuses).toEqual([change("Alive", birth), orphaned]);
    });

    it("links the change to a new event when one is given", async () => {
      const { anakin, birth } = await anakinWithDeath();
      const funeral = await createEvent("Funeral", "0023-03-02");

      const res = await call("patch", `/entities/${anakin.slug}`, {
        statuses: [
          { status: "Alive", eventId: birth.id },
          { status: "Deceased", eventId: funeral.id },
        ],
      }).expect(200);

      expect(res.body.statuses).toEqual([
        change("Alive", birth),
        change("Deceased", funeral),
      ]);
    });

    it("links the event again when the delete is undone", async () => {
      const { anakin, birth, death } = await anakinWithDeath();

      const history = await call(
        "get",
        `/history?targetModel=TimelineEvent&targetId=${death.id}`,
      ).expect(200);
      await call("post", `/history/${history.body.entries[0].id}/undo`).expect(
        200,
      );

      expect(await statusesOf(anakin.slug)).toEqual([
        change("Alive", birth),
        change("Deceased", death),
      ]);
    });
  });

  describe("saving again after an event is deleted", () => {
    async function anakinWithDeath() {
      const birth = await createEvent("Birth", "0001-01-01");
      const death = await createEvent("Battle of Endor", "0023-03-01");
      const anakin = await createEntity("Anakin Skywalker", {
        statuses: [
          { status: "Alive", eventId: birth.id },
          { status: "Deceased", eventId: death.id },
        ],
      });
      return { anakin, birth, death };
    }

    async function undoLatest(model: string, targetId: string) {
      const history = await call(
        "get",
        `/history?targetModel=${model}&targetId=${targetId}`,
      ).expect(200);
      await call("post", `/history/${history.body.entries[0].id}/undo`).expect(
        200,
      );
    }

    it("keeps each change's id when the same changes are saved again", async () => {
      const { anakin, birth, death } = await anakinWithDeath();
      const before = (await statusesOf(anakin.slug)) as { id: string }[];

      const res = await call("patch", `/entities/${anakin.slug}`, {
        statuses: [
          { status: "Alive", eventId: birth.id, id: before[0]!.id },
          { status: "Deceased", eventId: death.id },
        ],
      }).expect(200);

      expect(res.body.statuses).toEqual([
        { ...change("Alive", birth), id: before[0]!.id },
        { ...change("Deceased", death), id: before[1]!.id },
      ]);
    });

    it("links the event again when its delete is undone after the changes were saved again", async () => {
      const { anakin, birth, death } = await anakinWithDeath();
      await call("delete", `/timeline/${death.id}`).expect(204);
      const [alive, deceased] = (await statusesOf(anakin.slug)) as {
        id: string;
      }[];
      await call("patch", `/entities/${anakin.slug}`, {
        statuses: [
          { status: "Alive", eventId: birth.id, id: alive!.id },
          { status: "Deceased", id: deceased!.id },
        ],
      }).expect(200);

      await undoLatest("TimelineEvent", death.id);

      expect(await statusesOf(anakin.slug)).toEqual([
        change("Alive", birth),
        change("Deceased", death),
      ]);
    });

    it("keeps a change at its event when it is sent by id without one after the event came back", async () => {
      const { anakin, birth, death } = await anakinWithDeath();
      await call("delete", `/timeline/${death.id}`).expect(204);
      const [, deceased] = (await statusesOf(anakin.slug)) as { id: string }[];
      await undoLatest("TimelineEvent", death.id);

      const res = await call("patch", `/entities/${anakin.slug}`, {
        statuses: [
          { status: "Alive", eventId: birth.id },
          { status: "Deceased", id: deceased!.id },
        ],
      }).expect(200);

      expect(res.body.statuses).toEqual([
        change("Alive", birth),
        { ...change("Deceased", death), id: deceased!.id },
      ]);
    });

    it("rejects two changes sent with the same id, naming the change that id belongs to", async () => {
      const { anakin, birth, death } = await anakinWithDeath();
      const [alive] = (await statusesOf(anakin.slug)) as { id: string }[];

      const res = await call("patch", `/entities/${anakin.slug}`, {
        statuses: [
          { id: alive!.id, status: "Born", eventId: birth.id },
          { id: alive!.id, status: "Deceased", eventId: death.id },
        ],
      }).expect(400);

      expect(res.body.message).toBe(
        'Two status changes share the id of "Alive".',
      );
    });

    it("rejects a change sent by an id that no longer exists, saying it was removed", async () => {
      const { anakin, birth } = await anakinWithDeath();

      const res = await call("patch", `/entities/${anakin.slug}`, {
        statuses: [
          { status: "Alive", eventId: birth.id },
          { status: "Deceased", id: "gone-status-id" },
        ],
      }).expect(400);

      expect(res.body.message).toBe(
        'The status change "Deceased" was removed or replaced since it was loaded. Reload the entity and try again.',
      );
    });
  });

  describe("undo after an event is deleted", () => {
    async function undoLatest(model: string, targetId: string) {
      const history = await call(
        "get",
        `/history?targetModel=${model}&targetId=${targetId}`,
      ).expect(200);
      await call("post", `/history/${history.body.entries[0].id}/undo`).expect(
        200,
      );
    }

    const orphanedDeceased = {
      id: expect.any(String),
      status: "Deceased",
      secret: false,
      eventId: null,
      eventName: null,
      eventDate: "0023-03-01",
      eventDateWritten: null,
      needsEvent: true,
    };

    it("undoes an edit that did not touch the status changes although one of their events is gone", async () => {
      const death = await createEvent("Battle of Endor", "0023-03-01");
      const anakin = await createEntity("Anakin Skywalker", {
        summary: "A Jedi Knight.",
        statuses: [{ status: "Deceased", eventId: death.id }],
      });
      await call("patch", `/entities/${anakin.slug}`, {
        summary: "A Sith Lord.",
      }).expect(200);
      await call("delete", `/timeline/${death.id}`).expect(204);

      await undoLatest("Entity", anakin.id);

      const res = await call("get", `/entities/${anakin.slug}`).expect(200);
      expect(res.body.summary).toBe("A Jedi Knight.");
      expect(res.body.statuses).toEqual([orphanedDeceased]);
    });

    it("restores a deleted entity's change as needing an event when its event is gone", async () => {
      const death = await createEvent("Battle of Endor", "0023-03-01");
      const anakin = await createEntity("Anakin Skywalker", {
        statuses: [{ status: "Deceased", eventId: death.id }],
      });
      await call("delete", `/entities/${anakin.slug}`).expect(204);
      await call("delete", `/timeline/${death.id}`).expect(204);

      await undoLatest("Entity", anakin.id);

      expect(await statusesOf(anakin.slug)).toEqual([orphanedDeceased]);
    });

    it("links a change to its event again when the event's delete is undone after the entity's", async () => {
      const death = await createEvent("Battle of Endor", "0023-03-01");
      const anakin = await createEntity("Anakin Skywalker", {
        statuses: [{ status: "Deceased", eventId: death.id }],
      });
      await call("delete", `/entities/${anakin.slug}`).expect(204);
      await call("delete", `/timeline/${death.id}`).expect(204);
      await undoLatest("Entity", anakin.id);

      await undoLatest("TimelineEvent", death.id);

      expect(await statusesOf(anakin.slug)).toEqual([
        change("Deceased", death),
      ]);
    });

    it("restores a deleted entity's change as needing an event when its event's creation was undone", async () => {
      const death = await createEvent("Battle of Endor", "0023-03-01");
      const anakin = await createEntity("Anakin Skywalker", {
        statuses: [{ status: "Deceased", eventId: death.id }],
      });
      await call("delete", `/entities/${anakin.slug}`).expect(204);
      await undoLatest("TimelineEvent", death.id);

      await undoLatest("Entity", anakin.id);

      expect(await statusesOf(anakin.slug)).toEqual([orphanedDeceased]);
    });

    it("links a restored entity's change to its event again when the event's delete was undone first", async () => {
      const death = await createEvent("Battle of Endor", "0023-03-01");
      const anakin = await createEntity("Anakin Skywalker", {
        statuses: [{ status: "Deceased", eventId: death.id }],
      });
      await call("delete", `/timeline/${death.id}`).expect(204);
      await call("delete", `/entities/${anakin.slug}`).expect(204);
      await undoLatest("TimelineEvent", death.id);

      await undoLatest("Entity", anakin.id);

      expect(await statusesOf(anakin.slug)).toEqual([
        change("Deceased", death),
      ]);
    });
  });

  // ── Timeline events ─────────────────────────────────────────────────────

  describe("on timeline events", () => {
    async function endorWithChanges() {
      const endor = await createEvent("Battle of Endor", "0023-03-01");
      const anakin = await createEntity("Anakin Skywalker", {
        statuses: [{ status: "Deceased", eventId: endor.id }],
      });
      const palpatine = await createEntity("Sheev Palpatine", {
        statuses: [
          { status: "Presumed Dead", eventId: endor.id, secret: true },
        ],
      });
      const entityRef = (e: { id: string; slug: string }, name: string) => ({
        id: e.id,
        name,
        slug: e.slug,
        type: "CHARACTER",
      });
      return {
        endor,
        anakin: entityRef(anakin, "Anakin Skywalker"),
        palpatine: entityRef(palpatine, "Sheev Palpatine"),
      };
    }

    it("lists every status change at the event for the owner, secret ones included", async () => {
      const { endor, anakin, palpatine } = await endorWithChanges();

      const res = await call("get", `/timeline/${endor.id}`).expect(200);

      expect(res.body.statusChanges).toEqual([
        {
          id: expect.any(String),
          status: "Deceased",
          secret: false,
          entity: anakin,
        },
        {
          id: expect.any(String),
          status: "Presumed Dead",
          secret: true,
          entity: palpatine,
        },
      ]);
    });

    it("lists only public status changes on the public timeline", async () => {
      const { anakin } = await endorWithChanges();

      const res = await publicGet("/timeline").expect(200);

      expect(res.body[0].statusChanges).toEqual([
        { id: expect.any(String), status: "Deceased", entity: anakin },
      ]);
    });
  });

  // ── Public wiki ─────────────────────────────────────────────────────────

  describe("on the public wiki", () => {
    it("serves public status changes in timeline order and nothing of the secret ones or the old status", async () => {
      const birth = await createEvent("Birth", "0001-01-01");
      const fall = await createEvent("Fall of the Jedi", "0019-05-01");
      const endor = await createEvent("Battle of Endor", "0023-03-01");
      const anakin = await createEntity("Anakin Skywalker", {
        character: { status: "unknown" },
        statuses: [
          { status: "Deceased", eventId: endor.id },
          { status: "Sith Apprentice", eventId: fall.id, secret: true },
          { status: "Alive", eventId: birth.id },
        ],
      });

      const article = await publicGet(`/entities/${anakin.slug}`).expect(200);
      expect(article.body.statuses).toEqual([
        {
          id: expect.any(String),
          status: "Alive",
          eventId: birth.id,
          eventName: "Birth",
          eventDate: "0001-01-01",
          eventDateWritten: null,
          needsEvent: false,
        },
        {
          id: expect.any(String),
          status: "Deceased",
          eventId: endor.id,
          eventName: "Battle of Endor",
          eventDate: "0023-03-01",
          eventDateWritten: null,
          needsEvent: false,
        },
      ]);
      expect(article.body.character).not.toHaveProperty("status");

      const responses = await Promise.all(
        ["", "/entities", `/entities/${anakin.slug}`, "/timeline"].map((path) =>
          publicGet(path).expect(200),
        ),
      );
      for (const res of responses) {
        expect(res.text).not.toContain("Sith Apprentice");
        expect(res.text).not.toContain('"status":"unknown"');
      }
    });
  });

  // ── History and undo ────────────────────────────────────────────────────

  describe("history", () => {
    async function latestEntry(targetId: string) {
      const res = await call(
        "get",
        `/history?targetModel=Entity&targetId=${targetId}`,
      ).expect(200);
      return res.body.entries[0] as { id: string; changes: unknown[] };
    }

    it("records a change to the status changes and restores them when it is undone", async () => {
      const birth = await createEvent("Birth", "0001-01-01");
      const endor = await createEvent("Battle of Endor", "0023-03-01");
      const anakin = await createEntity("Anakin Skywalker", {
        statuses: [{ status: "Alive", eventId: birth.id }],
      });
      await call("patch", `/entities/${anakin.slug}`, {
        statuses: [
          { status: "Alive", eventId: birth.id },
          { status: "Deceased", eventId: endor.id, secret: true },
        ],
      }).expect(200);

      const entry = await latestEntry(anakin.id);
      expect(entry.changes).toEqual([
        {
          kind: "list",
          field: "statuses",
          label: "Status changes",
          summary: expect.any(String),
          added: ["Deceased at Battle of Endor (secret)"],
          removed: [],
        },
      ]);

      await call("post", `/history/${entry.id}/undo`).expect(200);
      expect(await statusesOf(anakin.slug)).toEqual([change("Alive", birth)]);
    });

    it("restores an entity's status changes when its deletion is undone", async () => {
      const birth = await createEvent("Birth", "0001-01-01");
      const anakin = await createEntity("Anakin Skywalker", {
        statuses: [{ status: "Alive", eventId: birth.id, secret: true }],
      });
      await call("delete", `/entities/${anakin.slug}`).expect(204);

      const entry = await latestEntry(anakin.id);
      await call("post", `/history/${entry.id}/undo`).expect(200);

      expect(await statusesOf(anakin.slug)).toEqual([
        change("Alive", birth, true),
      ]);
    });
  });
});
