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

describe("Storyboard and lore references (integration)", () => {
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
    const res = await request(app.getHttpServer())
      .post("/v1/projects")
      .set("Cookie", authCookie)
      .set("x-csrf-token", csrfToken)
      .send({ name: "Ref World" });
    projectSlug = res.body.slug;
  });

  function call(
    method: "get" | "post" | "patch" | "delete",
    path: string,
    body?: object,
  ) {
    const req = request(app.getHttpServer())
      [method](`/v1/projects/${projectSlug}${path}`)
      .set("Cookie", authCookie)
      .set("x-csrf-token", csrfToken);
    return body ? req.send(body) : req;
  }

  async function entity(type: string, name: string) {
    return (await call("post", "/entities", { type, name }).expect(201)).body;
  }

  async function chapter() {
    const work = await call("post", "/storyboard/works", {
      title: "Book One",
      chronologicalOrder: 1,
      releaseOrder: 1,
    }).expect(201);
    return (
      await call("post", `/storyboard/works/${work.body.slug}/chapters`, {
        title: "Chapter One",
        sequenceNumber: 1,
      }).expect(201)
    ).body;
  }

  it("returns the scene's new characters from an update", async () => {
    await entity("CHARACTER", "Mira");
    await entity("CHARACTER", "Kael");
    const ch = await chapter();
    const scene = await call("post", "/storyboard/scenes", {
      chapterId: ch.id,
      sequenceNumber: 1,
      characterSlugs: ["mira"],
    }).expect(201);

    const res = await call("patch", `/storyboard/scenes/${scene.body.id}`, {
      povCharacterSlug: "kael",
      characterSlugs: ["mira"],
    }).expect(200);

    expect(
      res.body.characters
        .map((c: { entity: { slug: string }; isPov: boolean }) => ({
          slug: c.entity.slug,
          isPov: c.isPov,
        }))
        .sort((a: { slug: string }, b: { slug: string }) =>
          a.slug.localeCompare(b.slug),
        ),
    ).toEqual([
      { slug: "kael", isPov: true },
      { slug: "mira", isPov: false },
    ]);
  });

  it("rejects unknown character slugs on a scene, naming them, and leaves the scene unchanged", async () => {
    await entity("CHARACTER", "Mira");
    const ch = await chapter();
    const scene = await call("post", "/storyboard/scenes", {
      chapterId: ch.id,
      sequenceNumber: 1,
      characterSlugs: ["mira"],
    }).expect(201);

    const res = await call("patch", `/storyboard/scenes/${scene.body.id}`, {
      title: "Renamed",
      characterSlugs: ["mira", "nobody", "ghost"],
    }).expect(400);

    expect(res.body.message).toBe(
      'characterSlugs contains unknown entity slugs: "nobody", "ghost".',
    );
    const stored = await prisma.scene.findUniqueOrThrow({
      where: { id: scene.body.id },
      include: { characters: true },
    });
    expect({
      title: stored.title,
      characters: stored.characters.length,
    }).toEqual({ title: null, characters: 1 });
  });

  it("rejects a location slug that names a character", async () => {
    await entity("CHARACTER", "Mira");
    const ch = await chapter();

    const res = await call("post", "/storyboard/scenes", {
      chapterId: ch.id,
      sequenceNumber: 1,
      locationSlug: "mira",
    }).expect(400);

    expect(res.body.message).toBe(
      'locationSlug "mira" is a character, not a location.',
    );
  });

  it("rejects an unknown plot point location instead of clearing the current one", async () => {
    const harbor = await entity("LOCATION", "Harbor");
    const plotline = await call("post", "/storyboard/plotlines", {
      name: "Revenge",
    }).expect(201);
    const point = await call(
      "post",
      `/storyboard/plotlines/${plotline.body.slug}/points`,
      { title: "Arrival", locationSlug: "harbor" },
    ).expect(201);

    const res = await call("patch", `/storyboard/points/${point.body.id}`, {
      locationSlug: "harbour",
    }).expect(400);

    expect(res.body.message).toBe('locationSlug "harbour" matches no entity.');
    const stored = await prisma.plotPoint.findUniqueOrThrow({
      where: { id: point.body.id },
    });
    expect(stored.locationId).toBe(harbor.id);
  });

  it("rejects an unknown parent article", async () => {
    const res = await call("post", "/lore", {
      title: "The Fall",
      content: "It began at dawn.",
      parentArticleSlug: "missing-history",
    }).expect(400);

    expect(res.body.message).toBe(
      'parentArticleSlug "missing-history" matches no lore article.',
    );
  });

  it("numbers a new plot point after the last one when points were deleted", async () => {
    const plotline = await call("post", "/storyboard/plotlines", {
      name: "Revenge",
    }).expect(201);
    const base = `/storyboard/plotlines/${plotline.body.slug}/points`;
    await call("post", base, { title: "One" }).expect(201);
    const two = await call("post", base, { title: "Two" }).expect(201);
    await call("post", base, { title: "Three" }).expect(201);
    await call("delete", `/storyboard/points/${two.body.id}`).expect(204);

    const four = await call("post", base, { title: "Four" }).expect(201);

    const points = await prisma.plotPoint.findMany({
      where: { plotlineId: plotline.body.id },
      orderBy: { sequenceNumber: "asc" },
      select: { title: true, sequenceNumber: true },
    });
    expect(four.body.sequenceNumber).toBe(4);
    expect(points).toEqual([
      { title: "One", sequenceNumber: 1 },
      { title: "Three", sequenceNumber: 3 },
      { title: "Four", sequenceNumber: 4 },
    ]);
  });
});
