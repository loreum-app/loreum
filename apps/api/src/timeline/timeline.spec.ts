import { describe, it, expect, beforeAll, afterAll, beforeEach } from "vitest";
import request from "supertest";
import pg from "pg";
import { INestApplication } from "@nestjs/common";
import { TestingModule } from "@nestjs/testing";
import { PrismaService } from "../prisma/prisma.service";
import {
  createTestApp,
  createAuthenticatedUser,
  cleanDatabase,
} from "../test/helpers";

describe("Timeline (integration)", () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let module: TestingModule;
  let authCookie: string;
  let csrfToken: string;
  let projectSlug: string;
  let projectId: string;

  beforeAll(async () => {
    // Records can be marked secret only while collaboration is on.
    process.env.COLLABORATION_ENABLED = "true";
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

    const proj = await request(app.getHttpServer())
      .post("/v1/projects")
      .set("Cookie", authCookie)
      .set("x-csrf-token", csrfToken)
      .send({ name: "Timeline World" });
    projectSlug = proj.body.slug;
    projectId = proj.body.id;
  });

  // -------------------------------------------------------------------------
  // Events
  // -------------------------------------------------------------------------

  const eventsBase = () => `/v1/projects/${projectSlug}/timeline`;

  it("creates a timeline event", async () => {
    const res = await request(app.getHttpServer())
      .post(eventsBase())
      .set("Cookie", authCookie)
      .set("x-csrf-token", csrfToken)
      .send({
        name: "Battle of Helm's Deep",
        date: "TA 3019-03-03",
        sortOrder: 1,
        significance: "critical",
      })
      .expect(201);

    expect(res.body).toMatchObject({
      name: "Battle of Helm's Deep",
      significance: "critical",
    });
  });

  it("lists timeline events", async () => {
    await request(app.getHttpServer())
      .post(eventsBase())
      .set("Cookie", authCookie)
      .set("x-csrf-token", csrfToken)
      .send({ name: "Event A", date: "1000", sortOrder: 1 });
    await request(app.getHttpServer())
      .post(eventsBase())
      .set("Cookie", authCookie)
      .set("x-csrf-token", csrfToken)
      .send({ name: "Event B", date: "2000", sortOrder: 2 });

    const res = await request(app.getHttpServer())
      .get(eventsBase())
      .set("Cookie", authCookie)
      .set("x-csrf-token", csrfToken)
      .expect(200);

    expect(res.body).toHaveLength(2);
  });

  it("lists custom-calendar events by date, with same-date events in sort order and undated events last", async () => {
    await call("put", "/timeline-config")
      .send({ timelineMode: "custom", timelineStart: 0, timelineEnd: 1200 })
      .expect(200);
    const created = [
      { name: "Coronation", date: "Year 900", dateValue: 900, sortOrder: 1 },
      { name: "Founding", date: "Year 10", dateValue: 10, sortOrder: 2 },
      { name: "Before the count", date: "Long ago", sortOrder: 3 },
      { name: "The long war", date: "Year 400", dateValue: 400, sortOrder: 4 },
      { name: "First harvest", date: "Year 10", dateValue: 10, sortOrder: 5 },
      { name: "Undated legend", date: "Unknown", sortOrder: 0 },
    ];
    for (const body of created) {
      await call("post", "/timeline").send(body).expect(201);
    }

    const res = await call("get", "/timeline").expect(200);

    expect(res.body.map((e: { name: string }) => e.name)).toEqual([
      "Founding",
      "First harvest",
      "The long war",
      "Coronation",
      "Undated legend",
      "Before the count",
    ]);
  });

  it("lists standard-calendar events by date, placing a span at its earlier end", async () => {
    const created = [
      { name: "Moon landing", date: "1969-07-20", sortOrder: 1 },
      { name: "Year without a date", date: "Sometime", sortOrder: 2 },
      {
        name: "The war years",
        date: "1945-09-02",
        endDate: "1939-09-01",
        sortOrder: 3,
      },
      { name: "Armistice", date: "1918-11-11", sortOrder: 4 },
    ];
    for (const body of created) {
      await call("post", "/timeline").send(body).expect(201);
    }

    const res = await call("get", "/timeline").expect(200);

    expect(res.body.map((e: { name: string }) => e.name)).toEqual([
      "Armistice",
      "The war years",
      "Moon landing",
      "Year without a date",
    ]);
  });

  it("places an event created without a sort order after the events already on its date", async () => {
    await call("post", "/timeline")
      .send({ name: "Treaty signed", date: "2040-01-01", sortOrder: 7 })
      .expect(201);

    const created = await call("post", "/timeline")
      .send({ name: "Feast held", date: "2040-01-01" })
      .expect(201);
    expect(created.body.sortOrder).toBe(8);

    const res = await call("get", "/timeline").expect(200);
    expect(res.body.map((e: { name: string }) => e.name)).toEqual([
      "Treaty signed",
      "Feast held",
    ]);
  });

  it("deletes a timeline event", async () => {
    const created = await request(app.getHttpServer())
      .post(eventsBase())
      .set("Cookie", authCookie)
      .set("x-csrf-token", csrfToken)
      .send({ name: "Temp Event", date: "500", sortOrder: 1 });

    await request(app.getHttpServer())
      .delete(`${eventsBase()}/${created.body.id}`)
      .set("Cookie", authCookie)
      .set("x-csrf-token", csrfToken)
      .expect(204);
  });

  // -------------------------------------------------------------------------
  // Eras
  // -------------------------------------------------------------------------

  const erasBase = () => `/v1/projects/${projectSlug}/timeline/eras`;

  it("creates an era", async () => {
    const res = await request(app.getHttpServer())
      .post(erasBase())
      .set("Cookie", authCookie)
      .set("x-csrf-token", csrfToken)
      .send({
        name: "The Third Age",
        startDate: 1,
        endDate: 3021,
        color: "#3b82f6",
      })
      .expect(201);

    expect(res.body).toMatchObject({
      name: "The Third Age",
      slug: "the-third-age",
    });
  });

  it("keeps an event created secret secret through other edits, and clears the mark when asked", async () => {
    const send = (method: "post" | "patch", path: string, body: object) =>
      request(app.getHttpServer())
        [method](path)
        .set("Cookie", authCookie)
        .set("x-csrf-token", csrfToken)
        .send(body);

    const created = await send("post", eventsBase(), {
      name: "The Quiet Betrayal",
      date: "TA 3018-01-01",
      secret: true,
    }).expect(201);
    const edited = await send("patch", `${eventsBase()}/${created.body.id}`, {
      description: "Nobody saw it.",
    }).expect(200);
    const cleared = await send("patch", `${eventsBase()}/${created.body.id}`, {
      secret: false,
    }).expect(200);
    const stored = await prisma.timelineEvent.findUniqueOrThrow({
      where: { id: created.body.id },
      select: { secret: true },
    });

    expect([
      created.body.secret,
      edited.body.secret,
      cleared.body.secret,
      stored.secret,
    ]).toEqual([true, true, false, false]);
  });

  it("keeps an era created secret secret through other edits, and clears the mark when asked", async () => {
    const send = (method: "post" | "patch", path: string, body: object) =>
      request(app.getHttpServer())
        [method](path)
        .set("Cookie", authCookie)
        .set("x-csrf-token", csrfToken)
        .send(body);

    const created = await send("post", erasBase(), {
      name: "The Hidden Age",
      startDate: 1,
      endDate: 100,
      secret: true,
    }).expect(201);
    const edited = await send("patch", `${erasBase()}/the-hidden-age`, {
      description: "Erased from the chronicles.",
    }).expect(200);
    const cleared = await send("patch", `${erasBase()}/the-hidden-age`, {
      secret: false,
    }).expect(200);
    const stored = await prisma.era.findUniqueOrThrow({
      where: { id: created.body.id },
      select: { secret: true },
    });

    expect([
      created.body.secret,
      edited.body.secret,
      cleared.body.secret,
      stored.secret,
    ]).toEqual([true, true, false, false]);
  });

  it("lists eras", async () => {
    await request(app.getHttpServer())
      .post(erasBase())
      .set("Cookie", authCookie)
      .set("x-csrf-token", csrfToken)
      .send({ name: "First Age", startDate: 0, endDate: 500 });
    await request(app.getHttpServer())
      .post(erasBase())
      .set("Cookie", authCookie)
      .set("x-csrf-token", csrfToken)
      .send({ name: "Second Age", startDate: 500, endDate: 3441 });

    const res = await request(app.getHttpServer())
      .get(erasBase())
      .set("Cookie", authCookie)
      .set("x-csrf-token", csrfToken)
      .expect(200);

    expect(res.body).toHaveLength(2);
  });

  it("deletes an era", async () => {
    await request(app.getHttpServer())
      .post(erasBase())
      .set("Cookie", authCookie)
      .set("x-csrf-token", csrfToken)
      .send({ name: "Delete Me", startDate: 0, endDate: 1 });

    await request(app.getHttpServer())
      .delete(`${erasBase()}/delete-me`)
      .set("Cookie", authCookie)
      .set("x-csrf-token", csrfToken)
      .expect(204);
  });

  // -------------------------------------------------------------------------
  // Eras contain their events, and move with them
  // -------------------------------------------------------------------------

  function call(
    method: "get" | "post" | "patch" | "put" | "delete",
    path: string,
  ) {
    return request(app.getHttpServer())
      [method](`/v1/projects/${projectSlug}${path}`)
      .set("Cookie", authCookie)
      .set("x-csrf-token", csrfToken);
  }

  async function useCustomCalendar() {
    await call("put", "/timeline-config")
      .send({
        timelineMode: "custom",
        timelineStart: 0,
        timelineEnd: 1200,
        timelineLabelPrefix: "Year ",
        timelineLabelSuffix: " AR",
      })
      .expect(200);
  }

  async function createEra(body: object) {
    const res = await call("post", "/timeline/eras").send(body).expect(201);
    return res.body as { id: string; slug: string };
  }

  async function createEvent(body: object) {
    const res = await call("post", "/timeline")
      .send({ sortOrder: 0, ...body })
      .expect(201);
    return res.body as { id: string };
  }

  async function eraRange(slug: string) {
    const res = await call("get", `/timeline/eras/${slug}`).expect(200);
    return { startDate: res.body.startDate, endDate: res.body.endDate };
  }

  async function eventDates(id: string) {
    const res = await call("get", `/timeline/${id}`).expect(200);
    return {
      date: res.body.date,
      dateValue: res.body.dateValue,
      endDate: res.body.endDate,
      endDateValue: res.body.endDateValue,
    };
  }

  async function latestEntry(targetModel: string, targetId: string) {
    const res = await call(
      "get",
      `/history?targetModel=${targetModel}&targetId=${targetId}`,
    ).expect(200);
    return res.body.entries[0] as { id: string };
  }

  it("grows an era to contain an event dragged past its end, and one undo reverts both", async () => {
    await useCustomCalendar();
    const era = await createEra({
      name: "The Flood",
      startDate: 420,
      endDate: 610,
    });
    const event = await createEvent({
      name: "The Breach",
      date: "Year 500 AR",
      dateValue: 500,
      eraSlug: era.slug,
    });

    const res = await call("patch", `/timeline/${event.id}`)
      .send({ dateValue: 590, endDateValue: 655, date: "Year 590 AR" })
      .expect(200);

    expect(res.body.era).toMatchObject({ startDate: 420, endDate: 655 });
    expect(await eraRange(era.slug)).toEqual({ startDate: 420, endDate: 655 });

    const entry = await latestEntry("TimelineEvent", event.id);
    await call("post", `/history/${entry.id}/undo`).expect(200);

    expect(await eraRange(era.slug)).toEqual({ startDate: 420, endDate: 610 });
    expect(await eventDates(event.id)).toEqual({
      date: "Year 500 AR",
      dateValue: 500,
      endDate: null,
      endDateValue: null,
    });
  });

  it("names a move's history entry in a response header, and undoing that entry restores the era the move stretched", async () => {
    await useCustomCalendar();
    const era = await createEra({
      name: "The Flood",
      startDate: 420,
      endDate: 610,
    });
    const event = await createEvent({
      name: "The Breach",
      date: "Year 500 AR",
      dateValue: 500,
      eraSlug: era.slug,
    });

    const moved = await call("patch", `/timeline/${event.id}`)
      .send({ dateValue: 640, date: "Year 640 AR" })
      .expect(200);
    const entryId = moved.headers["loreum-history-entry"];
    expect(entryId).toBe((await latestEntry("TimelineEvent", event.id)).id);
    expect(await eraRange(era.slug)).toEqual({ startDate: 420, endDate: 640 });

    await call("post", `/history/${entryId}/undo`).expect(200);

    expect(await eraRange(era.slug)).toEqual({ startDate: 420, endDate: 610 });
    expect(await eventDates(event.id)).toEqual({
      date: "Year 500 AR",
      dateValue: 500,
      endDate: null,
      endDateValue: null,
    });
  });

  it("names a delete's history entry in a response header, and undoing it restores the event", async () => {
    const event = await createEvent({
      name: "Lost Treaty",
      date: "2040-05-01",
    });

    const deleted = await call("delete", `/timeline/${event.id}`).expect(204);
    const entryId = deleted.headers["loreum-history-entry"];
    expect(entryId).toBe((await latestEntry("TimelineEvent", event.id)).id);

    await call("post", `/history/${entryId}/undo`).expect(200);
    const restored = await call("get", `/timeline/${event.id}`).expect(200);
    expect(restored.body).toMatchObject({
      id: event.id,
      name: "Lost Treaty",
      date: "2040-05-01",
    });
  });

  it("names a new event's history entry in a response header", async () => {
    const res = await call("post", "/timeline")
      .send({ name: "Founding", date: "2040-01-01", sortOrder: 0 })
      .expect(201);
    expect(res.headers["loreum-history-entry"]).toBe(
      (await latestEntry("TimelineEvent", res.body.id)).id,
    );
  });

  it("saves before-zero labels and writes them when an era move takes an event below zero", async () => {
    const saved = await call("put", "/timeline-config")
      .send({
        timelineMode: "custom",
        timelineStart: -35,
        timelineEnd: 36,
        timelineLabelSuffix: " ABY",
        timelineBeforeZeroSuffix: " BBY",
      })
      .expect(200);
    expect(saved.body).toEqual({
      timelineMode: "custom",
      timelineStart: -35,
      timelineEnd: 36,
      timelineLabelPrefix: null,
      timelineLabelSuffix: " ABY",
      timelineBeforeZeroPrefix: null,
      timelineBeforeZeroSuffix: " BBY",
      timelineZeroSide: "after",
      publicUntilDate: null,
      publicUntilValue: null,
      publicUntilWritten: null,
      timelineCalendar: null,
      calendarVersion: expect.any(String),
      mapRangeStart: null,
      mapRangeEnd: null,
    });
    const era = await createEra({
      name: "Rebellion",
      startDate: 0,
      endDate: 4,
    });
    const event = await createEvent({
      name: "Battle of Yavin",
      date: "0 ABY",
      dateValue: 0,
      endDate: "4 ABY",
      endDateValue: 4,
      eraSlug: era.slug,
    });

    await call("post", `/timeline/eras/${era.slug}/shift`)
      .send({ amount: -19, unit: "value" })
      .expect(200);

    expect(await eventDates(event.id)).toEqual({
      date: "19 BBY",
      dateValue: -19,
      endDate: "15 BBY",
      endDateValue: -15,
    });
  });

  it("labels year 0 before zero once the world puts zero on that side", async () => {
    await call("put", "/timeline-config")
      .send({
        timelineMode: "custom",
        timelineStart: -35,
        timelineEnd: 36,
        timelineLabelSuffix: " ABY",
        timelineBeforeZeroSuffix: " BBY",
        timelineZeroSide: "before",
      })
      .expect(200);
    const read = await call("get", "/timeline-config").expect(200);
    expect(read.body).toEqual({
      timelineMode: "custom",
      timelineStart: -35,
      timelineEnd: 36,
      timelineLabelPrefix: null,
      timelineLabelSuffix: " ABY",
      timelineBeforeZeroPrefix: null,
      timelineBeforeZeroSuffix: " BBY",
      timelineZeroSide: "before",
      publicUntilDate: null,
      publicUntilValue: null,
      publicUntilWritten: null,
      timelineCalendar: null,
      calendarVersion: expect.any(String),
      mapRangeStart: null,
      mapRangeEnd: null,
    });
    const era = await createEra({
      name: "Rebellion",
      startDate: -4,
      endDate: 4,
    });
    const event = await createEvent({
      name: "Battle of Yavin",
      date: "1 ABY",
      dateValue: 1,
      endDate: "5 ABY",
      endDateValue: 5,
      eraSlug: era.slug,
    });

    await call("post", `/timeline/eras/${era.slug}/shift`)
      .send({ amount: -1, unit: "value" })
      .expect(200);

    expect(await eventDates(event.id)).toEqual({
      date: "0 BBY",
      dateValue: 0,
      endDate: "4 ABY",
      endDateValue: 4,
    });
  });

  it("refuses a zero side other than before or after and keeps the stored one", async () => {
    const res = await call("put", "/timeline-config")
      .send({ timelineMode: "custom", timelineZeroSide: "middle" })
      .expect(400);

    expect(res.body.message).toEqual([
      'timelineZeroSide must be "before" or "after".',
    ]);
    const read = await call("get", "/timeline-config").expect(200);
    expect(read.body).toMatchObject({
      timelineMode: "standard",
      timelineZeroSide: "after",
    });
  });

  it("saves the range the relationship map opens at and clears it with null", async () => {
    await call("put", "/timeline-config")
      .send({ timelineMode: "custom", mapRange: { start: -40, end: 35 } })
      .expect(200);
    expect((await call("get", "/timeline-config").expect(200)).body).toEqual({
      timelineMode: "custom",
      timelineStart: null,
      timelineEnd: null,
      timelineLabelPrefix: null,
      timelineLabelSuffix: null,
      timelineBeforeZeroPrefix: null,
      timelineBeforeZeroSuffix: null,
      timelineZeroSide: "after",
      publicUntilDate: null,
      publicUntilValue: null,
      publicUntilWritten: null,
      timelineCalendar: null,
      calendarVersion: expect.any(String),
      mapRangeStart: -40,
      mapRangeEnd: 35,
    });

    await call("put", "/timeline-config")
      .send({ timelineMode: "custom", mapRange: null })
      .expect(200);
    expect((await call("get", "/timeline-config").expect(200)).body).toEqual({
      timelineMode: "custom",
      timelineStart: null,
      timelineEnd: null,
      timelineLabelPrefix: null,
      timelineLabelSuffix: null,
      timelineBeforeZeroPrefix: null,
      timelineBeforeZeroSuffix: null,
      timelineZeroSide: "after",
      publicUntilDate: null,
      publicUntilValue: null,
      publicUntilWritten: null,
      timelineCalendar: null,
      calendarVersion: expect.any(String),
      mapRangeStart: null,
      mapRangeEnd: null,
    });
  });

  it("refuses a relationship map range that ends before it starts and keeps the stored one", async () => {
    await call("put", "/timeline-config")
      .send({ timelineMode: "custom", mapRange: { start: -40, end: 35 } })
      .expect(200);

    const res = await call("put", "/timeline-config")
      .send({ timelineMode: "custom", mapRange: { start: 35, end: -40 } })
      .expect(400);

    expect(res.body.message).toBe(
      "mapRange needs a start and an end, both numbers, with the start before the end.",
    );
    expect((await call("get", "/timeline-config").expect(200)).body).toEqual({
      timelineMode: "custom",
      timelineStart: null,
      timelineEnd: null,
      timelineLabelPrefix: null,
      timelineLabelSuffix: null,
      timelineBeforeZeroPrefix: null,
      timelineBeforeZeroSuffix: null,
      timelineZeroSide: "after",
      publicUntilDate: null,
      publicUntilValue: null,
      publicUntilWritten: null,
      timelineCalendar: null,
      calendarVersion: expect.any(String),
      mapRangeStart: -40,
      mapRangeEnd: 35,
    });
  });

  it("grows a standard-calendar era back to the whole year of a new event that starts before it", async () => {
    const era = await createEra({
      name: "Reconstruction",
      startDate: 2040,
      endDate: 2071,
    });
    await createEvent({
      name: "Founding",
      date: "2038-09-14",
      eraSlug: era.slug,
    });

    expect(await eraRange(era.slug)).toEqual({
      startDate: 2038,
      endDate: 2071,
    });
  });

  it("refuses an era that starts or ends too far from zero for its calendar", async () => {
    const create = (startDate: number, endDate: number) =>
      call("post", "/timeline/eras").send({
        name: "Before Writing",
        startDate,
        endDate,
      });
    const refusals = [
      await create(-300_000, -3500),
      await create(2000, 200_001),
      await call("post", "/timeline/eras").send({
        name: "Before Writing",
        startWritten: "-300000",
        endDate: -3500,
      }),
    ];
    await useCustomCalendar();
    refusals.push(await create(0, 1e13));

    expect(refusals.map(({ status, body }) => [status, body.message])).toEqual([
      [400, "The era's start must be between -200000 and 200000."],
      [400, "The era's end must be between -200000 and 200000."],
      [400, "The era's start must be between -200000 and 200000."],
      [400, "The era's end must be between -1000000000000 and 1000000000000."],
    ]);
  });

  it("lets an era that already starts too far back be edited, but not moved or started elsewhere out of range", async () => {
    const era = await createEra({
      name: "Before Writing",
      startDate: -100_000,
      endDate: -3500,
    });
    await prisma.era.update({
      where: { id: era.id },
      data: { startDate: -300_000 },
    });
    const edit = (body: object) =>
      call("patch", `/timeline/eras/${era.slug}`).send(body);

    await edit({ startDate: -300_000, endDate: -3000 }).expect(200);
    await edit({ startDate: -299_999 }).expect(400);
    await call("post", `/timeline/eras/${era.slug}/shift`)
      .send({ amount: 1, unit: "month" })
      .expect(400);
    expect(await eraRange(era.slug)).toEqual({
      startDate: -300_000,
      endDate: -3000,
    });

    await edit({ startDate: -200_000 }).expect(200);
    expect(await eraRange(era.slug)).toEqual({
      startDate: -200_000,
      endDate: -3000,
    });
  });

  it("leaves an era alone when an edit does not move an event already outside it", async () => {
    await useCustomCalendar();
    const era = await createEra({
      name: "Age of Glass",
      startDate: 0,
      endDate: 100,
    });
    const event = await createEvent({
      name: "Outlier",
      date: "Year 50 AR",
      dateValue: 50,
      eraSlug: era.slug,
    });
    // Older data can already sit outside its era.
    await prisma.timelineEvent.update({
      where: { id: event.id },
      data: { dateValue: 150 },
    });

    await call("patch", `/timeline/${event.id}`)
      .send({ name: "Renamed outlier" })
      .expect(200);

    expect(await eraRange(era.slug)).toEqual({ startDate: 0, endDate: 100 });
  });

  it("moves a custom-calendar era and its events together, and one undo moves them all back", async () => {
    await useCustomCalendar();
    const era = await createEra({
      name: "The Ember Years",
      startDate: 610,
      endDate: 1010,
    });
    const span = await createEvent({
      name: "The Long Burn",
      date: "Year 700 AR",
      dateValue: 700,
      endDate: "Year 720 AR",
      endDateValue: 720,
      eraSlug: era.slug,
    });
    const point = await createEvent({
      name: "First Spark",
      date: "Year 650 AR",
      dateValue: 650,
      eraSlug: era.slug,
    });
    const outside = await createEvent({
      name: "Unrelated",
      date: "Year 50 AR",
      dateValue: 50,
    });

    const res = await call("post", `/timeline/eras/${era.slug}/shift`)
      .send({ amount: -10, unit: "value" })
      .expect(200);

    expect(res.body.era).toMatchObject({ startDate: 600, endDate: 1000 });
    expect(await eventDates(span.id)).toEqual({
      date: "Year 690 AR",
      dateValue: 690,
      endDate: "Year 710 AR",
      endDateValue: 710,
    });
    expect(await eventDates(point.id)).toEqual({
      date: "Year 640 AR",
      dateValue: 640,
      endDate: null,
      endDateValue: null,
    });
    expect(await eventDates(outside.id)).toEqual({
      date: "Year 50 AR",
      dateValue: 50,
      endDate: null,
      endDateValue: null,
    });

    const entry = await latestEntry("Era", era.id);
    await call("post", `/history/${entry.id}/undo`).expect(200);

    expect(await eraRange(era.slug)).toEqual({
      startDate: 610,
      endDate: 1010,
    });
    expect(await eventDates(span.id)).toEqual({
      date: "Year 700 AR",
      dateValue: 700,
      endDate: "Year 720 AR",
      endDateValue: 720,
    });
    expect(await eventDates(point.id)).toEqual({
      date: "Year 650 AR",
      dateValue: 650,
      endDate: null,
      endDateValue: null,
    });
  });

  it("names an era move's history entry in a response header, and undoing that entry moves the era and its events back", async () => {
    await useCustomCalendar();
    const era = await createEra({
      name: "The Ember Years",
      startDate: 610,
      endDate: 1010,
    });
    const event = await createEvent({
      name: "First Spark",
      date: "Year 650 AR",
      dateValue: 650,
      eraSlug: era.slug,
    });

    const res = await call("post", `/timeline/eras/${era.slug}/shift`)
      .send({ amount: 2.5, unit: "value" })
      .expect(200);

    const entryId = res.headers["loreum-history-entry"];
    expect(entryId).toBe((await latestEntry("Era", era.id)).id);
    expect(Object.keys(res.body).sort()).toEqual(["era", "events"]);
    expect(await eventDates(event.id)).toEqual({
      date: "Year 652.5 AR",
      dateValue: 652.5,
      endDate: null,
      endDateValue: null,
    });

    await call("post", `/history/${entryId}/undo`).expect(200);

    expect(await eraRange(era.slug)).toEqual({ startDate: 610, endDate: 1010 });
    expect(await eventDates(event.id)).toEqual({
      date: "Year 650 AR",
      dateValue: 650,
      endDate: null,
      endDateValue: null,
    });
  });

  it("stores clean values when an era is moved by tenths several times", async () => {
    await useCustomCalendar();
    const era = await createEra({
      name: "Short Thaw",
      startDate: 4.6,
      endDate: 5.6,
    });
    const event = await createEvent({
      name: "First Bloom",
      date: "Year 4.6 AR",
      dateValue: 4.6,
      endDate: "Year 5.1 AR",
      endDateValue: 5.1,
      eraSlug: era.slug,
    });

    for (let i = 0; i < 3; i++) {
      await call("post", `/timeline/eras/${era.slug}/shift`)
        .send({ amount: 0.1, unit: "value" })
        .expect(200);
    }

    expect(await eraRange(era.slug)).toEqual({ startDate: 4.9, endDate: 5.9 });
    expect(await eventDates(event.id)).toEqual({
      date: "Year 4.9 AR",
      dateValue: 4.9,
      endDate: "Year 5.4 AR",
      endDateValue: 5.4,
    });
  });

  it("stores a clean value when a client sends an event moved by a tenth with floating-point noise", async () => {
    await useCustomCalendar();
    const event = await createEvent({
      name: "First Bloom",
      date: "Year 4.6 AR",
      dateValue: 4.6,
    });
    // What a client computes for 4.6 moved by 0.1, before any rounding.
    const moved = 4.6 + 0.1;
    expect(moved).not.toBe(4.7);

    await call("patch", `/timeline/${event.id}`)
      .send({ date: "Year 4.7 AR", dateValue: moved, endDateValue: moved + 1 })
      .expect(200);

    expect(await eventDates(event.id)).toEqual({
      date: "Year 4.7 AR",
      dateValue: 4.7,
      endDate: null,
      endDateValue: 5.7,
    });
  });

  it("moves a standard-calendar era by months, clamping event days to shorter months", async () => {
    const era = await createEra({
      name: "Winter Campaign",
      startDate: 2071,
      endDate: 2072,
    });
    const event = await createEvent({
      name: "March on the Pass",
      date: "2071-01-31",
      endDate: "2071-03-15",
      eraSlug: era.slug,
    });

    const res = await call("post", `/timeline/eras/${era.slug}/shift`)
      .send({ amount: 1, unit: "month" })
      .expect(200);

    // 1 February is 31 days into both 2071 (365 days) and 2072 (366 days).
    expect(res.body.era.startDate).toBeCloseTo(2071 + 31 / 365, 10);
    expect(res.body.era.endDate).toBeCloseTo(2072 + 31 / 366, 10);
    expect(await eventDates(event.id)).toEqual({
      date: "2071-02-28",
      dateValue: null,
      endDate: "2071-04-15",
      endDateValue: null,
    });
  });

  it("refuses to move a custom-calendar era by calendar units", async () => {
    await useCustomCalendar();
    const era = await createEra({
      name: "Age of Glass",
      startDate: 0,
      endDate: 420,
    });

    const res = await call("post", `/timeline/eras/${era.slug}/shift`)
      .send({ amount: 1, unit: "year" })
      .expect(400);

    expect(res.body.message).toBe(
      'This world uses a custom calendar, so eras move by "value".',
    );
    expect(await eraRange(era.slug)).toEqual({ startDate: 0, endDate: 420 });
  });

  it("refuses an era that ends before it starts", async () => {
    const res = await call("post", "/timeline/eras")
      .send({ name: "Backwards", startDate: 2071, endDate: 2040 })
      .expect(400);

    expect(res.body.message).toBe("An era can't end before it starts.");
  });

  it("restores an era and re-links its events when the era's deletion is undone", async () => {
    await useCustomCalendar();
    const era = await createEra({
      name: "The Flood",
      startDate: 420,
      endDate: 610,
    });
    const event = await createEvent({
      name: "The Breach",
      date: "Year 500 AR",
      dateValue: 500,
      eraSlug: era.slug,
    });
    await call("delete", `/timeline/eras/${era.slug}`).expect(204);
    expect((await call("get", `/timeline/${event.id}`)).body.era).toBeNull();

    const entry = await latestEntry("Era", era.id);
    await call("post", `/history/${entry.id}/undo`).expect(200);

    expect(await eraRange(era.slug)).toEqual({ startDate: 420, endDate: 610 });
    const res = await call("get", `/timeline/${event.id}`).expect(200);
    expect(res.body.era).toMatchObject({ id: era.id, slug: era.slug });
  });

  // -------------------------------------------------------------------------
  // Lock order
  // -------------------------------------------------------------------------

  /**
   * A session outside the app that holds one record's advisory lock (the same
   * key lockRecord uses) until released, to force an interleaving.
   */
  async function holdRecordLock(model: string, targetId: string) {
    const client = new pg.Client({
      connectionString: process.env.DATABASE_URL,
    });
    await client.connect();
    await client.query("BEGIN");
    await client.query("SELECT pg_advisory_xact_lock(hashtext($1))", [
      `${model}:${projectId}:${targetId}`,
    ]);
    return async () => {
      await client.query("COMMIT");
      await client.end();
    };
  }

  /** Waits until `count` sessions are waiting for advisory locks, `onEra` of them for the era's. */
  async function waitForLockWaiters(
    count: number,
    eraId: string,
    onEra: number,
  ) {
    const eraKey = `Era:${projectId}:${eraId}`;
    for (let attempt = 0; attempt < 200; attempt++) {
      const rows = await prisma.$queryRaw<{ total: bigint; on_era: bigint }[]>`
        SELECT count(*) AS total,
               count(*) FILTER (
                 WHERE objid = (hashtext(${eraKey})::bigint & 4294967295)::oid
               ) AS on_era
        FROM pg_locks
        WHERE locktype = 'advisory' AND NOT granted
          AND pid IN (
            SELECT pid FROM pg_stat_activity WHERE datname = current_database())`;
      if (
        Number(rows[0]!.total) === count &&
        Number(rows[0]!.on_era) >= onEra
      ) {
        return;
      }
      await new Promise((resolve) => setTimeout(resolve, 25));
    }
    throw new Error(`Timed out waiting for ${count} lock waiters`);
  }

  it("completes an era-growing event edit and an era move's undo that run at the same time", async () => {
    await useCustomCalendar();
    const era = await createEra({
      name: "The Ember Years",
      startDate: 610,
      endDate: 1010,
    });
    const event = await createEvent({
      name: "The Long Burn",
      date: "Year 700 AR",
      dateValue: 700,
      eraSlug: era.slug,
    });
    await call("post", `/timeline/eras/${era.slug}/shift`)
      .send({ amount: -10, unit: "value" })
      .expect(200);
    const shiftEntry = await latestEntry("Era", era.id);

    // Hold both records so the two requests queue in a known order: the
    // undo asks first for whichever record its lock order starts with.
    const releaseEra = await holdRecordLock("Era", era.id);
    const releaseEvent = await holdRecordLock("TimelineEvent", event.id);

    const undo = call("post", `/history/${shiftEntry.id}/undo`).then(
      (res) => res,
    );
    await waitForLockWaiters(1, era.id, 0);
    const edit = call("patch", `/timeline/${event.id}`)
      .send({ dateValue: 1100, date: "Year 1100 AR" })
      .then((res) => res);
    await waitForLockWaiters(2, era.id, 0);

    // Whichever request gets the event next goes on to ask for the era.
    await releaseEvent();
    await waitForLockWaiters(2, era.id, 1);
    await releaseEra();

    const [undone, edited] = await Promise.all([undo, edit]);
    expect([undone.status, edited.status]).toEqual([200, 200]);
    expect(await eventDates(event.id)).toMatchObject({ dateValue: 1100 });
    expect(await eraRange(era.slug)).toEqual({
      startDate: 610,
      endDate: 1100,
    });
  });
});
