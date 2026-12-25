import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { INestApplication } from "@nestjs/common";
import type { TestingModule } from "@nestjs/testing";
import { PrismaService } from "../prisma/prisma.service";
import { cleanDatabase, createTestApp } from "../test/helpers";
import { TEST_CALENDAR } from "../test/invented-calendar";
import { worldMembersFixture, type Session } from "../test/world-members";

/*
 * Requests as clients sent them before worlds could have months, to a world
 * that has them. They read a record, change something else in it, and send its
 * dates back as numbers and labels.
 */

describe("Clients that know only numbers, in a world with months (integration)", () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let owner: Session;
  let members: ReturnType<typeof worldMembersFixture>;
  let slug: string;

  beforeAll(async () => {
    process.env.COLLABORATION_ENABLED = "true";
    let module: TestingModule;
    ({ app, prisma, module } = await createTestApp());
    await cleanDatabase(prisma);
    members = worldMembersFixture(app, prisma, module);
    owner = await members.signIn("Author");
    const project = await members
      .as(owner, "post", "/v1/projects")
      .send({ name: "Saltmere" })
      .expect(201);
    slug = project.body.slug;
    // First a calendar without months, so that the ids of the months are free.
    await call("put", "/timeline-config", { timelineMode: "custom" }).expect(
      200,
    );
    await call("put", "/timeline-config", {
      timelineLabelSuffix: " AR",
      timelineCalendar: TEST_CALENDAR,
    }).expect(200);
    for (const name of ["Mira", "Orrin"]) {
      await call("post", "/entities", { type: "CHARACTER", name }).expect(201);
    }
  });

  afterAll(async () => {
    delete process.env.COLLABORATION_ENABLED;
    await cleanDatabase(prisma);
    await app.close();
  });

  function call(
    method: "get" | "post" | "patch" | "put",
    path: string,
    body?: object,
  ) {
    const sent = members.as(owner, method, `/v1/projects/${slug}${path}`);
    return body ? sent.send(body) : sent;
  }

  const month = {
    date: "Frostfall 1182 AR",
    dateValue: 1182.7,
    dateWritten: "1182/m3",
  };

  it("keep the month of another name when they send all names back", async () => {
    const saved = await call("patch", "/entities/mira", {
      names: [
        { name: "Captain Mira", start: { dateWritten: "Frostfall 1182" } },
      ],
    }).expect(200);
    const [{ id, start }] = saved.body.names;

    const again = await call("patch", "/entities/mira", {
      names: [
        {
          id,
          name: "Warden Mira",
          start: { date: start.date, dateValue: start.dateValue },
        },
      ],
    }).expect(200);

    expect(again.body.names).toMatchObject([
      { name: "Warden Mira", start: month },
    ]);
  });

  it("keep the month a relationship starts in, and place it at a new number", async () => {
    const { id } = (
      await call("post", "/relationships", {
        sourceEntitySlug: "mira",
        targetEntitySlug: "orrin",
        label: "Ward of",
        targetLabel: "Guardian of",
        start: { dateWritten: "Frostfall 1182" },
      }).expect(201)
    ).body;

    const kept = await call("patch", `/relationships/${id}`, {
      label: "Rival of",
      start: { date: month.date, dateValue: month.dateValue },
    }).expect(200);
    const moved = await call("patch", `/relationships/${id}`, {
      start: { dateValue: 1190.5 },
    }).expect(200);

    expect([kept.body.start, moved.body.start]).toMatchObject([
      month,
      { date: "1190.5 AR", dateValue: 1190.5, dateWritten: null },
    ]);
  });

  it("make, change, and move eras by numbers", async () => {
    await call("post", "/timeline/eras", {
      name: "Truce",
      startDate: 1182,
      endDate: 1190,
    }).expect(201);
    await call("patch", "/timeline/eras/truce", { endDate: 1191 }).expect(200);
    const moved = await call("post", "/timeline/eras/truce/shift", {
      amount: 2,
      unit: "value",
    }).expect(200);

    expect(moved.body.era).toMatchObject({
      startDate: 1184,
      startWritten: null,
      endDate: 1193,
      endWritten: null,
    });
  });

  it("move an event with a month by whole years, and it stays that month", async () => {
    await call("post", "/timeline/eras", {
      name: "War",
      startDate: 1182,
      endDate: 1184,
    }).expect(201);
    const { id } = (
      await call("post", "/timeline", {
        name: "Siege",
        dateWritten: "Frostfall 1182",
        eraSlug: "war",
      }).expect(201)
    ).body;

    await call("post", "/timeline/eras/war/shift", {
      amount: 3,
      unit: "value",
    }).expect(200);

    const siege = await call("get", `/timeline/${id}`).expect(200);
    expect(siege.body).toMatchObject({
      date: "Frostfall 1185 AR",
      dateValue: 1185.7,
      dateWritten: "1185/m3",
    });
  });

  it("set the cutoff and the players' present to numbers", async () => {
    const config = await call("put", "/timeline-config", {
      publicUntil: { dateValue: 1182.5 },
    }).expect(200);
    const present = await call("patch", "/players-now", {
      date: "1182.5",
    }).expect(200);

    expect([config.body, present.body]).toMatchObject([
      { publicUntilValue: 1182.5, publicUntilWritten: null },
      { playersNowValue: 1182.5, playersNowWritten: null },
    ]);
  });

  it("change other calendar settings without touching the months", async () => {
    const saved = await call("put", "/timeline-config", {
      timelineMode: "custom",
      timelineStart: 1000,
      timelineEnd: 1300,
      timelineLabelSuffix: " AR",
      timelineZeroSide: "after",
    }).expect(200);

    expect(saved.body.timelineCalendar).toEqual(TEST_CALENDAR);
  });
});
