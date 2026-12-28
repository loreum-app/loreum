import { describe, it, expect, beforeAll, afterAll, beforeEach } from "vitest";
import request from "supertest";
import { INestApplication } from "@nestjs/common";
import { TestingModule } from "@nestjs/testing";
import type { HistoryEntry, WorkFormat } from "@loreum/types";
import { PrismaService } from "../prisma/prisma.service";
import {
  createTestApp,
  createAuthenticatedUser,
  cleanDatabase,
} from "../test/helpers";

type Method = "get" | "post" | "patch" | "put" | "delete";

describe("Work formats (integration)", () => {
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
      .send({ name: "Halden Station" });
    projectSlug = res.body.slug;
  });

  function call(method: Method, path: string, body?: object) {
    const req = request(app.getHttpServer())
      [method](`/v1/projects/${projectSlug}${path}`)
      .set("Cookie", authCookie)
      .set("x-csrf-token", csrfToken);
    return body ? req.send(body) : req;
  }

  async function createWork(title: string, format?: WorkFormat) {
    const res = await call("post", "/storyboard/works", {
      title,
      chronologicalOrder: 1,
      releaseOrder: 1,
      format,
    }).expect(201);
    return res.body as { id: string; slug: string; format: WorkFormat };
  }

  async function createPart(workSlug: string, title: string, seq: number) {
    const res = await call("post", `/storyboard/works/${workSlug}/chapters`, {
      title,
      sequenceNumber: seq,
    }).expect(201);
    return res.body as { id: string };
  }

  async function createScene(chapterId: string, title: string) {
    const res = await call("post", "/storyboard/scenes", {
      chapterId,
      title,
      sequenceNumber: 1,
    }).expect(201);
    return res.body as { id: string };
  }

  async function history(targetModel: string) {
    const res = await call("get", `/history?targetModel=${targetModel}`).expect(
      200,
    );
    return res.body.entries as HistoryEntry[];
  }

  describe("choosing a format", () => {
    it("creates a work in the chosen format and returns it wherever the work is read", async () => {
      const work = await createWork("Season One", "TV_SEASON");
      const pilot = await createPart(work.slug, "Pilot", 1);
      const scene = await createScene(pilot.id, "The airlock");

      expect(work.format).toBe("TV_SEASON");
      const base = "/storyboard";
      const one = await call("get", `${base}/works/${work.slug}`).expect(200);
      expect(one.body.format).toBe("TV_SEASON");
      const list = await call("get", `${base}/works`).expect(200);
      expect(list.body).toMatchObject([{ format: "TV_SEASON" }]);
      const overview = await call("get", base).expect(200);
      expect(overview.body.works).toMatchObject([{ format: "TV_SEASON" }]);
      const manuscript = await call(
        "get",
        `${base}/works/${work.slug}/manuscript`,
      ).expect(200);
      expect(manuscript.body.format).toBe("TV_SEASON");
      const read = await call("get", `${base}/scenes/${scene.id}`).expect(200);
      expect(read.body.chapter.work.format).toBe("TV_SEASON");
    });

    it("makes a work a novel when no format is given", async () => {
      expect((await createWork("Low Water")).format).toBe("NOVEL");
    });

    it("refuses a format that doesn't exist, on create and on update", async () => {
      const work = await createWork("Low Water");
      await call("post", "/storyboard/works", {
        title: "Radio Play",
        chronologicalOrder: 1,
        releaseOrder: 1,
        format: "RADIO",
      }).expect(400);
      await call("patch", `/storyboard/works/${work.slug}`, {
        format: "RADIO",
      }).expect(400);
      await call("patch", `/storyboard/works/${work.slug}`, {
        format: null,
      }).expect(400);

      const list = await call("get", "/storyboard/works").expect(200);
      expect(list.body).toMatchObject([
        { title: "Low Water", format: "NOVEL" },
      ]);
      expect(list.body).toHaveLength(1);
    });
  });

  describe("changing the format", () => {
    it("keeps the outline and the writing, and undo puts the old format back", async () => {
      const work = await createWork("Dead Reckoning", "NOVEL");
      const part = await createPart(work.slug, "First Berth", 1);
      const scene = await createScene(part.id, "The dock office");
      await call("patch", `/storyboard/scenes/${scene.id}`, {
        content: "The clerk did not look up.",
      }).expect(200);

      const changed = await call("patch", `/storyboard/works/${work.slug}`, {
        format: "GAME",
      }).expect(200);

      expect(changed.body).toMatchObject({
        title: "Dead Reckoning",
        slug: "dead-reckoning",
        format: "GAME",
        chapters: [{ id: part.id, title: "First Berth" }],
      });
      const read = await call("get", `/storyboard/scenes/${scene.id}`);
      expect(read.body.content).toBe("The clerk did not look up.");

      const [entry] = await history("Work");
      expect(entry).toMatchObject({
        summary: "Changed format from Novel to Game",
        reversible: true,
      });
      await call("post", `/history/${entry!.id}/undo`).expect(200);
      const restored = await call("get", `/storyboard/works/${work.slug}`);
      expect(restored.body).toMatchObject({
        format: "NOVEL",
        chapters: [{ id: part.id, title: "First Berth" }],
      });
    });

    it("restores a deleted work in its format", async () => {
      const work = await createWork("Season One", "TV_SEASON");
      await call("delete", `/storyboard/works/${work.slug}`).expect(204);

      const [entry] = await history("Work");
      await call("post", `/history/${entry!.id}/undo`).expect(200);

      const restored = await call("get", `/storyboard/works/${work.slug}`);
      expect(restored.body.format).toBe("TV_SEASON");
    });
  });

  describe("history", () => {
    it("names each work's parts by its format", async () => {
      const season = await createWork("Season One", "TV_SEASON");
      const pilot = await createPart(season.slug, "Pilot", 1);
      const finale = await createPart(season.slug, "Finale", 2);
      const novel = await createWork("Low Water", "NOVEL");
      await createPart(novel.slug, "The Tide", 1);
      await call("put", `/storyboard/works/${season.slug}/chapters/order`, {
        chapterIds: [finale.id, pilot.id],
      }).expect(200);

      expect((await history("Chapter")).map((e) => e.summary)).toEqual([
        "Created chapter The Tide",
        "Created episode Finale",
        "Created episode Pilot",
      ]);
      expect((await history("WorkOutline")).map((e) => e.summary)).toEqual([
        "Reordered the episodes of Season One",
      ]);
    });
  });

  describe("messages", () => {
    it("names the parts by the format when an order is refused", async () => {
      const season = await createWork("Season One", "TV_SEASON");
      const pilot = await createPart(season.slug, "Pilot", 1);
      await createPart(season.slug, "Finale", 2);
      await createScene(pilot.id, "The airlock");

      const parts = await call(
        "put",
        `/storyboard/works/${season.slug}/chapters/order`,
        { chapterIds: [pilot.id] },
      ).expect(409);
      expect(parts.body.message).toBe(
        "This work's episodes changed since you loaded them. Reload and try again.",
      );
      const scenes = await call(
        "put",
        `/storyboard/chapters/${pilot.id}/scenes/order`,
        { sceneIds: [] },
      ).expect(409);
      expect(scenes.body.message).toBe(
        "This episode's scenes changed since you loaded them. Reload and try again.",
      );
    });

    it("names the part by the format when the manuscript has no such part", async () => {
      const season = await createWork("Season One", "TV_SEASON");
      const res = await call(
        "get",
        `/storyboard/works/${season.slug}/manuscript?chapterId=missing`,
      ).expect(404);
      expect(res.body.message).toBe("Episode not found");
    });

    it("names the parts by the format when they block an undo", async () => {
      const season = await createWork("Season One", "TV_SEASON");
      const [workCreated] = await history("Work");
      const pilot = await createPart(season.slug, "Pilot", 1);
      const [partCreated] = await history("Chapter");
      await createScene(pilot.id, "The airlock");

      const work = await call(
        "post",
        `/history/${workCreated!.id}/undo`,
      ).expect(409);
      expect(work.body.message).toBe(
        'This change can\'t be undone: the work "Season One" is now used by 1 episode and 1 scene. Remove those first.',
      );
      const part = await call(
        "post",
        `/history/${partCreated!.id}/undo`,
      ).expect(409);
      expect(part.body.message).toBe(
        'This change can\'t be undone: the episode "Pilot" is now used by 1 scene. Remove those first.',
      );
    });
  });

  it("names the work's format beside a part whose notes link to a record", async () => {
    const mira = await call("post", "/entities", {
      type: "CHARACTER",
      name: "Mira",
    }).expect(201);
    const season = await createWork("Season One", "TV_SEASON");
    await call("post", `/storyboard/works/${season.slug}/chapters`, {
      title: "Pilot",
      sequenceNumber: 1,
      notes: "Introduce [[Mira]].",
    }).expect(201);

    const res = await call(
      "get",
      `/references/backlinks?targetModel=Entity&targetId=${mira.body.id}`,
    ).expect(200);

    expect(res.body).toMatchObject([
      {
        source: {
          model: "Chapter",
          title: "Pilot",
          parent: { title: "Season One", format: "TV_SEASON" },
        },
      },
    ]);
  });
});
