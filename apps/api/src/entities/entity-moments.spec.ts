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

interface Linked {
  entity: { slug: string; displayName: string | null; age: unknown };
}

describe("Names and ages at events and scenes (integration)", () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let module: TestingModule;
  let cookie: string;
  let csrf: string;
  let slug: string;
  const events: Record<string, string> = {};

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
    cookie = auth.cookie;
    csrf = auth.csrfToken;
    const project = await request(app.getHttpServer())
      .post("/v1/projects")
      .set("Cookie", cookie)
      .set("x-csrf-token", csrf)
      .send({ name: "Galaxy", visibility: "PUBLIC" })
      .expect(201);
    slug = project.body.slug;
    // A standard calendar: Birth in year 1, the Fall in year 20.
    for (const [name, date, order] of [
      ["Birth", "0001-01-01", 1],
      ["Podrace", "0010-01-01", 2],
      ["Fall", "0020-01-01", 3],
      ["Duel", "0020-06-01", 4],
    ] as const) {
      const res = await call("post", "/timeline", {
        name,
        date,
        sortOrder: order,
      }).expect(201);
      events[name] = res.body.id;
    }
    await call("post", "/entities", {
      type: "CHARACTER",
      name: "Anakin Skywalker",
      names: [
        { name: "Darth Vader", start: { eventId: events.Fall } },
        { name: "Lord Vader", secret: true, start: { eventId: events.Duel } },
      ],
      statuses: [{ status: "Born", eventId: events.Birth }],
    }).expect(201);
    for (const name of ["Podrace", "Fall", "Duel"]) {
      await call("patch", `/timeline/${events[name]}`, {
        entitySlugs: ["anakin-skywalker"],
      }).expect(200);
    }
  });

  function call(
    method: "get" | "post" | "patch" | "put",
    path: string,
    body?: object,
  ) {
    const req = request(app.getHttpServer())
      [method](`/v1/projects/${slug}${path}`)
      .set("Cookie", cookie)
      .set("x-csrf-token", csrf);
    return body ? req.send(body) : req;
  }

  const facts = (links: Linked[]) =>
    links.map(({ entity }) => ({
      displayName: entity.displayName,
      age: entity.age,
    }));

  const age = (years: number) => ({
    kind: "character",
    years,
    ended: false,
    endDate: null,
  });

  it("gives each linked entity the name that applies and its age at the event", async () => {
    const res = await call("get", "/timeline").expect(200);
    const byName = Object.fromEntries(
      res.body.map((e: { name: string; entities: Linked[] }) => [
        e.name,
        facts(e.entities),
      ]),
    );

    expect(byName).toEqual({
      Birth: [],
      Podrace: [{ displayName: null, age: age(9) }],
      Fall: [{ displayName: "Darth Vader", age: age(19) }],
      // Lord Vader starts later than Darth Vader, so it takes over.
      Duel: [{ displayName: "Lord Vader", age: age(19) }],
    });
  });

  it("leaves secret names and statuses out of names and ages on the public wiki", async () => {
    // Lord Vader is secret from the start; now Born is too.
    const statuses = (await call("get", "/entities/anakin-skywalker")).body
      .statuses as { id: string }[];
    await call("patch", "/entities/anakin-skywalker", {
      statuses: [
        {
          id: statuses[0]!.id,
          status: "Born",
          eventId: events.Birth,
          secret: true,
        },
      ],
    }).expect(200);

    const workspace = await call("get", "/timeline").expect(200);
    const wiki = await request(app.getHttpServer())
      .get(`/v1/worlds/${slug}/timeline`)
      .expect(200);
    const duel = (body: { name: string; entities: Linked[] }[]) =>
      facts(body.find((e) => e.name === "Duel")!.entities);

    expect({ workspace: duel(workspace.body), wiki: duel(wiki.body) }).toEqual({
      workspace: [{ displayName: "Lord Vader", age: age(19) }],
      wiki: [{ displayName: "Darth Vader", age: null }],
    });
  });

  it("gives a scene's cast the name and age at the scene's event, and none without an event", async () => {
    const work = await call("post", "/storyboard/works", {
      title: "Episode III",
      chronologicalOrder: 3,
      releaseOrder: 3,
    }).expect(201);
    const chapter = await call(
      "post",
      `/storyboard/works/${work.body.slug}/chapters`,
      { title: "Fall", sequenceNumber: 1 },
    ).expect(201);
    const atDuel = await call("post", "/storyboard/scenes", {
      chapterId: chapter.body.id,
      sequenceNumber: 1,
      povCharacterSlug: "anakin-skywalker",
      timelineEventId: events.Duel,
    }).expect(201);
    const undated = await call("post", "/storyboard/scenes", {
      chapterId: chapter.body.id,
      sequenceNumber: 2,
      povCharacterSlug: "anakin-skywalker",
    }).expect(201);

    const read = async (id: string) =>
      facts(
        (await call("get", `/storyboard/scenes/${id}`).expect(200)).body
          .characters,
      );
    const wiki = await request(app.getHttpServer())
      .get(`/v1/worlds/${slug}/works/${work.body.slug}`)
      .expect(200);

    expect({
      atDuel: await read(atDuel.body.id),
      undated: await read(undated.body.id),
      wiki: wiki.body.chapters[0].scenes.map((s: { characters: Linked[] }) =>
        facts(s.characters),
      ),
    }).toEqual({
      atDuel: [{ displayName: "Lord Vader", age: age(19) }],
      undated: [{ displayName: null, age: null }],
      wiki: [
        // The wiki leaves out the secret Lord Vader.
        [{ displayName: "Darth Vader", age: age(19) }],
        [{ displayName: null, age: null }],
      ],
    });
  });

  /**
   * A fresh world with one character linked to every event, its status
   * changes at the named events; returns each event's age for it, by name.
   */
  async function agesIn(
    events: { name: string; date?: string; dateValue?: number }[],
    statuses: [string, string][],
    config?: object,
  ) {
    const res = await request(app.getHttpServer())
      .post("/v1/projects")
      .set("Cookie", cookie)
      .set("x-csrf-token", csrf)
      .send({ name: `World ${Math.random()}` })
      .expect(201);
    slug = res.body.slug;
    if (config) await call("put", "/timeline-config", config).expect(200);
    const byName: Record<string, string> = {};
    for (const [i, event] of events.entries()) {
      const created = await call("post", "/timeline", {
        ...event,
        date: event.date ?? `Year ${event.dateValue}`,
        sortOrder: i,
      }).expect(201);
      byName[event.name] = created.body.id;
    }
    await call("post", "/entities", {
      type: "CHARACTER",
      name: "Rey",
      statuses: statuses.map(([status, at]) => ({
        status,
        eventId: byName[at],
      })),
    }).expect(201);
    for (const id of Object.values(byName)) {
      await call("patch", `/timeline/${id}`, { entitySlugs: ["rey"] }).expect(
        200,
      );
    }
    const timeline = await call("get", "/timeline").expect(200);
    return Object.fromEntries(
      timeline.body.map((e: { name: string; entities: Linked[] }) => [
        e.name,
        e.entities[0]!.entity.age,
      ]),
    );
  }

  const ended = (years: number, endDate: string) => ({
    kind: "character",
    years,
    ended: true,
    endDate,
    endsOnDay: true,
  });

  it("gives an event at the birth age 0, and an event at the death the age then", async () => {
    expect(
      await agesIn(
        [
          { name: "Birth", date: "0001-03-01" },
          { name: "Death", date: "0030-03-01" },
          { name: "After", date: "0040-03-01" },
        ],
        [
          ["Born", "Birth"],
          ["Deceased", "Death"],
        ],
      ),
    ).toEqual({
      Birth: age(0),
      // At the death itself the character is still counted as alive.
      Death: age(29),
      After: ended(29, "0030-03-01"),
    });
  });

  it("stops the age between a death and a return, and counts on after the return", async () => {
    expect(
      await agesIn(
        [
          { name: "Birth", date: "0001-03-01" },
          { name: "Death", date: "0030-03-01" },
          { name: "Gone", date: "0031-03-01" },
          { name: "Return", date: "0032-03-01" },
          { name: "Later", date: "0035-03-01" },
        ],
        [
          ["Born", "Birth"],
          ["Deceased", "Death"],
          ["Alive", "Return"],
        ],
      ),
    ).toEqual({
      Birth: age(0),
      Death: age(29),
      Gone: ended(29, "0030-03-01"),
      Return: age(31),
      Later: age(34),
    });
  });

  it("counts a year only from the anniversary of the birth date", async () => {
    expect(
      await agesIn(
        [
          { name: "Birth", date: "0001-06-15" },
          { name: "Eve", date: "0021-06-14" },
          { name: "Anniversary", date: "0021-06-15" },
        ],
        [["Born", "Birth"]],
      ),
    ).toEqual({ Birth: age(0), Eve: age(19), Anniversary: age(20) });
  });

  it.each(["before", "after"])(
    "counts one year from 1 BBY to 0 ABY with year 0 on the %s side",
    async (zeroSide) => {
      expect(
        await agesIn(
          [
            { name: "Birth", dateValue: -1 },
            { name: "Zero", dateValue: 0 },
          ],
          [["Born", "Birth"]],
          {
            timelineMode: "custom",
            timelineStart: -10,
            timelineEnd: 10,
            timelineLabelSuffix: " ABY",
            timelineBeforeZeroSuffix: " BBY",
            timelineZeroSide: zeroSide,
          },
        ),
      ).toEqual({ Birth: age(0), Zero: age(1) });
    },
  );
});
