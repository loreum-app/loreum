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

  function call(method: "get" | "post" | "patch", path: string, body?: object) {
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
      Duel: [{ displayName: "Darth Vader", age: age(19) }],
    });
  });

  it("leaves secret names and statuses out of names and ages on the public wiki", async () => {
    await call("patch", "/entities/anakin-skywalker", {
      names: [
        { name: "Darth Vader", start: { eventId: events.Fall } },
        { name: "Lord Vader", start: { eventId: events.Duel } },
      ],
    }).expect(200);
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
      workspace: [{ displayName: "Darth Vader", age: age(19) }],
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
      atDuel: [{ displayName: "Darth Vader", age: age(19) }],
      undated: [{ displayName: null, age: null }],
      wiki: [
        [{ displayName: "Darth Vader", age: age(19) }],
        [{ displayName: null, age: null }],
      ],
    });
  });
});
