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

  it("stops suggesting a character once they are in the cast", async () => {
    await createEntity("CHARACTER", "Leia Organa");
    const chapterId = await createChapter();
    const scene = await call("post", "/storyboard/scenes", {
      chapterId,
      sequenceNumber: 1,
      description: "[[Leia Organa]] waits.",
    }).expect(201);

    const before = await call(
      "get",
      `/storyboard/scenes/${scene.body.id}`,
    ).expect(200);
    expect(before.body.castSuggestions).toHaveLength(1);

    await call("patch", `/storyboard/scenes/${scene.body.id}`, {
      characterSlugs: ["leia-organa"],
    }).expect(200);
    const after = await call(
      "get",
      `/storyboard/scenes/${scene.body.id}`,
    ).expect(200);
    expect(after.body.castSuggestions).toEqual([]);
  });
});
