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

interface CastEntry {
  isPov: boolean;
  entity: { slug: string };
}

describe("Scene cast over MCP and suggestions from the text (integration)", () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let module: TestingModule;
  let authCookie: string;
  let csrfToken: string;
  let projectSlug: string;
  let mcp: TestMcpClient;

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
    const key = await module
      .get(ApiKeysService)
      .create(res.body.id, auth.user.id, {
        name: "rw",
        permissions: "READ_WRITE",
      });
    mcp = new TestMcpClient(app, `/v1/mcp/${projectSlug}`, key.key);
  });

  function call(method: "get" | "post" | "patch", path: string, body?: object) {
    const req = request(app.getHttpServer())
      [method](`/v1/projects/${projectSlug}${path}`)
      .set("Cookie", authCookie)
      .set("x-csrf-token", csrfToken);
    return body ? req.send(body) : req;
  }

  async function createEntity(type: string, name: string) {
    await call("post", "/entities", { type, name }).expect(201);
  }

  async function createChapter(): Promise<string> {
    const work = await call("post", "/storyboard/works", {
      title: "Book One",
      chronologicalOrder: 1,
      releaseOrder: 1,
    }).expect(201);
    const chapter = await call(
      "post",
      `/storyboard/works/${work.body.slug}/chapters`,
      { title: "Chapter One", sequenceNumber: 1 },
    ).expect(201);
    return chapter.body.id;
  }

  async function cast(sceneId: string) {
    const res = await call("get", `/storyboard/scenes/${sceneId}`).expect(200);
    return (res.body.characters as CastEntry[])
      .map(({ isPov, entity }) => ({ slug: entity.slug, isPov }))
      .sort((a, b) => a.slug.localeCompare(b.slug));
  }

  it("casts non-POV characters and items through create_scene and update_scene", async () => {
    await createEntity("CHARACTER", "Luke Skywalker");
    await createEntity("CHARACTER", "Han Solo");
    await createEntity("ITEM", "R2-D2");
    const chapterId = await createChapter();

    const created = await mcp.run<{ id: string }>("create_scene", {
      chapterId,
      title: "Cantina",
      povCharacterSlug: "luke-skywalker",
      characterSlugs: ["han-solo", "r2-d2"],
    });
    expect(created.ok, created.text).toBe(true);
    expect(await cast(created.data.id)).toEqual([
      { slug: "han-solo", isPov: false },
      { slug: "luke-skywalker", isPov: true },
      { slug: "r2-d2", isPov: false },
    ]);

    const updated = await mcp.run("update_scene", {
      sceneId: created.data.id,
      characterSlugs: ["han-solo"],
    });
    expect(updated.ok, updated.text).toBe(true);
    expect(await cast(created.data.id)).toEqual([
      { slug: "han-solo", isPov: false },
      { slug: "luke-skywalker", isPov: true },
    ]);
  });

  it("gives each cast member's type and custom item type, so clients can link it", async () => {
    await createEntity("CHARACTER", "Luke Skywalker");
    await call("post", "/entity-types", { name: "Droids" }).expect(201);
    await call("post", "/entities", {
      type: "ITEM",
      name: "R2-D2",
      item: { itemTypeId: "droids" },
    }).expect(201);
    await createEntity("ITEM", "Lightsaber");
    const chapterId = await createChapter();
    const scene = await call("post", "/storyboard/scenes", {
      chapterId,
      sequenceNumber: 1,
      povCharacterSlug: "luke-skywalker",
      characterSlugs: ["r2-d2", "lightsaber"],
    }).expect(201);

    const res = await call("get", `/storyboard/scenes/${scene.body.id}`).expect(
      200,
    );

    const members = (
      res.body.characters as {
        entity: { slug: string; type: string; itemTypeSlug: string | null };
      }[]
    )
      .map(({ entity: { slug, type, itemTypeSlug } }) => ({
        slug,
        type,
        itemTypeSlug,
      }))
      .sort((a, b) => a.slug.localeCompare(b.slug));
    expect(members).toEqual([
      { slug: "lightsaber", type: "ITEM", itemTypeSlug: null },
      { slug: "luke-skywalker", type: "CHARACTER", itemTypeSlug: null },
      { slug: "r2-d2", type: "ITEM", itemTypeSlug: "droids" },
    ]);
  });

  it("suggests the characters and items the text links to that are not in the cast", async () => {
    await createEntity("CHARACTER", "Luke Skywalker");
    await createEntity("CHARACTER", "Leia Organa");
    await createEntity("ITEM", "R2-D2");
    await createEntity("LOCATION", "Tatooine");
    await createEntity("ORGANIZATION", "Rebel Alliance");
    const chapterId = await createChapter();
    const scene = await call("post", "/storyboard/scenes", {
      chapterId,
      sequenceNumber: 1,
      description:
        "[[Luke Skywalker]] and [[R2-D2]] cross [[Tatooine]] for the [[Rebel Alliance]].",
      content: "[[Leia Organa]] waits. [[R2-D2]] beeps. [[Nobody At All]] too.",
      povCharacterSlug: "luke-skywalker",
    }).expect(201);

    const read = await call(
      "get",
      `/storyboard/scenes/${scene.body.id}`,
    ).expect(200);
    expect(read.body.castSuggestions).toEqual([
      { id: expect.any(String), name: "R2-D2", slug: "r2-d2", type: "ITEM" },
      {
        id: expect.any(String),
        name: "Leia Organa",
        slug: "leia-organa",
        type: "CHARACTER",
      },
    ]);

    const manuscript = await mcp.run<{
      castSuggestions: { slug: string }[];
    }>("get_scene_manuscript", { sceneId: scene.body.id });
    expect(manuscript.data.castSuggestions.map((s) => s.slug)).toEqual([
      "r2-d2",
      "leia-organa",
    ]);
  });

  async function sceneWith(description: string): Promise<string> {
    const chapterId = await createChapter();
    const scene = await call("post", "/storyboard/scenes", {
      chapterId,
      sequenceNumber: 1,
      description,
    }).expect(201);
    return scene.body.id;
  }

  const leiaSuggestion = {
    id: expect.any(String),
    name: "Leia Organa",
    slug: "leia-organa",
    type: "CHARACTER",
  };

  it("stops suggesting a character once they are in the cast, in the update's own response", async () => {
    await createEntity("CHARACTER", "Leia Organa");
    const sceneId = await sceneWith("[[Leia Organa]] waits.");
    const before = await call("get", `/storyboard/scenes/${sceneId}`).expect(
      200,
    );
    expect(before.body.castSuggestions).toEqual([leiaSuggestion]);

    const updated = await call("patch", `/storyboard/scenes/${sceneId}`, {
      characterSlugs: ["leia-organa"],
    }).expect(200);

    expect(updated.body.castSuggestions).toEqual([]);
    expect(await cast(sceneId)).toEqual([
      { slug: "leia-organa", isPov: false },
    ]);
  });

  it("returns fresh suggestions after a text save that links someone new", async () => {
    await createEntity("CHARACTER", "Leia Organa");
    const sceneId = await sceneWith("A quiet room.");

    const saved = await call("patch", `/storyboard/scenes/${sceneId}`, {
      content: "[[Leia Organa]] waits.",
    }).expect(200);

    expect(saved.body.castSuggestions).toEqual([leiaSuggestion]);
  });

  it("adds to the cast without dropping members another edit added in between", async () => {
    await createEntity("CHARACTER", "Leia Organa");
    await createEntity("CHARACTER", "Han Solo");
    await createEntity("ITEM", "R2-D2");
    const sceneId = await sceneWith("[[Leia Organa]] and [[Han Solo]].");
    await call("patch", `/storyboard/scenes/${sceneId}`, {
      characterSlugs: ["r2-d2"],
    }).expect(200);

    // Two browsers that both loaded the scene with only R2-D2 in the cast.
    await Promise.all([
      call("patch", `/storyboard/scenes/${sceneId}`, {
        addCharacterSlugs: ["leia-organa"],
      }).expect(200),
      call("patch", `/storyboard/scenes/${sceneId}`, {
        addCharacterSlugs: ["han-solo"],
      }).expect(200),
    ]);

    expect(await cast(sceneId)).toEqual([
      { slug: "han-solo", isPov: false },
      { slug: "leia-organa", isPov: false },
      { slug: "r2-d2", isPov: false },
    ]);
  });

  it("refuses replacing and adding to the cast in one update", async () => {
    await createEntity("CHARACTER", "Leia Organa");
    const sceneId = await sceneWith("A quiet room.");

    const res = await call("patch", `/storyboard/scenes/${sceneId}`, {
      characterSlugs: [],
      addCharacterSlugs: ["leia-organa"],
    }).expect(400);

    expect(res.body.message).toBe(
      "Send either characterSlugs (replaces the cast) or addCharacterSlugs (adds to it), not both.",
    );
  });

  it("clears the non-POV cast with [] over MCP and keeps the POV", async () => {
    await createEntity("CHARACTER", "Luke Skywalker");
    await createEntity("CHARACTER", "Han Solo");
    const chapterId = await createChapter();
    const created = await mcp.run<{ id: string }>("create_scene", {
      chapterId,
      povCharacterSlug: "luke-skywalker",
      characterSlugs: ["han-solo"],
    });

    const cleared = await mcp.run("update_scene", {
      sceneId: created.data.id,
      characterSlugs: [],
    });

    expect(cleared.ok, cleared.text).toBe(true);
    expect(await cast(created.data.id)).toEqual([
      { slug: "luke-skywalker", isPov: true },
    ]);
  });

  it("refuses unknown slugs and slugs from another world over MCP, changing nothing", async () => {
    await createEntity("CHARACTER", "Han Solo");
    const chapterId = await createChapter();
    const created = await mcp.run<{ id: string }>("create_scene", {
      chapterId,
      characterSlugs: ["han-solo"],
    });
    const otherWorld = await request(app.getHttpServer())
      .post("/v1/projects")
      .set("Cookie", authCookie)
      .set("x-csrf-token", csrfToken)
      .send({ name: "Other World" })
      .expect(201);
    await request(app.getHttpServer())
      .post(`/v1/projects/${otherWorld.body.slug}/entities`)
      .set("Cookie", authCookie)
      .set("x-csrf-token", csrfToken)
      .send({ type: "CHARACTER", name: "Chewbacca" })
      .expect(201);

    const unknown = await mcp.run("update_scene", {
      sceneId: created.data.id,
      characterSlugs: ["han-solo", "nobody"],
    });
    const elsewhere = await mcp.run("update_scene", {
      sceneId: created.data.id,
      addCharacterSlugs: ["chewbacca"],
    });

    expect([unknown.ok, unknown.text]).toEqual([
      false,
      expect.stringContaining(
        'characterSlugs contains unknown entity slug: "nobody".',
      ),
    ]);
    expect([elsewhere.ok, elsewhere.text]).toEqual([
      false,
      expect.stringContaining(
        'addCharacterSlugs contains unknown entity slug: "chewbacca".',
      ),
    ]);
    expect(await cast(created.data.id)).toEqual([
      { slug: "han-solo", isPov: false },
    ]);
  });
});
