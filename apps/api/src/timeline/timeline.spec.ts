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

describe("Timeline (integration)", () => {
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

    const proj = await request(app.getHttpServer())
      .post("/v1/projects")
      .set("Cookie", authCookie)
      .set("x-csrf-token", csrfToken)
      .send({ name: "Timeline World" });
    projectSlug = proj.body.slug;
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

  function call(method: "get" | "post" | "patch" | "put", path: string) {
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
});
