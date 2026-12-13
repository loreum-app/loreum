import { describe, it, expect, beforeAll, afterAll } from "vitest";
import request from "supertest";
import { INestApplication } from "@nestjs/common";
import { TestingModule } from "@nestjs/testing";
import { PrismaService } from "../prisma/prisma.service";
import {
  createTestApp,
  createAuthenticatedUser,
  cleanDatabase,
} from "../test/helpers";

/*
 * A world whose wiki shows the story up to 0020-01-01. Every record after
 * the cutoff has "SPOILER" in its name, and the one event that runs past the
 * cutoff ends on 0030-05-05, so neither may appear in any public response.
 */
describe("Public wiki story cutoff (integration)", () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let module: TestingModule;
  let cookie: string;
  let csrf: string;
  let slug: string;
  const ids: Record<string, string> = {};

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

  const wiki = (path: string) =>
    request(app.getHttpServer()).get(`/v1/worlds/${slug}${path}`);

  beforeAll(async () => {
    ({ app, prisma, module } = await createTestApp());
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

    await call("post", "/timeline/eras", {
      name: "Old Age",
      startDate: 0,
      endDate: 50,
    }).expect(201);
    await call("post", "/timeline/eras", {
      name: "SPOILER Future Age",
      startDate: 30,
      endDate: 40,
    }).expect(201);
    for (const [key, body] of [
      ["birth", { name: "Birth", date: "0001-01-01" }],
      ["war", { name: "Long War", date: "0010-01-01", endDate: "0030-05-05" }],
      ["final", { name: "SPOILER Final Battle", date: "0025-01-01" }],
    ] as const) {
      const res = await call("post", "/timeline", {
        ...body,
        sortOrder: 1,
      }).expect(201);
      ids[key] = res.body.id;
    }
    await call("post", "/entities", {
      type: "CHARACTER",
      name: "Anakin",
      names: [{ name: "SPOILERNAME Vader", start: { eventId: ids.final } }],
      statuses: [
        { status: "Born", eventId: ids.birth },
        { status: "SPOILERSTATUS Fallen", eventId: ids.final },
      ],
    }).expect(201);
    await call("post", "/entities", { type: "CHARACTER", name: "Obi" }).expect(
      201,
    );
    for (const name of ["war", "final"]) {
      await call("patch", `/timeline/${ids[name]}`, {
        entitySlugs: ["anakin"],
      }).expect(200);
    }
    await call("post", "/relationships", {
      sourceEntitySlug: "anakin",
      targetEntitySlug: "obi",
      label: "Apprentice of",
      targetLabel: "Master of",
      start: { eventId: ids.birth },
      end: { eventId: ids.final },
    }).expect(201);
    await call("post", "/relationships", {
      sourceEntitySlug: "obi",
      targetEntitySlug: "anakin",
      label: "SPOILERREL Enemy of",
      targetLabel: "SPOILERREL Enemy of",
      start: { eventId: ids.final },
    }).expect(201);
    await call("post", "/lore", {
      title: "SPOILERLORE The Fall",
      content: "How it ended.",
      timelineEventId: ids.final,
    }).expect(201);
    await call("post", "/lore", {
      title: "Saga",
      content: "Mentions [[Anakin]] at the [[Long War]].",
    }).expect(201);
    await call("post", "/storyboard/plotlines", { name: "The Fall" }).expect(
      201,
    );
    await call("post", "/storyboard/plotlines/the-fall/points", {
      title: "SPOILERPOINT Betrayal",
      timelineEventId: ids.final,
    }).expect(201);
    const work = await call("post", "/storyboard/works", {
      title: "Book",
      chronologicalOrder: 1,
      releaseOrder: 1,
    }).expect(201);
    const chapter = await call(
      "post",
      `/storyboard/works/${work.body.slug}/chapters`,
      { title: "One", sequenceNumber: 1 },
    ).expect(201);
    for (const [n, title, event] of [
      [1, "Early", ids.war],
      [2, "SPOILERSCENE Duel", ids.final],
    ] as const) {
      await call("post", "/storyboard/scenes", {
        chapterId: chapter.body.id,
        sequenceNumber: n,
        title,
        timelineEventId: event,
        povCharacterSlug: "anakin",
      }).expect(201);
    }

    await call("put", "/timeline-config", {
      publicUntil: { date: "0020-01-01" },
    }).expect(200);
  });

  afterAll(async () => {
    await cleanDatabase(prisma);
    await app.close();
  });

  it("leaves everything after the cutoff out of every public response", async () => {
    const paths = [
      "",
      "/search-index",
      "/entities",
      "/entities/anakin",
      "/entities/obi",
      "/relationships",
      "/timeline",
      "/eras",
      "/lore",
      "/lore-categories",
      "/lore/saga",
      "/storyboard",
      "/plotlines/the-fall",
      "/works/book",
      "/galaxy",
      `/references/backlinks?targetModel=Entity&targetId=${(await call("get", "/entities/anakin")).body.id}`,
    ];
    const leaks: string[] = [];
    for (const path of paths) {
      const res = await wiki(path).expect(200);
      const text = JSON.stringify(res.body);
      if (text.includes("SPOILER")) leaks.push(`${path}: SPOILER`);
      if (text.includes("0030-05-05")) leaks.push(`${path}: event end`);
    }

    expect(leaks).toEqual([]);
  });

  it("shows records that run past the cutoff as still running", async () => {
    const [timeline, eras, relationships] = await Promise.all([
      wiki("/timeline").expect(200),
      wiki("/eras").expect(200),
      wiki("/relationships").expect(200),
    ]);

    expect({
      events: timeline.body.map((e: { name: string; endDate: unknown }) => [
        e.name,
        e.endDate,
      ]),
      eras: eras.body.map((e: { name: string; endDate: unknown }) => [
        e.name,
        e.endDate,
      ]),
      relationships: relationships.body.map(
        (r: { label: string; end: unknown }) => [r.label, r.end],
      ),
    }).toEqual({
      events: [
        ["Birth", null],
        ["Long War", null],
      ],
      eras: [["Old Age", null]],
      relationships: [["Apprentice of", null]],
    });
  });

  it("gives the entity's state as of the cutoff", async () => {
    const res = await wiki("/entities/anakin").expect(200);

    expect({
      asOf: res.body.asOf,
      statuses: res.body.statuses.map((s: { status: string }) => s.status),
      names: res.body.names,
    }).toEqual({
      asOf: {
        date: "0020-01-01",
        displayName: null,
        age: { kind: "character", years: 19, ended: false, endDate: null },
      },
      statuses: ["Born"],
      names: [],
    });
  });

  it("refuses hidden lore, hidden-name addresses, and leaves hidden targets unresolved", async () => {
    await wiki("/lore/spoilerlore-the-fall").expect(404);
    await wiki("/entities/spoilername-vader").expect(404);
    const resolved = await wiki(
      `/references/resolve?target=${encodeURIComponent("SPOILERNAME Vader")}&target=${encodeURIComponent("SPOILER Final Battle")}&target=Anakin`,
    ).expect(200);

    expect(
      Object.fromEntries(
        Object.entries(resolved.body).map(([k, v]) => [
          k,
          (v as { status: string }).status,
        ]),
      ),
    ).toEqual({
      "SPOILERNAME Vader": "unresolved",
      "SPOILER Final Battle": "unresolved",
      Anakin: "resolved",
    });
  });

  it("keeps showing everything in the workspace", async () => {
    const timeline = await call("get", "/timeline").expect(200);

    expect(timeline.body.map((e: { name: string }) => e.name)).toContain(
      "SPOILER Final Battle",
    );
  });

  it("counts only what the wiki shows and states the cutoff", async () => {
    const res = await wiki("").expect(200);

    expect({
      publicUntil: res.body.publicUntil,
      counts: res.body.counts,
    }).toEqual({
      publicUntil: "0020-01-01",
      counts: {
        lore: 1,
        events: 2,
        eras: 1,
        relationships: 1,
        plotlines: 1,
        works: 1,
      },
    });
  });

  // Last: it adds an article the other tests don't expect.
  it("leaves a mention through a later name out of the public backlinks", async () => {
    // Text is shown as written, so this article's own words name him; what
    // the cutoff withholds is the link and the backlink.
    await call("post", "/lore", {
      title: "Notes",
      content: "A note on [[SPOILERNAME Vader]].",
    }).expect(201);
    const anakin = await call("get", "/entities/anakin").expect(200);

    const [publicLinks, workspaceLinks] = await Promise.all([
      wiki(
        `/references/backlinks?targetModel=Entity&targetId=${anakin.body.id}`,
      ).expect(200),
      call(
        "get",
        `/references/backlinks?targetModel=Entity&targetId=${anakin.body.id}`,
      ).expect(200),
    ]);

    const titles = (body: { source: { title: string } }[]) =>
      body.map((b) => b.source.title).sort();
    expect({
      wiki: titles(publicLinks.body),
      workspace: titles(workspaceLinks.body),
    }).toEqual({
      wiki: ["Saga"],
      workspace: ["Notes", "Saga"],
    });
  });
});
