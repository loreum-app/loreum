import { createHash } from "crypto";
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

type Method = "get" | "post" | "patch" | "put" | "delete";

const sha256 = (text: string) =>
  createHash("sha256").update(text, "utf8").digest("hex");

describe("Scene manuscripts and storyboard ordering (integration)", () => {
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
      .send({ name: "Draft World" });
    projectSlug = res.body.slug;
  });

  function call(method: Method, path: string, body?: object) {
    const req = request(app.getHttpServer())
      [method](`/v1/projects/${projectSlug}${path}`)
      .set("Cookie", authCookie)
      .set("x-csrf-token", csrfToken);
    return body ? req.send(body) : req;
  }

  async function createWork(title: string) {
    const res = await call("post", "/storyboard/works", {
      title,
      chronologicalOrder: 1,
      releaseOrder: 1,
    }).expect(201);
    return res.body as { id: string; slug: string };
  }

  async function createChapter(workSlug: string, title: string, seq: number) {
    const res = await call("post", `/storyboard/works/${workSlug}/chapters`, {
      title,
      sequenceNumber: seq,
    }).expect(201);
    return res.body as { id: string };
  }

  async function createScene(chapterId: string, title: string, seq: number) {
    const res = await call("post", "/storyboard/scenes", {
      chapterId,
      title,
      sequenceNumber: seq,
    }).expect(201);
    return res.body as { id: string };
  }

  /** Scene titles per chapter, in the stored order. */
  async function outline(workSlug: string) {
    const work = await call("get", `/storyboard/works/${workSlug}`).expect(200);
    const result: Record<string, string[]> = {};
    for (const chapter of work.body.chapters as {
      id: string;
      title: string;
    }[]) {
      const scenes = await call(
        "get",
        `/storyboard/scenes?chapterId=${chapter.id}`,
      ).expect(200);
      result[chapter.title] = (
        scenes.body as { title: string; sequenceNumber: number }[]
      ).map((s) => `${s.sequenceNumber}. ${s.title}`);
    }
    return result;
  }

  async function chapterTitles(workSlug: string) {
    const work = await call("get", `/storyboard/works/${workSlug}`).expect(200);
    return (
      work.body.chapters as { title: string; sequenceNumber: number }[]
    ).map((c) => `${c.sequenceNumber}. ${c.title}`);
  }

  async function history(targetModel: string) {
    const res = await call("get", `/history?targetModel=${targetModel}`).expect(
      200,
    );
    return res.body.entries as {
      id: string;
      operation: string;
      targetId: string;
      beforeData: Record<string, unknown>;
      afterData: Record<string, unknown>;
    }[];
  }

  /** A work with two chapters: Arrival (Docks, Market, Tower) and Escape (Chase). */
  async function seedOutline() {
    const work = await createWork("The Tide Book");
    const arrival = await createChapter(work.slug, "Arrival", 1);
    const escape = await createChapter(work.slug, "Escape", 2);
    const docks = await createScene(arrival.id, "Docks", 1);
    const market = await createScene(arrival.id, "Market", 2);
    const tower = await createScene(arrival.id, "Tower", 3);
    const chase = await createScene(escape.id, "Chase", 1);
    return { work, arrival, escape, docks, market, tower, chase };
  }

  // ── Manuscript ──────────────────────────────────────────────────────────

  describe("manuscript text", () => {
    it("refuses a manuscript over 100,000 characters", async () => {
      const { docks } = await seedOutline();
      const res = await call("patch", `/storyboard/scenes/${docks.id}`, {
        content: "a".repeat(100_001),
      }).expect(400);
      expect(res.body.message).toEqual([
        "content must be shorter than or equal to 100000 characters",
      ]);
    });

    it("serves a manuscript stored over the limit and accepts a shorter one", async () => {
      const { docks } = await seedOutline();
      const longBody = "a".repeat(150_000);
      await prisma.scene.update({
        where: { id: docks.id },
        data: { content: longBody },
      });

      const read = await call("get", `/storyboard/scenes/${docks.id}`).expect(
        200,
      );
      expect(read.body.content).toBe(longBody);

      const saved = await call("patch", `/storyboard/scenes/${docks.id}`, {
        content: "Cut down.",
      }).expect(200);
      expect(saved.body.wordCount).toBe(2);
    });

    it("stores the word count of the prose on create and on every save", async () => {
      const { work, arrival } = await seedOutline();
      const created = await call("post", "/storyboard/scenes", {
        chapterId: arrival.id,
        sequenceNumber: 4,
        title: "Harbor",
        content: "The tide came in [[Ilsa Vane|slowly]].",
      }).expect(201);
      expect(created.body.wordCount).toBe(5);
      expect(created.body.draftStatus).toBe("outline");

      const saved = await call(
        "patch",
        `/storyboard/scenes/${created.body.id}`,
        {
          content: "# One\n\nTwo *three* four.",
          draftStatus: "drafting",
        },
      ).expect(200);
      expect(saved.body).toMatchObject({
        wordCount: 4,
        draftStatus: "drafting",
        contentHash: sha256("# One\n\nTwo *three* four."),
      });

      const totals = await call("get", `/storyboard/works/${work.slug}`).expect(
        200,
      );
      expect(totals.body.wordCount).toBe(4);
      expect(
        totals.body.chapters.map((c: { title: string; wordCount: number }) => [
          c.title,
          c.wordCount,
        ]),
      ).toEqual([
        ["Arrival", 4],
        ["Escape", 0],
      ]);
    });

    it("rejects a draft status outside outline, drafting, revising, and final", async () => {
      const { docks } = await seedOutline();
      await call("patch", `/storyboard/scenes/${docks.id}`, {
        draftStatus: "published",
      }).expect(400);
    });

    it("leaves the prose out of scene lists and returns it for one scene with its neighbours", async () => {
      const { arrival, docks, market, tower, chase } = await seedOutline();
      await call("patch", `/storyboard/scenes/${tower.id}`, {
        content: "Up the stairs.",
      }).expect(200);

      const list = await call(
        "get",
        `/storyboard/scenes?chapterId=${arrival.id}`,
      ).expect(200);
      for (const scene of list.body)
        expect(scene).not.toHaveProperty("content");
      expect(list.body[2]).toMatchObject({ title: "Tower", wordCount: 3 });

      const work = await prisma.work.findFirstOrThrow({
        where: { slug: "the-tide-book" },
      });
      const wholeWork = await call(
        "get",
        `/storyboard/scenes?workId=${work.id}`,
      ).expect(200);
      expect(
        wholeWork.body.map((s: { title: string; chapterId: string }) => [
          s.title,
          s.chapterId === arrival.id ? "Arrival" : "Escape",
        ]),
      ).toEqual([
        ["Docks", "Arrival"],
        ["Market", "Arrival"],
        ["Tower", "Arrival"],
        ["Chase", "Escape"],
      ]);
      for (const scene of wholeWork.body)
        expect(scene).not.toHaveProperty("content");

      await call("get", "/storyboard/scenes").expect(400);

      const one = await call("get", `/storyboard/scenes/${tower.id}`).expect(
        200,
      );
      expect(one.body).toMatchObject({
        content: "Up the stairs.",
        contentHash: sha256("Up the stairs."),
        previousScene: { id: market.id, title: "Market" },
        nextScene: { id: chase.id, title: "Chase" },
      });
      const first = await call("get", `/storyboard/scenes/${docks.id}`).expect(
        200,
      );
      expect(first.body.previousScene).toBeNull();
    });

    it("refuses a save whose base text changed since the editor loaded it", async () => {
      const { docks } = await seedOutline();
      await call("patch", `/storyboard/scenes/${docks.id}`, {
        content: "First draft.",
      }).expect(200);
      // Someone else saves in between.
      await call("patch", `/storyboard/scenes/${docks.id}`, {
        content: "Second hand.",
      }).expect(200);

      const stale = await call("patch", `/storyboard/scenes/${docks.id}`, {
        content: "My edit.",
        baseContentHash: sha256("First draft."),
      }).expect(409);
      expect(stale.body.message).toContain("changed since you opened it");
      const stored = await prisma.scene.findUniqueOrThrow({
        where: { id: docks.id },
      });
      expect(stored.content).toBe("Second hand.");

      await call("patch", `/storyboard/scenes/${docks.id}`, {
        content: "My edit.",
        baseContentHash: sha256("Second hand."),
      }).expect(200);
    });

    it("assembles a work's manuscript in reading order with totals, or one chapter's", async () => {
      const { work, escape, docks, market, chase } = await seedOutline();
      await call("patch", `/storyboard/scenes/${docks.id}`, {
        content: "One two.",
      }).expect(200);
      await call("patch", `/storyboard/scenes/${market.id}`, {
        content: "Three.",
      }).expect(200);
      await call("patch", `/storyboard/scenes/${chase.id}`, {
        content: "Four five six.",
      }).expect(200);

      const whole = await call(
        "get",
        `/storyboard/works/${work.slug}/manuscript`,
      ).expect(200);
      expect(whole.body.wordCount).toBe(6);
      expect(
        whole.body.chapters.map(
          (c: {
            title: string;
            wordCount: number;
            scenes: { title: string; content: string | null }[];
          }) => [c.title, c.wordCount, c.scenes.map((s) => s.content)],
        ),
      ).toEqual([
        ["Arrival", 3, ["One two.", "Three.", null]],
        ["Escape", 3, ["Four five six."]],
      ]);

      const one = await call(
        "get",
        `/storyboard/works/${work.slug}/manuscript?chapterId=${escape.id}`,
      ).expect(200);
      expect(one.body.chapters.map((c: { title: string }) => c.title)).toEqual([
        "Escape",
      ]);
      expect(one.body.wordCount).toBe(3);
    });
  });

  // ── Chapter order ───────────────────────────────────────────────────────

  describe("reordering chapters", () => {
    it("renumbers the chapters in the new order", async () => {
      const { work, arrival, escape } = await seedOutline();
      const res = await call(
        "put",
        `/storyboard/works/${work.slug}/chapters/order`,
        { chapterIds: [escape.id, arrival.id] },
      ).expect(200);
      expect(res.body.chapters.map((c: { title: string }) => c.title)).toEqual([
        "Escape",
        "Arrival",
      ]);
      expect(await chapterTitles(work.slug)).toEqual([
        "1. Escape",
        "2. Arrival",
      ]);
    });

    it("rejects an order that lists a chapter twice", async () => {
      const { work, arrival, escape } = await seedOutline();
      const res = await call(
        "put",
        `/storyboard/works/${work.slug}/chapters/order`,
        { chapterIds: [escape.id, arrival.id, escape.id] },
      ).expect(400);
      expect(res.body.message).toBe(
        "The new order lists a chapter more than once.",
      );
      expect(await chapterTitles(work.slug)).toEqual([
        "1. Arrival",
        "2. Escape",
      ]);
    });

    it("rejects an order that includes another work's chapter", async () => {
      const { work, arrival, escape } = await seedOutline();
      const other = await createWork("Another Book");
      const foreign = await createChapter(other.slug, "Elsewhere", 1);
      const res = await call(
        "put",
        `/storyboard/works/${work.slug}/chapters/order`,
        { chapterIds: [escape.id, foreign.id, arrival.id] },
      ).expect(400);
      expect(res.body.message).toBe(
        "The new order includes chapters that aren't in this work. Reload and try again.",
      );
    });

    it("rejects with 409 an order that leaves out a chapter the work has", async () => {
      const { work, escape } = await seedOutline();
      const res = await call(
        "put",
        `/storyboard/works/${work.slug}/chapters/order`,
        { chapterIds: [escape.id] },
      ).expect(409);
      expect(res.body.message).toBe(
        "This work's chapters changed since you loaded them. Reload and try again.",
      );
      expect(await chapterTitles(work.slug)).toEqual([
        "1. Arrival",
        "2. Escape",
      ]);
    });
  });

  // ── Scene order and moves ───────────────────────────────────────────────

  describe("reordering and moving scenes", () => {
    it("reorders scenes within a chapter", async () => {
      const { work, arrival, docks, market, tower } = await seedOutline();
      const res = await call(
        "put",
        `/storyboard/chapters/${arrival.id}/scenes/order`,
        { sceneIds: [tower.id, docks.id, market.id] },
      ).expect(200);
      expect(res.body.map((s: { title: string }) => s.title)).toEqual([
        "Tower",
        "Docks",
        "Market",
      ]);
      expect(await outline(work.slug)).toEqual({
        Arrival: ["1. Tower", "2. Docks", "3. Market"],
        Escape: ["1. Chase"],
      });
    });

    it("moves a scene into another chapter and closes the gap it leaves", async () => {
      const { work, escape, market, chase } = await seedOutline();
      await call("put", `/storyboard/chapters/${escape.id}/scenes/order`, {
        sceneIds: [market.id, chase.id],
      }).expect(200);
      expect(await outline(work.slug)).toEqual({
        Arrival: ["1. Docks", "2. Tower"],
        Escape: ["1. Market", "2. Chase"],
      });
    });

    it("rejects moving in a scene from another work", async () => {
      const { escape, chase } = await seedOutline();
      const other = await createWork("Another Book");
      const elsewhere = await createChapter(other.slug, "Elsewhere", 1);
      const stray = await createScene(elsewhere.id, "Stray", 1);
      const res = await call(
        "put",
        `/storyboard/chapters/${escape.id}/scenes/order`,
        { sceneIds: [stray.id, chase.id] },
      ).expect(400);
      expect(res.body.message).toBe(
        "The new order includes scenes that aren't in this work. Reload and try again.",
      );
      const strayRow = await prisma.scene.findUniqueOrThrow({
        where: { id: stray.id },
      });
      expect(strayRow.chapterId).toBe(elsewhere.id);
    });

    it("rejects a duplicated scene and, with 409, a missing one", async () => {
      const { arrival, docks, market, tower } = await seedOutline();
      await call("put", `/storyboard/chapters/${arrival.id}/scenes/order`, {
        sceneIds: [docks.id, market.id, tower.id, docks.id],
      }).expect(400);
      const missing = await call(
        "put",
        `/storyboard/chapters/${arrival.id}/scenes/order`,
        { sceneIds: [tower.id, docks.id] },
      ).expect(409);
      expect(missing.body.message).toBe(
        "This chapter's scenes changed since you loaded them. Reload and try again.",
      );
    });

    it("returns 404 for a chapter of another project", async () => {
      await seedOutline();
      const otherProject = await request(app.getHttpServer())
        .post("/v1/projects")
        .set("Cookie", authCookie)
        .set("x-csrf-token", csrfToken)
        .send({ name: "Second World" });
      const otherWork = await request(app.getHttpServer())
        .post(`/v1/projects/${otherProject.body.slug}/storyboard/works`)
        .set("Cookie", authCookie)
        .set("x-csrf-token", csrfToken)
        .send({ title: "Theirs", chronologicalOrder: 1, releaseOrder: 1 });
      const otherChapter = await request(app.getHttpServer())
        .post(
          `/v1/projects/${otherProject.body.slug}/storyboard/works/${otherWork.body.slug}/chapters`,
        )
        .set("Cookie", authCookie)
        .set("x-csrf-token", csrfToken)
        .send({ title: "Theirs", sequenceNumber: 1 });
      await call(
        "put",
        `/storyboard/chapters/${otherChapter.body.id}/scenes/order`,
        { sceneIds: [] },
      ).expect(404);
    });
  });

  // ── Undo ────────────────────────────────────────────────────────────────

  describe("undoing a reorder", () => {
    it("records a cross-chapter move as one history entry and one undo restores both chapters", async () => {
      const { work, escape, market, chase } = await seedOutline();
      const sceneEntriesBefore = (await history("Scene")).length;

      await call("put", `/storyboard/chapters/${escape.id}/scenes/order`, {
        sceneIds: [chase.id, market.id],
      }).expect(200);

      const entries = await history("WorkOutline");
      expect(entries).toHaveLength(1);
      expect(entries[0]).toMatchObject({
        operation: "UPDATE",
        targetId: work.id,
        beforeData: {
          title: "The Tide Book",
          chapters: ["Arrival (Docks / Market / Tower)", "Escape (Chase)"],
        },
        afterData: {
          title: "The Tide Book",
          chapters: ["Arrival (Docks / Tower)", "Escape (Chase / Market)"],
        },
      });
      expect(await history("Scene")).toHaveLength(sceneEntriesBefore);

      await call("post", `/history/${entries[0]!.id}/undo`).expect(200);
      expect(await outline(work.slug)).toEqual({
        Arrival: ["1. Docks", "2. Market", "3. Tower"],
        Escape: ["1. Chase"],
      });
    });

    it("restores the previous chapter order and keeps prose edited since", async () => {
      const { work, arrival, escape, docks } = await seedOutline();
      await call("put", `/storyboard/works/${work.slug}/chapters/order`, {
        chapterIds: [escape.id, arrival.id],
      }).expect(200);
      await call("patch", `/storyboard/scenes/${docks.id}`, {
        content: "Written after the reorder.",
      }).expect(200);

      const [entry] = await history("WorkOutline");
      await call("post", `/history/${entry!.id}/undo`).expect(200);

      expect(await chapterTitles(work.slug)).toEqual([
        "1. Arrival",
        "2. Escape",
      ]);
      const stored = await prisma.scene.findUniqueOrThrow({
        where: { id: docks.id },
      });
      expect(stored.content).toBe("Written after the reorder.");
    });

    it("refuses to undo a reorder once the order changed again", async () => {
      const { work, arrival, docks, market, tower } = await seedOutline();
      await call("put", `/storyboard/chapters/${arrival.id}/scenes/order`, {
        sceneIds: [tower.id, docks.id, market.id],
      }).expect(200);
      const [entry] = await history("WorkOutline");
      await createScene(arrival.id, "Lighthouse", 4);

      const res = await call("post", `/history/${entry!.id}/undo`).expect(409);
      expect(res.body.message).toBe(
        "This reorder can't be undone: the order changed after it (items were moved, added, or removed). Undo the later change first.",
      );
      expect(await outline(work.slug)).toEqual({
        Arrival: ["1. Tower", "2. Docks", "3. Market", "4. Lighthouse"],
        Escape: ["1. Chase"],
      });
    });

    it("reorders a plotline's plot points and undoes it in one step", async () => {
      const plotline = await call("post", "/storyboard/plotlines", {
        name: "The Flood",
      }).expect(201);
      const ids: string[] = [];
      for (const title of ["Omen", "Rising", "Breach"]) {
        const point = await call(
          "post",
          `/storyboard/plotlines/${plotline.body.slug}/points`,
          { title },
        ).expect(201);
        ids.push(point.body.id);
      }
      const titles = async () =>
        (
          await call(
            "get",
            `/storyboard/plotlines/${plotline.body.slug}`,
          ).expect(200)
        ).body.plotPoints.map(
          (p: { title: string; sequenceNumber: number }) =>
            `${p.sequenceNumber}. ${p.title}`,
        );

      await call(
        "put",
        `/storyboard/plotlines/${plotline.body.slug}/points/order`,
        { plotPointIds: [ids[2], ids[0], ids[1]] },
      ).expect(200);
      expect(await titles()).toEqual(["1. Breach", "2. Omen", "3. Rising"]);

      await call(
        "put",
        `/storyboard/plotlines/${plotline.body.slug}/points/order`,
        { plotPointIds: [ids[2], ids[0], ids[0]] },
      ).expect(400);
      await call(
        "put",
        `/storyboard/plotlines/${plotline.body.slug}/points/order`,
        { plotPointIds: [ids[2], ids[0]] },
      ).expect(409);

      const entries = await history("PlotlineOutline");
      expect(entries).toHaveLength(1);
      expect(entries[0]!.afterData).toEqual({
        name: "The Flood",
        plotPoints: ["Breach", "Omen", "Rising"],
      });
      await call("post", `/history/${entries[0]!.id}/undo`).expect(200);
      expect(await titles()).toEqual(["1. Omen", "2. Rising", "3. Breach"]);
    });
  });
});
