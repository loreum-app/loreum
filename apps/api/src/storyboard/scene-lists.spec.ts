import { describe, it, expect, beforeAll, afterAll, beforeEach } from "vitest";
import request from "supertest";
import { INestApplication } from "@nestjs/common";
import { TestingModule } from "@nestjs/testing";
import { PrismaService } from "../prisma/prisma.service";
import { ApiKeysService } from "../api-keys/api-keys.service";
import {
  createTestApp,
  createAuthenticatedUser,
  cleanDatabase,
} from "../test/helpers";
import { TestMcpClient } from "../test/mcp-client";

interface SceneView {
  location: { slug: string } | null;
  plotline: { slug: string } | null;
  locations: { slug: string }[];
  plotlines: { slug: string }[];
  characters: { isPov: boolean; entity: { slug: string } }[];
}

describe("Scenes with several locations, plotlines and POVs (integration)", () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let module: TestingModule;
  let cookie: string;
  let csrf: string;
  let slug: string;
  let mcp: TestMcpClient;
  let chapterId: string;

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
    const key = await module
      .get(ApiKeysService)
      .create(project.body.id, auth.user.id, {
        name: "rw",
        permissions: "READ_WRITE",
      });
    mcp = new TestMcpClient(app, `/v1/mcp/${slug}`, key.key);
    for (const [type, name] of [
      ["LOCATION", "Mustafar"],
      ["LOCATION", "Polis Massa"],
      ["LOCATION", "Coruscant"],
      ["CHARACTER", "Obi-Wan"],
      ["CHARACTER", "Anakin"],
      ["CHARACTER", "Padme"],
    ]) {
      await call("post", "/entities", { type, name }).expect(201);
    }
    for (const name of ["The Fall", "The Rise"]) {
      await call("post", "/storyboard/plotlines", { name }).expect(201);
    }
    const work = await call("post", "/storyboard/works", {
      title: "Episode III",
      chronologicalOrder: 3,
      releaseOrder: 3,
    }).expect(201);
    const chapter = await call(
      "post",
      `/storyboard/works/${work.body.slug}/chapters`,
      { title: "Duel", sequenceNumber: 1 },
    ).expect(201);
    chapterId = chapter.body.id;
  });

  function call(
    method: "get" | "post" | "patch" | "delete",
    path: string,
    body?: object,
  ) {
    const req = request(app.getHttpServer())
      [method](`/v1/projects/${slug}${path}`)
      .set("Cookie", cookie)
      .set("x-csrf-token", csrf);
    return body ? req.send(body) : req;
  }

  async function read(sceneId: string) {
    const res = await call("get", `/storyboard/scenes/${sceneId}`).expect(200);
    const scene = res.body as SceneView;
    return {
      location: scene.location?.slug ?? null,
      plotline: scene.plotline?.slug ?? null,
      locations: scene.locations.map((l) => l.slug),
      plotlines: scene.plotlines.map((p) => p.slug),
      povs: scene.characters
        .filter((c) => c.isPov)
        .map((c) => c.entity.slug)
        .sort(),
    };
  }

  /** Everyone in the scene, by slug. */
  async function cast(sceneId: string) {
    const rows = await prisma.sceneCharacter.findMany({
      where: { sceneId },
      orderBy: { entity: { slug: "asc" } },
      select: { isPov: true, role: true, entity: { select: { slug: true } } },
    });
    return rows.map(({ entity, isPov, role }) => ({
      slug: entity.slug,
      isPov,
      role,
    }));
  }

  async function duel(extra: object = {}) {
    const res = await call("post", "/storyboard/scenes", {
      chapterId,
      sequenceNumber: 1,
      title: "Duel",
      locationSlugs: ["mustafar", "polis-massa"],
      plotlineSlugs: ["the-fall", "the-rise"],
      povCharacterSlugs: ["obi-wan", "anakin"],
      ...extra,
    }).expect(201);
    return res.body.id as string;
  }

  it("keeps every location, plotline and POV in order, with the first as the main one", async () => {
    const id = await duel();

    expect(await read(id)).toEqual({
      location: "mustafar",
      plotline: "the-fall",
      locations: ["mustafar", "polis-massa"],
      plotlines: ["the-fall", "the-rise"],
      povs: ["anakin", "obi-wan"],
    });
  });

  it("sets only the main location with locationSlug, keeping the others listed once", async () => {
    const id = await duel();

    await call("patch", `/storyboard/scenes/${id}`, {
      locationSlug: "polis-massa",
    }).expect(200);

    expect((await read(id)).locations).toEqual(["polis-massa"]);

    await call("patch", `/storyboard/scenes/${id}`, {
      locationSlugs: ["coruscant", "mustafar", "polis-massa"],
    }).expect(200);
    await call("patch", `/storyboard/scenes/${id}`, {
      locationSlug: "mustafar",
    }).expect(200);

    expect((await read(id)).locations).toEqual(["mustafar", "polis-massa"]);
  });

  it("clears every location, plotline and POV with empty lists", async () => {
    const id = await duel();

    await call("patch", `/storyboard/scenes/${id}`, {
      locationSlugs: [],
      plotlineSlugs: [],
      povCharacterSlugs: [],
    }).expect(200);

    expect(await read(id)).toEqual({
      location: null,
      plotline: null,
      locations: [],
      plotlines: [],
      povs: [],
    });
  });

  it("refuses a list sent with its single field, a repeated entry, and a character as a location", async () => {
    const id = await duel();

    const responses = await Promise.all([
      call("patch", `/storyboard/scenes/${id}`, {
        locationSlugs: ["coruscant"],
        locationSlug: "mustafar",
      }),
      call("patch", `/storyboard/scenes/${id}`, {
        plotlineSlugs: ["the-fall", "the-fall"],
      }),
      call("patch", `/storyboard/scenes/${id}`, {
        locationSlugs: ["obi-wan"],
      }),
    ]);

    expect(responses.map((r) => [r.status, r.body.message])).toEqual([
      [
        400,
        "Send either locationSlugs (every one) or locationSlug (the main one), not both.",
      ],
      [400, 'plotlineSlugs lists "the-fall" twice.'],
      [400, expect.stringContaining("obi-wan")],
    ]);
    expect((await read(id)).locations).toEqual(["mustafar", "polis-massa"]);
  });

  it("undo of an edit puts back the earlier lists", async () => {
    const id = await duel();
    await call("patch", `/storyboard/scenes/${id}`, {
      locationSlugs: ["coruscant"],
      plotlineSlugs: ["the-rise"],
    }).expect(200);

    const history = await call(
      "get",
      `/history?targetModel=Scene&targetId=${id}`,
    ).expect(200);
    await call("post", `/history/${history.body.entries[0].id}/undo`).expect(
      200,
    );

    expect(await read(id)).toMatchObject({
      locations: ["mustafar", "polis-massa"],
      plotlines: ["the-fall", "the-rise"],
    });
  });

  it("makes the next location and plotline the main ones when the main ones are cleared", async () => {
    const id = await duel();

    await call("patch", `/storyboard/scenes/${id}`, {
      locationSlug: null,
      plotlineSlug: null,
    }).expect(200);

    expect(await read(id)).toEqual({
      location: "polis-massa",
      plotline: "the-rise",
      locations: ["polis-massa"],
      plotlines: ["the-rise"],
      povs: ["anakin", "obi-wan"],
    });
  });

  it("makes the next location the main one when the main location is deleted, and undo puts it back", async () => {
    const id = await duel();
    const mustafar = await call("get", "/entities/mustafar").expect(200);

    await call("delete", "/entities/mustafar").expect(204);
    const afterDelete = await read(id);
    const history = await call(
      "get",
      `/history?targetModel=Entity&targetId=${mustafar.body.id}`,
    ).expect(200);
    await call("post", `/history/${history.body.entries[0].id}/undo`).expect(
      200,
    );

    expect({ afterDelete, afterUndo: await read(id) }).toEqual({
      afterDelete: {
        location: "polis-massa",
        plotline: "the-fall",
        locations: ["polis-massa"],
        plotlines: ["the-fall", "the-rise"],
        povs: ["anakin", "obi-wan"],
      },
      afterUndo: {
        location: "mustafar",
        plotline: "the-fall",
        locations: ["mustafar", "polis-massa"],
        plotlines: ["the-fall", "the-rise"],
        povs: ["anakin", "obi-wan"],
      },
    });
  });

  it("makes the next plotline the main one when the main plotline is deleted, and undo puts it back", async () => {
    const id = await duel();
    const fall = await call("get", "/storyboard/plotlines/the-fall").expect(
      200,
    );

    await call("delete", "/storyboard/plotlines/the-fall").expect(204);
    const afterDelete = await read(id);
    const history = await call(
      "get",
      `/history?targetModel=Plotline&targetId=${fall.body.id}`,
    ).expect(200);
    await call("post", `/history/${history.body.entries[0].id}/undo`).expect(
      200,
    );

    expect({ afterDelete, afterUndo: await read(id) }).toEqual({
      afterDelete: {
        location: "mustafar",
        plotline: "the-rise",
        locations: ["mustafar", "polis-massa"],
        plotlines: ["the-rise"],
        povs: ["anakin", "obi-wan"],
      },
      afterUndo: {
        location: "mustafar",
        plotline: "the-fall",
        locations: ["mustafar", "polis-massa"],
        plotlines: ["the-fall", "the-rise"],
        povs: ["anakin", "obi-wan"],
      },
    });
  });

  it("drops a deleted extra location and plotline from the lists, and undoing the deletes brings them back", async () => {
    const id = await duel();
    const polis = await call("get", "/entities/polis-massa").expect(200);
    const rise = await call("get", "/storyboard/plotlines/the-rise").expect(
      200,
    );

    await call("delete", "/entities/polis-massa").expect(204);
    await call("delete", "/storyboard/plotlines/the-rise").expect(204);
    const afterDelete = await read(id);
    for (const [model, targetId] of [
      ["Plotline", rise.body.id],
      ["Entity", polis.body.id],
    ]) {
      const history = await call(
        "get",
        `/history?targetModel=${model}&targetId=${targetId}`,
      ).expect(200);
      await call("post", `/history/${history.body.entries[0].id}/undo`).expect(
        200,
      );
    }

    expect([afterDelete.locations, afterDelete.plotlines]).toEqual([
      ["mustafar"],
      ["the-fall"],
    ]);
    expect(await read(id)).toMatchObject({
      locations: ["mustafar", "polis-massa"],
      plotlines: ["the-fall", "the-rise"],
    });
  });

  it("keeps what each character does in the scene when the cast is saved again", async () => {
    const id = await duel({ characterSlugs: ["padme"] });
    await prisma.sceneCharacter.updateMany({
      where: { sceneId: id },
      data: { role: "Duelist" },
    });

    await call("patch", `/storyboard/scenes/${id}`, {
      povCharacterSlugs: ["padme"],
      characterSlugs: ["obi-wan"],
    }).expect(200);

    expect(await cast(id)).toEqual([
      { slug: "obi-wan", isPov: false, role: "Duelist" },
      { slug: "padme", isPov: true, role: "Duelist" },
    ]);
  });

  it("keeps the others in the cast when only the POV characters are sent, and the other way around", async () => {
    const id = await duel({ characterSlugs: ["padme"] });

    await call("patch", `/storyboard/scenes/${id}`, {
      povCharacterSlug: "anakin",
    }).expect(200);
    const afterPov = await cast(id);
    await call("patch", `/storyboard/scenes/${id}`, {
      characterSlugs: ["obi-wan", "anakin"],
    }).expect(200);

    expect({ afterPov, afterCast: await cast(id) }).toEqual({
      afterPov: [
        { slug: "anakin", isPov: true, role: null },
        { slug: "padme", isPov: false, role: null },
      ],
      afterCast: [
        { slug: "anakin", isPov: true, role: null },
        { slug: "obi-wan", isPov: false, role: null },
      ],
    });
  });

  it("sets the lists through MCP update_scene", async () => {
    const id = await duel();

    const res = await mcp.run("update_scene", {
      sceneId: id,
      locationSlugs: ["coruscant", "mustafar"],
      povCharacterSlugs: ["obi-wan"],
    });

    expect(res.ok, res.text).toBe(true);
    expect(await read(id)).toEqual({
      location: "coruscant",
      plotline: "the-fall",
      locations: ["coruscant", "mustafar"],
      plotlines: ["the-fall", "the-rise"],
      povs: ["obi-wan"],
    });
  });

  it("shows every location and plotline on the public wiki, and the scene on each location's page", async () => {
    await duel();

    const work = await request(app.getHttpServer())
      .get(`/v1/worlds/${slug}/works/episode-iii`)
      .expect(200);
    const polis = await request(app.getHttpServer())
      .get(`/v1/worlds/${slug}/entities/polis-massa`)
      .expect(200);
    const overview = await request(app.getHttpServer())
      .get(`/v1/worlds/${slug}/storyboard`)
      .expect(200);

    const scene = work.body.chapters[0].scenes[0];
    expect({
      locations: scene.locations.map((l: { slug: string }) => l.slug),
      plotlines: scene.plotlines.map((p: { slug: string }) => p.slug),
      settingOf: polis.body.locationScenes.map(
        (s: { title: string }) => s.title,
      ),
      overview: overview.body.works[0].chapters[0].scenes[0].locations.map(
        (l: { slug: string }) => l.slug,
      ),
    }).toEqual({
      locations: ["mustafar", "polis-massa"],
      plotlines: ["the-fall", "the-rise"],
      settingOf: ["Duel"],
      overview: ["mustafar", "polis-massa"],
    });
  });
});
