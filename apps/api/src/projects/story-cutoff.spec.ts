import {
  describe,
  it,
  expect,
  beforeAll,
  afterAll,
  onTestFinished,
} from "vitest";
import request from "supertest";
import { INestApplication } from "@nestjs/common";
import { TestingModule } from "@nestjs/testing";
import { backfillNameSlugs } from "../maintenance/name-slug-backfill";
import { PrismaService } from "../prisma/prisma.service";
import {
  createTestApp,
  createAuthenticatedUser,
  cleanDatabase,
} from "../test/helpers";
import { TEST_CALENDAR } from "../test/invented-calendar";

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
      [
        "war",
        {
          name: "Long War",
          date: "0010-01-01",
          endDate: "0030-05-05",
          periodStart: "Early days",
          periodEnd: "SPOILERPERIOD The end",
        },
      ],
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

    // Goes by Senator Palpatine at the cutoff. Its main name is a later one,
    // and sorts first, so an order by main name shows; it was renamed, so
    // it has a former address; and Darth Sidious starts after the cutoff.
    const emperor = await call("post", "/entities", {
      type: "CHARACTER",
      name: "Aaron Old",
      names: [
        {
          name: "Senator Palpatine",
          start: { eventId: ids.birth },
          end: { eventId: ids.final },
        },
        { name: "Darth Sidious", start: { eventId: ids.final } },
      ],
    }).expect(201);
    ids.emperor = emperor.body.id;
    await call("patch", "/entities/aaron-old", {
      name: "Aaron Emperor",
    }).expect(200);
    // Born after the cutoff, but linked to an event before it.
    await call("post", "/entities", {
      type: "CHARACTER",
      name: "SPOILERBORN Kylo",
      statuses: [{ status: "Born", eventId: ids.final }],
    }).expect(201);
    await call("patch", `/timeline/${ids.war}`, {
      entitySlugs: ["anakin", "aaron-emperor", "spoilerborn-kylo"],
    }).expect(200);
    for (const [source, target] of [
      ["aaron-emperor", "anakin"],
      ["spoilerborn-kylo", "obi"],
    ]) {
      await call("post", "/relationships", {
        sourceEntitySlug: source,
        targetEntitySlug: target,
        label: "Knows",
        targetLabel: "Knows",
        start: { eventId: ids.birth },
      }).expect(201);
    }
    await call("patch", "/lore/saga", {
      entitySlugs: ["aaron-emperor", "spoilerborn-kylo"],
    }).expect(200);

    // A region whose borders change after the cutoff, and one drawn after it.
    const map = await prisma.map.create({
      data: {
        projectId: project.body.id,
        name: "Realms",
        slug: "realms",
        width: 3,
        height: 2,
      },
    });
    const triangle = [
      { x: 0.1, y: 0.1 },
      { x: 0.2, y: 0.1 },
      { x: 0.2, y: 0.2 },
    ];
    const later = {
      points: [...triangle, { x: 0.1, y: 0.73219 }],
      start: { eventId: ids.final },
    };
    await call("patch", `/maps/${map.slug}/regions`, {
      regions: [
        {
          name: "Old Realm",
          color: "red",
          shapes: [{ points: triangle }, later],
        },
        { name: "SPOILERREGION Empire", color: "red", shapes: [later] },
      ],
    }).expect(200);

    ids.anakin = (await call("get", "/entities/anakin")).body.id;
    await call("put", "/timeline-config", {
      timelineStart: 0,
      timelineEnd: 100,
      publicUntil: { date: "0020-01-01" },
      // The map's opening range runs past the cutoff.
      mapRange: { start: 5, end: 77.125 },
    }).expect(200);
  });

  afterAll(async () => {
    await cleanDatabase(prisma);
    await app.close();
  });

  /** Every public read of the world, for checks that hold for all of them. */
  const publicPaths = () => [
    "",
    "/search-index",
    "/entities",
    "/entities/anakin",
    "/entities/obi",
    "/entities/senator-palpatine",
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
    "/maps",
    "/maps/realms",
    `/references/backlinks?targetModel=Entity&targetId=${ids.anakin}`,
    `/references/backlinks?targetModel=Entity&targetId=${ids.emperor}`,
  ];

  it("names no record, name, or address from after the cutoff in any public response", async () => {
    // Exactly the values a later record, name, or end would show.
    const later = [
      "SPOILER",
      "spoiler",
      "Aaron",
      "aaron-",
      "Sidious",
      "sidious",
      "0030-05-05",
      "77.125",
      "0.73219",
    ];
    const leaks: string[] = [];
    for (const path of publicPaths()) {
      const text = JSON.stringify((await wiki(path).expect(200)).body);
      for (const value of later) {
        if (text.includes(value)) leaks.push(`${path}: ${value}`);
      }
    }

    expect(leaks).toEqual([]);
  });

  it("answers only at the address of the name an entity goes by at the cutoff", async () => {
    const statuses = await Promise.all(
      [
        "senator-palpatine",
        "aaron-emperor",
        "aaron-old",
        "darth-sidious",
        "spoilerborn-kylo",
      ].map(async (address) => [
        address,
        (await wiki(`/entities/${address}`)).status,
      ]),
    );

    expect(statuses).toEqual([
      ["senator-palpatine", 200],
      ["aaron-emperor", 404],
      ["aaron-old", 404],
      ["darth-sidious", 404],
      ["spoilerborn-kylo", 404],
    ]);
  });

  it("links an entity only by a name it has by the cutoff", async () => {
    const targets = [
      "Aaron Emperor",
      "Darth Sidious",
      "SPOILERBORN Kylo",
      "Senator Palpatine",
    ];
    const res = await wiki(
      `/references/resolve?${targets.map((t) => `target=${encodeURIComponent(t)}`).join("&")}`,
    ).expect(200);

    expect(
      targets.map((t) => {
        const r = res.body[t] as {
          status: string;
          target?: { id: string; name: string; slug: string };
        };
        return [
          t,
          r.status,
          r.target && [r.target.id, r.target.name, r.target.slug],
        ];
      }),
    ).toEqual([
      ["Aaron Emperor", "unresolved", undefined],
      ["Darth Sidious", "unresolved", undefined],
      ["SPOILERBORN Kylo", "unresolved", undefined],
      [
        "Senator Palpatine",
        "resolved",
        [ids.emperor, "Senator Palpatine", "senator-palpatine"],
      ],
    ]);
  });

  it("counts only the entities the wiki shows", async () => {
    const [overview, lore] = await Promise.all([
      wiki("").expect(200),
      wiki("/lore").expect(200),
    ]);

    expect({
      types: overview.body.types.map((t: { label: string; count: number }) => [
        t.label,
        t.count,
      ]),
      saga: lore.body.find((a: { slug: string }) => a.slug === "saga")._count,
    }).toEqual({
      types: [
        ["Characters", 3],
        ["Locations", 0],
        ["Organizations", 0],
      ],
      saga: { entities: 1 },
    });
  });

  it("ends the timeline's range at the cutoff", async () => {
    const [overview, galaxy] = await Promise.all([
      wiki("").expect(200),
      wiki("/galaxy").expect(200),
    ]);

    expect({
      overview: [overview.body.calendar.start, overview.body.calendar.end],
      galaxy: [
        galaxy.body.calendar.timelineStart,
        galaxy.body.calendar.timelineEnd,
        galaxy.body.range,
        galaxy.body.calendar.mapRange,
      ],
    }).toEqual({
      overview: [0, 20],
      galaxy: [0, 20, { start: 0, end: 20 }, { start: 5, end: 20 }],
    });
  });

  it("leaves the map's opening range off the public map when it starts after the cutoff", async () => {
    await call("put", "/timeline-config", {
      mapRange: { start: 30, end: 77.125 },
    }).expect(200);
    onTestFinished(async () => {
      await call("put", "/timeline-config", {
        mapRange: { start: 5, end: 77.125 },
      }).expect(200);
    });

    const [publicMap, workspaceMap] = await Promise.all([
      wiki("/galaxy").expect(200),
      call("get", "/galaxy").expect(200),
    ]);

    expect([
      publicMap.body.calendar.mapRange,
      workspaceMap.body.calendar.mapRange,
    ]).toEqual([null, { start: 30, end: 77.125 }]);
  });

  it("orders entities by the names they go by at the cutoff", async () => {
    const [list, search, galaxy] = await Promise.all([
      wiki("/entities").expect(200),
      wiki("/search-index").expect(200),
      wiki("/galaxy").expect(200),
    ]);
    const shown = ["Anakin", "Obi", "Senator Palpatine"];

    expect({
      list: list.body.map((e: { name: string }) => e.name),
      search: search.body
        .filter((e: { kind: string }) => e.kind === "entity")
        .map((e: { title: string }) => e.title),
      galaxy: galaxy.body.entities.map((e: { name: string }) => e.name),
    }).toEqual({ list: shown, search: shown, galaxy: shown });
  });

  it("shows an event that runs past the cutoff without any of its end", async () => {
    const res = await wiki("/timeline").expect(200);

    expect(
      res.body.find((e: { name: string }) => e.name === "Long War"),
    ).toEqual({
      id: ids.war,
      name: "Long War",
      description: null,
      date: "0010-01-01",
      dateValue: null,
      dateWritten: null,
      endDate: null,
      endDateValue: null,
      endDateWritten: null,
      periodStart: "Early days",
      periodEnd: null,
      significance: "moderate",
      sortOrder: 0,
      era: null,
      entities: [
        {
          entity: {
            id: ids.anakin,
            name: "Anakin",
            slug: "anakin",
            type: "CHARACTER",
            summary: null,
            imageUrl: null,
            imageCrop: null,
            displayName: null,
            age: { kind: "character", years: 9, ended: false, endDate: null },
          },
        },
        {
          entity: {
            id: ids.emperor,
            name: "Senator Palpatine",
            slug: "senator-palpatine",
            type: "CHARACTER",
            summary: null,
            imageUrl: null,
            imageCrop: null,
            displayName: "Senator Palpatine",
            age: null,
          },
        },
      ],
      loreArticles: [],
      statusChanges: [],
    });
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
      relationships: [
        ["Apprentice of", null],
        ["Knows", null],
      ],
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
        relationships: 2,
        plotlines: 1,
        works: 1,
        maps: 1,
      },
    });
  });

  // Last: it adds an article the other tests don't expect.
  it("leaves a mention through a later name out of the public backlinks", async () => {
    // Text is shown as written, so this article's own words name him; what
    // the cutoff withholds is the link and the backlink.
    await call("post", "/lore", {
      title: "Notes",
      content: "A note on [[SPOILERNAME Vader]] and [[Aaron Emperor]].",
    }).expect(201);
    const links = (target: string) =>
      Promise.all([
        wiki(
          `/references/backlinks?targetModel=Entity&targetId=${target}`,
        ).expect(200),
        call(
          "get",
          `/references/backlinks?targetModel=Entity&targetId=${target}`,
        ).expect(200),
      ]);
    const titles = (body: { source: { title: string } }[]) =>
      body.map((b) => b.source.title).sort();

    const [anakinWiki, anakinWorkspace] = await links(ids.anakin!);
    const [emperorWiki, emperorWorkspace] = await links(ids.emperor!);

    expect({
      anakin: [titles(anakinWiki.body), titles(anakinWorkspace.body)],
      // Linked by the later main name, so only the workspace counts it.
      emperor: [titles(emperorWiki.body), titles(emperorWorkspace.body)],
    }).toEqual({
      anakin: [["Saga"], ["Notes", "Saga"]],
      emperor: [[], ["Notes"]],
    });
  });

  it("places a custom-calendar cutoff by its value and labels it with the world's current labels", async () => {
    const world = await request(app.getHttpServer())
      .post("/v1/projects")
      .set("Cookie", cookie)
      .set("x-csrf-token", csrf)
      .send({ name: "Far Away", visibility: "PUBLIC" })
      .expect(201);
    const own = (
      method: "post" | "put" | "patch",
      path: string,
      body: object,
    ) =>
      request(app.getHttpServer())
        [method](`/v1/projects/${world.body.slug}${path}`)
        .set("Cookie", cookie)
        .set("x-csrf-token", csrf)
        .send(body);
    const config = (zeroSide: string) => ({
      timelineMode: "custom",
      timelineStart: -10,
      timelineEnd: 10,
      timelineLabelSuffix: " ABY",
      timelineBeforeZeroSuffix: " BBY",
      timelineZeroSide: zeroSide,
    });
    await own("put", "/timeline-config", {
      ...config("after"),
      publicUntil: { dateValue: 0 },
    }).expect(200);
    for (const [name, value] of [
      ["Before", -1],
      ["SPOILER After", 1],
    ] as const) {
      await own("post", "/timeline", {
        name,
        date: `${value}`,
        dateValue: value,
        sortOrder: 1,
      }).expect(201);
    }
    const read = async () => {
      const [overview, timeline] = await Promise.all([
        request(app.getHttpServer())
          .get(`/v1/worlds/${world.body.slug}`)
          .expect(200),
        request(app.getHttpServer())
          .get(`/v1/worlds/${world.body.slug}/timeline`)
          .expect(200),
      ]);
      return {
        publicUntil: overview.body.publicUntil,
        events: timeline.body.map((e: { name: string }) => e.name),
      };
    };

    const zeroAfter = await read();
    await own("put", "/timeline-config", config("before")).expect(200);
    const zeroBefore = await read();

    expect({ zeroAfter, zeroBefore }).toEqual({
      zeroAfter: { publicUntil: "0 ABY", events: ["Before"] },
      zeroBefore: { publicUntil: "0 BBY", events: ["Before"] },
    });
  });

  it("counts and sorts the worlds directory by the entities the wiki shows", async () => {
    const world = async (name: string) => {
      const res = await request(app.getHttpServer())
        .post("/v1/projects")
        .set("Cookie", cookie)
        .set("x-csrf-token", csrf)
        .send({ name, visibility: "PUBLIC" })
        .expect(201);
      return (method: "post" | "put", path: string, body: object) =>
        request(app.getHttpServer())
          [method](`/v1/projects/${res.body.slug}${path}`)
          .set("Cookie", cookie)
          .set("x-csrf-token", csrf)
          .send(body);
    };
    // Four entities, three born after its cutoff: one shows.
    const crowded = await world("Crowded Directory");
    const later = await crowded("post", "/timeline", {
      name: "Later",
      date: "0025-01-01",
      sortOrder: 1,
    }).expect(201);
    await crowded("post", "/entities", { type: "CHARACTER", name: "Seen" });
    for (const name of ["Unborn One", "Unborn Two", "Unborn Three"]) {
      await crowded("post", "/entities", {
        type: "CHARACTER",
        name,
        statuses: [{ status: "Born", eventId: later.body.id }],
      }).expect(201);
    }
    await crowded("put", "/timeline-config", {
      publicUntil: { date: "0020-01-01" },
    }).expect(200);
    // Two entities, no cutoff: both show.
    const small = await world("Small Directory");
    for (const name of ["First", "Second"]) {
      await small("post", "/entities", { type: "CHARACTER", name }).expect(201);
    }

    const res = await request(app.getHttpServer())
      .get("/v1/worlds?sort=records&limit=60")
      .expect(200);

    expect(
      res.body.worlds
        .filter((w: { name: string }) => w.name.endsWith(" Directory"))
        .map((w: { name: string; recordCount: number }) => [
          w.name,
          w.recordCount,
        ]),
    ).toEqual([
      ["Small Directory", 2],
      ["Crowded Directory", 1],
    ]);
  });

  it("gives a name saved without a slug an address of its own once the name-slug backfill runs, never the later main name's", async () => {
    const world = await request(app.getHttpServer())
      .post("/v1/projects")
      .set("Cookie", cookie)
      .set("x-csrf-token", csrf)
      .send({ name: "Old Names", visibility: "PUBLIC" })
      .expect(201);
    const own = (method: "post" | "put", path: string, body: object) =>
      request(app.getHttpServer())
        [method](`/v1/projects/${world.body.slug}${path}`)
        .set("Cookie", cookie)
        .set("x-csrf-token", csrf)
        .send(body);
    const start = await own("post", "/timeline", {
      name: "Start",
      date: "0001-01-01",
      sortOrder: 1,
    }).expect(201);
    // Another entity already has the address the name would get.
    await own("post", "/entities", { type: "CHARACTER", name: "Old Ben" });
    const kenobi = await own("post", "/entities", {
      type: "CHARACTER",
      name: "Obi-Wan Kenobi",
      names: [{ name: "Old Ben", start: { eventId: start.body.id } }],
    }).expect(201);
    // As saved before names had slugs.
    await prisma.entityName.updateMany({
      where: { entityId: kenobi.body.id },
      data: { slug: null },
    });
    await own("put", "/timeline-config", {
      publicUntil: { date: "0020-01-01" },
    }).expect(200);
    await backfillNameSlugs(prisma, { apply: true });
    const wikiOf = (path: string) =>
      request(app.getHttpServer()).get(`/v1/worlds/${world.body.slug}${path}`);

    const [computed, main, list] = await Promise.all([
      wikiOf("/entities/old-ben-1"),
      wikiOf("/entities/obi-wan-kenobi"),
      wikiOf("/entities").expect(200),
    ]);

    expect({
      computed: [computed.status, computed.body.name, computed.body.slug],
      main: main.status,
      // Two entities now share the name; their order between them is open.
      list: list.body
        .map((e: { name: string; slug: string }) => [e.name, e.slug])
        .sort(),
    }).toEqual({
      computed: [200, "Old Ben", "old-ben-1"],
      main: 404,
      list: [
        ["Old Ben", "old-ben"],
        ["Old Ben", "old-ben-1"],
      ],
    });
  });

  it("keeps the address the name-slug backfill stores for a name saved without one when a later entity takes the name", async () => {
    const world = await request(app.getHttpServer())
      .post("/v1/projects")
      .set("Cookie", cookie)
      .set("x-csrf-token", csrf)
      .send({ name: "Kept Names", visibility: "PUBLIC" })
      .expect(201);
    const own = (method: "post" | "put", path: string, body: object) =>
      request(app.getHttpServer())
        [method](`/v1/projects/${world.body.slug}${path}`)
        .set("Cookie", cookie)
        .set("x-csrf-token", csrf)
        .send(body);
    const start = await own("post", "/timeline", {
      name: "Start",
      date: "0001-01-01",
      sortOrder: 1,
    }).expect(201);
    const kenobi = await own("post", "/entities", {
      type: "CHARACTER",
      name: "Obi-Wan Kenobi",
      names: [{ name: "Old Ben", start: { eventId: start.body.id } }],
    }).expect(201);
    // As saved before names had slugs.
    await prisma.entityName.updateMany({
      where: { entityId: kenobi.body.id },
      data: { slug: null },
    });
    await own("put", "/timeline-config", {
      publicUntil: { date: "0020-01-01" },
    }).expect(200);
    await backfillNameSlugs(prisma, { apply: true });

    const stored = await prisma.entityName.findMany({
      where: { entityId: kenobi.body.id },
      select: { name: true, slug: true },
    });
    const later = await own("post", "/entities", {
      type: "CHARACTER",
      name: "Old Ben",
    }).expect(201);
    const article = await request(app.getHttpServer())
      .get(`/v1/worlds/${world.body.slug}/entities/old-ben`)
      .expect(200);

    expect({
      stored,
      later: later.body.slug,
      article: [article.body.id, article.body.name],
    }).toEqual({
      stored: [{ name: "Old Ben", slug: "old-ben" }],
      later: "old-ben-1",
      article: [kenobi.body.id, "Old Ben"],
    });
  });

  /** A public world of its own with an early event and one after its cutoff. */
  async function ownWorld(name: string) {
    const world = await request(app.getHttpServer())
      .post("/v1/projects")
      .set("Cookie", cookie)
      .set("x-csrf-token", csrf)
      .send({ name, visibility: "PUBLIC" })
      .expect(201);
    const own = (method: "post" | "put", path: string, body: object) =>
      request(app.getHttpServer())
        [method](`/v1/projects/${world.body.slug}${path}`)
        .set("Cookie", cookie)
        .set("x-csrf-token", csrf)
        .send(body);
    const early = await own("post", "/timeline", {
      name: "Early",
      date: "0001-01-01",
      sortOrder: 1,
    }).expect(201);
    const late = await own("post", "/timeline", {
      name: "SPOILER Late",
      date: "0025-01-01",
      sortOrder: 1,
    }).expect(201);
    const wikiOf = (path: string) =>
      request(app.getHttpServer()).get(`/v1/worlds/${world.body.slug}${path}`);
    return {
      own,
      wikiOf,
      earlyId: early.body.id as string,
      lateId: late.body.id as string,
    };
  }

  it("leaves a scene after the cutoff off every location it is set in, main or not", async () => {
    const { own, wikiOf, earlyId, lateId } = await ownWorld("Many Places");
    for (const name of ["Coruscant", "Mustafar"]) {
      await own("post", "/entities", { type: "LOCATION", name }).expect(201);
    }
    const work = await own("post", "/storyboard/works", {
      title: "Book",
      chronologicalOrder: 1,
      releaseOrder: 1,
    }).expect(201);
    const chapter = await own(
      "post",
      `/storyboard/works/${work.body.slug}/chapters`,
      { title: "One", sequenceNumber: 1 },
    ).expect(201);
    for (const [n, title, event] of [
      [1, "Arrival", earlyId],
      [2, "SPOILERSCENE Duel", lateId],
    ] as const) {
      await own("post", "/storyboard/scenes", {
        chapterId: chapter.body.id,
        sequenceNumber: n,
        title,
        timelineEventId: event,
        locationSlugs: ["coruscant", "mustafar"],
      }).expect(201);
    }
    await own("put", "/timeline-config", {
      publicUntil: { date: "0020-01-01" },
    }).expect(200);

    const [main, other] = await Promise.all([
      wikiOf("/entities/coruscant").expect(200),
      wikiOf("/entities/mustafar").expect(200),
    ]);

    expect(
      [main, other].map((res) =>
        res.body.locationScenes.map((scene: { title: string }) => scene.title),
      ),
    ).toEqual([["Arrival"], ["Arrival"]]);
  });

  it("links by a name's parenthetical only when the name itself could be linked at the cutoff", async () => {
    const { own, wikiOf, earlyId, lateId } = await ownWorld("Parentheses");
    // Goes by Anakin Skywalker at the cutoff; the main name comes later.
    await own("post", "/entities", {
      type: "CHARACTER",
      name: "Darth Vader (Sith Lord)",
      names: [
        {
          name: "Anakin Skywalker (Chosen One)",
          start: { eventId: earlyId },
          end: { eventId: lateId },
        },
        { name: "Lord of the Fist (Executor)", start: { eventId: lateId } },
      ],
    }).expect(201);
    await own("put", "/timeline-config", {
      publicUntil: { date: "0020-01-01" },
    }).expect(200);
    const targets = ["Sith Lord", "Executor", "Chosen One"];

    const res = await wikiOf(
      `/references/resolve?${targets.map((t) => `target=${encodeURIComponent(t)}`).join("&")}`,
    ).expect(200);

    expect(
      targets.map((t) => {
        const r = res.body[t] as { status: string; target?: { name: string } };
        return [t, r.status, r.target?.name];
      }),
    ).toEqual([
      ["Sith Lord", "unresolved", undefined],
      ["Executor", "unresolved", undefined],
      ["Chosen One", "resolved", "Anakin Skywalker (Chosen One)"],
    ]);
  });

  it("leaves an entity born after the cutoff out of the fields that link to it, and names a linked entity as it is called at the cutoff", async () => {
    const { own, wikiOf, earlyId, lateId } = await ownWorld("Field Links");
    await own("put", "/entity-schemas/CHARACTER", {
      fieldSchema: [
        { key: "rival", label: "Rival", type: "entity_ref" },
        { key: "patron", label: "Patron", type: "entity_ref" },
        { key: "title", label: "Title", type: "text" },
      ],
    }).expect(200);
    const kylo = await own("post", "/entities", {
      type: "CHARACTER",
      name: "SPOILERBORN Kylo",
      statuses: [{ status: "Born", eventId: lateId }],
    }).expect(201);
    const patron = await own("post", "/entities", {
      type: "CHARACTER",
      name: "SPOILERMAIN Sidious",
      names: [
        {
          name: "Senator Palpatine",
          start: { eventId: earlyId },
          end: { eventId: lateId },
        },
      ],
    }).expect(201);
    await own("post", "/entities", {
      type: "CHARACTER",
      name: "Rey",
      character: {
        customFields: {
          rival: "spoilerborn-kylo",
          patron: "spoilermain-sidious",
          title: "Scavenger",
        },
      },
    }).expect(201);
    await own("put", "/timeline-config", {
      publicUntil: { date: "0020-01-01" },
    }).expect(200);

    const res = await wikiOf("/entities/rey").expect(200);

    expect({
      customFields: res.body.character.customFields,
      fieldEntities: res.body.fieldEntities,
    }).toEqual({
      customFields: { rival: null, patron: patron.body.id, title: "Scavenger" },
      fieldEntities: [
        {
          id: patron.body.id,
          name: "Senator Palpatine",
          slug: "senator-palpatine",
          type: "CHARACTER",
        },
      ],
    });
    expect(JSON.stringify(res.body)).not.toContain(kylo.body.id);
  });

  it("tells no end that is a plain number inside the month of the cutoff", async () => {
    const world = await request(app.getHttpServer())
      .post("/v1/projects")
      .set("Cookie", cookie)
      .set("x-csrf-token", csrf)
      .send({ name: "Saltmere", visibility: "PUBLIC" })
      .expect(201);
    const own = (method: "post" | "put", path: string, body: object) =>
      request(app.getHttpServer())
        [method](`/v1/projects/${world.body.slug}${path}`)
        .set("Cookie", cookie)
        .set("x-csrf-token", csrf)
        .send(body);
    // Dates and settings from before the world had months.
    await own("put", "/timeline-config", {
      timelineMode: "custom",
      timelineStart: 1100,
      timelineEnd: 1182.9,
      mapRange: { start: 1150, end: 1182.9 },
    }).expect(200);
    await own("post", "/entities", {
      type: "LOCATION",
      name: "Harbor",
    }).expect(201);
    await own("post", "/timeline/eras", {
      name: "The Long Peace",
      startDate: 1100,
      endDate: 1182.9,
    }).expect(201);
    await own("post", "/timeline", {
      name: "Siege",
      date: "1180",
      dateValue: 1180,
      endDate: "1182.9",
      endDateValue: 1182.9,
      locationSlug: "harbor",
    }).expect(201);
    await prisma.map.create({
      data: {
        projectId: world.body.id,
        name: "Coast",
        slug: "coast",
        width: 3,
        height: 2,
      },
    });
    await own("put", "/maps/coast/pins/harbor", { x: 0.5, y: 0.5 });
    await own("put", "/timeline-config", {
      timelineCalendar: TEST_CALENDAR,
    }).expect(200);
    await own("put", "/timeline-config", {
      publicUntil: { dateWritten: "Frostfall 1182" },
    }).expect(200);
    const read = async (path: string) =>
      (
        await request(app.getHttpServer())
          .get(`/v1/worlds/${world.body.slug}${path}`)
          .expect(200)
      ).body;

    const [overview, galaxy, coast] = await Promise.all([
      read(""),
      read("/galaxy"),
      read("/maps/coast"),
    ]);

    // The last day of Frostfall 1182.
    const end = 1182.99;
    const told = (view: typeof galaxy) => ({
      event: [view.events[0].start, view.events[0].end],
      era: [view.eras[0].start, view.eras[0].end],
      timelineEnd: view.calendar.timelineEnd,
      mapRange: view.calendar.mapRange,
      range: view.range,
    });
    const upToCutoff = {
      event: [1180, end],
      era: [1100, end],
      timelineEnd: end,
      mapRange: { start: 1150, end },
      range: { start: 1100, end },
    };
    expect({
      publicUntilAt: overview.publicUntilAt,
      overviewEnd: overview.calendar.end,
      galaxy: told(galaxy),
      coast: told(coast),
    }).toEqual({
      publicUntilAt: end,
      overviewEnd: end,
      galaxy: upToCutoff,
      coast: upToCutoff,
    });
    for (const path of ["/timeline", "/eras", "/entities/harbor"]) {
      expect(JSON.stringify(await read(path))).not.toContain("1182.9,");
    }
  });
});
