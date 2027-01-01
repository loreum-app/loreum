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

type Method = "get" | "post" | "put" | "patch" | "delete";

const noEvent = {
  eventId: null,
  eventName: null,
  eventDate: null,
  eventDateWritten: null,
  dateWritten: null,
};

function dateBound(date: string, needsEvent = false) {
  return { ...noEvent, date, dateValue: null, needsEvent };
}

function yavinBound(id: string) {
  return {
    eventId: id,
    eventName: "Battle of Yavin",
    eventDate: "0000-05-25",
    eventDateWritten: null,
    date: null,
    dateValue: null,
    dateWritten: null,
    needsEvent: false,
  };
}

// Year 0 is a leap year in the proleptic Gregorian calendar Date uses, and
// 25 May is 145 days after 1 January: 145 / 366.
const YAVIN_POSITION = 0.39617486338797814;

describe("Relationship periods (integration)", () => {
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
      .send({ name: "Galaxy" })
      .expect(201);
    projectSlug = res.body.slug;

    for (const name of ["Anakin Skywalker", "Luke Skywalker"]) {
      await call("post", "/entities", { type: "CHARACTER", name }).expect(201);
    }
  });

  function call(method: Method, path: string, body?: object) {
    const req = request(app.getHttpServer())
      [method](`/v1/projects/${projectSlug}${path}`)
      .set("Cookie", authCookie)
      .set("x-csrf-token", csrfToken);
    return body ? req.send(body) : req;
  }

  async function createYavin() {
    const res = await call("post", "/timeline", {
      name: "Battle of Yavin",
      date: "0000-05-25",
      sortOrder: 0,
    }).expect(201);
    return res.body as { id: string };
  }

  async function fatherOf(period: object = {}) {
    const res = await call("post", "/relationships", {
      sourceEntitySlug: "anakin-skywalker",
      targetEntitySlug: "luke-skywalker",
      label: "Father of",
      targetLabel: "Son of",
      ...period,
    }).expect(201);
    return res.body as { id: string };
  }

  async function periodOf(id: string) {
    const res = await call("get", `/relationships/${id}`).expect(200);
    const { start, end, period } = res.body;
    return { start, end, period };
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

  it("stores a period from an event to a date and resolves both ends to positions", async () => {
    const yavin = await createYavin();

    const created = await fatherOf({
      start: { eventId: yavin.id },
      end: { date: "0004-05-01" },
    });

    expect(await periodOf(created.id)).toEqual({
      start: yavinBound(yavin.id),
      end: dateBound("0004-05-01"),
      // Year 4 is a leap year, and 1 May is 121 days in: 4 + 121 / 366.
      period: { start: YAVIN_POSITION, end: 4.330601092896175 },
    });
  });

  it("refuses a period that ends before it starts", async () => {
    const res = await call("post", "/relationships", {
      sourceEntitySlug: "anakin-skywalker",
      targetEntitySlug: "luke-skywalker",
      label: "Father of",
      targetLabel: "Son of",
      start: { date: "0004-05-01" },
      end: { date: "0000-05-25" },
    }).expect(400);

    expect(res.body.message).toBe(
      'The period of the relationship "Father of" ends before it starts.',
    );
  });

  it("refuses an update whose new end falls before the stored start", async () => {
    const created = await fatherOf({ start: { date: "0004-05-01" } });

    const res = await call("patch", `/relationships/${created.id}`, {
      end: { date: "0000-05-25" },
    }).expect(400);

    expect(res.body.message).toBe(
      'The period of the relationship "Father of" ends before it starts.',
    );
  });

  it("keeps the stored start when an update sends only the end, and opens a side sent as null", async () => {
    const yavin = await createYavin();
    const created = await fatherOf({
      start: { eventId: yavin.id },
      end: { date: "0004-05-01" },
    });

    const res = await call("patch", `/relationships/${created.id}`, {
      end: null,
    }).expect(200);

    expect([res.body.start, res.body.end, res.body.period]).toEqual([
      yavinBound(yavin.id),
      null,
      { start: YAVIN_POSITION, end: null },
    ]);
  });

  it("places custom-calendar bounds by value and labels them with the world's calendar", async () => {
    await call("put", "/timeline-config", {
      timelineMode: "custom",
      timelineStart: -50,
      timelineEnd: 40,
      timelineLabelSuffix: " ABY",
      timelineBeforeZeroSuffix: " BBY",
    }).expect(200);

    const created = await fatherOf({ start: { dateValue: -19 } });

    expect(await periodOf(created.id)).toEqual({
      start: { ...noEvent, date: "19 BBY", dateValue: -19, needsEvent: false },
      end: null,
      period: { start: -19, end: null },
    });
  });

  it("keeps an event's date when the event is deleted and links it again when the delete is undone", async () => {
    const yavin = await createYavin();
    const created = await fatherOf({ start: { eventId: yavin.id } });

    await call("delete", `/timeline/${yavin.id}`).expect(204);

    expect(await periodOf(created.id)).toEqual({
      start: dateBound("0000-05-25", true),
      end: null,
      period: { start: YAVIN_POSITION, end: null },
    });

    await undoLatest("TimelineEvent", yavin.id);

    expect(await periodOf(created.id)).toEqual({
      start: yavinBound(yavin.id),
      end: null,
      period: { start: YAVIN_POSITION, end: null },
    });
  });

  it("keeps an event's end date for a period that ends at a deleted event", async () => {
    const res = await call("post", "/timeline", {
      name: "Clone Wars",
      date: "0000-01-01",
      endDate: "0003-01-01",
      sortOrder: 0,
    }).expect(201);
    const created = await fatherOf({ end: { eventId: res.body.id } });

    await call("delete", `/timeline/${res.body.id}`).expect(204);

    expect(await periodOf(created.id)).toEqual({
      start: null,
      end: dateBound("0003-01-01", true),
      period: { start: null, end: 3 },
    });
  });

  it("moving a kept-date bound clears its link to the deleted event", async () => {
    const yavin = await createYavin();
    const created = await fatherOf({ start: { eventId: yavin.id } });
    await call("delete", `/timeline/${yavin.id}`).expect(204);

    await call("patch", `/relationships/${created.id}`, {
      start: { date: "0001-01-01" },
    }).expect(200);
    await undoLatest("TimelineEvent", yavin.id);

    expect(await periodOf(created.id)).toEqual({
      start: dateBound("0001-01-01"),
      end: null,
      period: { start: 1, end: null },
    });
  });

  it("restores a deleted relationship with its event's date when the event is gone", async () => {
    const yavin = await createYavin();
    const created = await fatherOf({ start: { eventId: yavin.id } });
    await call("delete", `/relationships/${created.id}`).expect(204);
    await call("delete", `/timeline/${yavin.id}`).expect(204);

    await undoLatest("Relationship", created.id);

    expect((await periodOf(created.id)).start).toEqual(
      dateBound("0000-05-25", true),
    );
  });

  it("links a restored relationship to its event again when the event's delete was undone first", async () => {
    const yavin = await createYavin();
    const created = await fatherOf({ start: { eventId: yavin.id } });
    await call("delete", `/timeline/${yavin.id}`).expect(204);
    await call("delete", `/relationships/${created.id}`).expect(204);
    await undoLatest("TimelineEvent", yavin.id);

    await undoLatest("Relationship", created.id);

    expect((await periodOf(created.id)).start).toEqual(yavinBound(yavin.id));
  });

  it("records a period edit in history as one Period change", async () => {
    const yavin = await createYavin();
    const created = await fatherOf();

    await call("patch", `/relationships/${created.id}`, {
      start: { eventId: yavin.id },
      end: { date: "0004-05-01" },
    }).expect(200);

    const history = await call(
      "get",
      `/history?targetModel=Relationship&targetId=${created.id}`,
    ).expect(200);
    const entry = await call(
      "get",
      `/history/${history.body.entries[0].id}`,
    ).expect(200);
    expect(entry.body.changes).toEqual([
      {
        kind: "value",
        field: "period",
        label: "Period",
        summary: "Set period to from Battle of Yavin to 0004-05-01",
        before: null,
        after: "from Battle of Yavin to 0004-05-01",
      },
    ]);
  });

  it("a relationship with no bounds holds for the whole story", async () => {
    const created = await fatherOf();

    expect(await periodOf(created.id)).toEqual({
      start: null,
      end: null,
      period: { start: null, end: null },
    });
  });
});
