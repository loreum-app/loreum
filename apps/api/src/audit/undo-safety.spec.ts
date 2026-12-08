import {
  describe,
  it,
  expect,
  beforeAll,
  afterAll,
  beforeEach,
  vi,
} from "vitest";
import request from "supertest";
import { INestApplication } from "@nestjs/common";
import { TestingModule } from "@nestjs/testing";
import { PrismaService } from "../prisma/prisma.service";
import { AuditLedgerService } from "./audit-ledger.service";
import {
  createTestApp,
  createAuthenticatedUser,
  cleanDatabase,
} from "../test/helpers";

type Method = "get" | "post" | "patch" | "put" | "delete";

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

describe("Undo safety (integration)", () => {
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
    vi.restoreAllMocks();
    await cleanDatabase(prisma);
    const auth = await createAuthenticatedUser(prisma, module);
    authCookie = auth.cookie;
    csrfToken = auth.csrfToken;
    const res = await request(app.getHttpServer())
      .post("/v1/projects")
      .set("Cookie", authCookie)
      .set("x-csrf-token", csrfToken)
      .send({ name: "Safety World" });
    projectSlug = res.body.slug;
  });

  function call(method: Method, path: string, body?: object) {
    const req = request(app.getHttpServer())
      [method](`/v1/projects/${projectSlug}${path}`)
      .set("Cookie", authCookie)
      .set("x-csrf-token", csrfToken);
    return body ? req.send(body) : req;
  }

  async function latestEntryId(targetModel: string, targetId: string) {
    const res = await call(
      "get",
      `/history?targetModel=${targetModel}&targetId=${targetId}`,
    ).expect(200);
    return res.body.entries[0].id as string;
  }

  const undo = (entryId: string) => call("post", `/history/${entryId}/undo`);

  describe("concurrent edits", () => {
    it("refuses an undo that races a newer edit to the same item, keeping the edit", async () => {
      const mira = (
        await call("post", "/entities", {
          type: "CHARACTER",
          name: "Mira",
          summary: "A scout",
        }).expect(201)
      ).body;
      await call("patch", `/entities/${mira.slug}`, {
        summary: "A spy",
      }).expect(200);
      const earlier = await latestEntryId("Entity", mira.id);

      // Hold the edit open after it has written the row but before it
      // commits, so the undo arrives while the edit is in flight.
      const ledger = module.get(AuditLedgerService);
      const append = ledger.appendEntry.bind(ledger);
      vi.spyOn(ledger, "appendEntry").mockImplementationOnce(
        async (...args) => {
          await sleep(600);
          return append(...args);
        },
      );

      const edit = call("patch", `/entities/${mira.slug}`, {
        summary: "A traitor",
      }).then((r) => r);
      await sleep(150);
      const undone = await undo(earlier);
      const edited = await edit;

      const stored = await prisma.entity.findUniqueOrThrow({
        where: { id: mira.id },
      });
      expect({
        edit: edited.status,
        undo: undone.status,
        undoMessage: undone.body.message,
        summary: stored.summary,
      }).toEqual({
        edit: 200,
        undo: 409,
        undoMessage:
          "This item was changed after this entry; undo the later change first.",
        summary: "A traitor",
      });
    });

    it("refuses to undo an edit when a later edit to the item was recorded in the same millisecond", async () => {
      const mira = (
        await call("post", "/entities", {
          type: "CHARACTER",
          name: "Mira",
          summary: "A scout",
        }).expect(201)
      ).body;
      await call("patch", `/entities/${mira.slug}`, {
        summary: "A spy",
      }).expect(200);
      const earlier = await latestEntryId("Entity", mira.id);
      await call("patch", `/entities/${mira.slug}`, {
        summary: "A traitor",
      }).expect(200);
      // Entries carry millisecond timestamps, so two writes in quick
      // succession can share one; only their sequence orders them.
      const { createdAt } = await prisma.ledgerEntry.findUniqueOrThrow({
        where: { id: earlier },
        select: { createdAt: true },
      });
      await prisma.ledgerEntry.updateMany({
        where: { targetId: mira.id, operation: "UPDATE" },
        data: { createdAt },
      });

      const undone = await undo(earlier);

      const stored = await prisma.entity.findUniqueOrThrow({
        where: { id: mira.id },
        select: { summary: true },
      });
      expect({
        status: undone.status,
        message: undone.body.message,
        summary: stored.summary,
      }).toEqual({
        status: 409,
        message:
          "This item was changed after this entry; undo the later change first.",
        summary: "A traitor",
      });
    });
  });

  describe("domain rules on restore", () => {
    it("refuses an undo that would make a lore article its own ancestor", async () => {
      await call("post", "/lore", { title: "Alpha", content: "a" }).expect(201);
      const beta = (
        await call("post", "/lore", {
          title: "Beta",
          content: "b",
          parentArticleSlug: "alpha",
        }).expect(201)
      ).body;
      await call("patch", "/lore/beta", { parentArticleSlug: null }).expect(
        200,
      );
      const detach = await latestEntryId("LoreArticle", beta.id);
      await call("patch", "/lore/alpha", { parentArticleSlug: "beta" }).expect(
        200,
      );

      const res = await undo(detach).expect(409);

      expect(res.body.message).toBe(
        'This change can\'t be undone: it would make the lore article "Beta" its own ancestor.',
      );
      const stored = await prisma.loreArticle.findUniqueOrThrow({
        where: { id: beta.id },
      });
      expect(stored.parentArticleId).toBeNull();
    });

    it("refuses an undo that would make an organization its own ancestor", async () => {
      const guild = (
        await call("post", "/entities", {
          type: "ORGANIZATION",
          name: "Guild",
        }).expect(201)
      ).body;
      const chapter = (
        await call("post", "/entities", {
          type: "ORGANIZATION",
          name: "Harbor Chapter",
          organization: { parentOrgId: guild.id },
        }).expect(201)
      ).body;
      await call("patch", `/entities/${chapter.slug}`, {
        organization: { parentOrgId: null },
      }).expect(200);
      const detach = await latestEntryId("Entity", chapter.id);
      await call("patch", `/entities/${guild.slug}`, {
        organization: { parentOrgId: chapter.id },
      }).expect(200);

      const res = await undo(detach).expect(409);

      expect(res.body.message).toBe(
        'This change can\'t be undone: it would make the organization "Harbor Chapter" its own ancestor.',
      );
    });

    it("refuses to restore a plotline when its parent chain now loops back to it", async () => {
      const create = async (name: string, parentPlotlineSlug?: string) =>
        (
          await call("post", "/storyboard/plotlines", {
            name,
            parentPlotlineSlug,
          }).expect(201)
        ).body as { id: string; slug: string };
      const saga = await create("Saga");
      const arc = await create("Arc", saga.slug);
      const thread = await create("Thread", arc.slug);
      await call("delete", `/storyboard/plotlines/${arc.slug}`).expect(204);
      const deletion = await latestEntryId("Plotline", arc.id);
      // Another path re-parented the saga under the thread meanwhile.
      await prisma.plotline.update({
        where: { id: saga.id },
        data: { parentPlotlineId: thread.id },
      });

      const res = await undo(deletion).expect(409);

      expect(res.body.message).toBe(
        'This change can\'t be undone: it would make the plotline "Arc" its own ancestor.',
      );
      expect(await prisma.plotline.count({ where: { id: arc.id } })).toBe(0);
    });

    it("refuses an undo that would give two characters the same name", async () => {
      const mira = (
        await call("post", "/entities", {
          type: "CHARACTER",
          name: "Mira",
        }).expect(201)
      ).body;
      await call("patch", `/entities/${mira.slug}`, {
        name: "Mira Vale",
      }).expect(200);
      const rename = await latestEntryId("Entity", mira.id);
      await call("post", "/entities", {
        type: "CHARACTER",
        name: "MIRA",
      }).expect(201);

      const res = await undo(rename).expect(409);

      expect(res.body.message).toBe(
        'This change can\'t be undone: another character is already called "MIRA". Rename it first.',
      );
    });

    it("refuses to restore a deleted entity whose slug is now taken", async () => {
      const mira = (
        await call("post", "/entities", {
          type: "CHARACTER",
          name: "Mira",
        }).expect(201)
      ).body;
      await call("delete", `/entities/${mira.slug}`).expect(204);
      const deletion = await latestEntryId("Entity", mira.id);
      await call("post", "/entities", {
        type: "LOCATION",
        name: "Mira",
      }).expect(201);

      const res = await undo(deletion).expect(409);

      expect(res.body.message).toBe(
        "This change can't be undone: another entity now uses the same name or slug. Rename it first.",
      );
      expect(await prisma.entity.count({ where: { id: mira.id } })).toBe(0);
    });
  });

  describe("updates of other record types", () => {
    it("restores a scene's earlier text and characters", async () => {
      await call("post", "/entities", { type: "CHARACTER", name: "Mira" });
      await call("post", "/entities", { type: "CHARACTER", name: "Kael" });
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
      const scene = await call("post", "/storyboard/scenes", {
        chapterId: chapter.body.id,
        sequenceNumber: 1,
        content: "Mira waited.",
        povCharacterSlug: "mira",
      }).expect(201);
      await call("patch", `/storyboard/scenes/${scene.body.id}`, {
        content: "Kael arrived.",
        povCharacterSlug: "kael",
      }).expect(200);

      await undo(await latestEntryId("Scene", scene.body.id)).expect(200);

      const stored = await prisma.scene.findUniqueOrThrow({
        where: { id: scene.body.id },
        include: { characters: { include: { entity: true } } },
      });
      expect({
        content: stored.content,
        characters: stored.characters.map((c) => ({
          name: c.entity.name,
          isPov: c.isPov,
        })),
      }).toEqual({
        content: "Mira waited.",
        characters: [{ name: "Mira", isPov: true }],
      });
    });

    it("restores a plot point's earlier title and linked entities", async () => {
      await call("post", "/entities", { type: "CHARACTER", name: "Mira" });
      await call("post", "/entities", { type: "CHARACTER", name: "Kael" });
      const plotline = await call("post", "/storyboard/plotlines", {
        name: "Revenge",
      }).expect(201);
      const point = await call(
        "post",
        `/storyboard/plotlines/${plotline.body.slug}/points`,
        { title: "Betrayal", entitySlugs: ["mira"] },
      ).expect(201);
      await call("patch", `/storyboard/points/${point.body.id}`, {
        title: "Reunion",
        entitySlugs: ["kael"],
      }).expect(200);

      await undo(await latestEntryId("PlotPoint", point.body.id)).expect(200);

      const stored = await prisma.plotPoint.findUniqueOrThrow({
        where: { id: point.body.id },
        include: { entities: { include: { entity: true } } },
      });
      expect({
        title: stored.title,
        entities: stored.entities.map((e) => e.entity.name),
      }).toEqual({ title: "Betrayal", entities: ["Mira"] });
    });

    it("restores a project's earlier description and visibility", async () => {
      await call("patch", "", {
        description: "A drowned world",
        visibility: "PUBLIC",
      }).expect(200);
      const project = await prisma.project.findUniqueOrThrow({
        where: { slug: projectSlug },
      });

      await undo(await latestEntryId("Project", project.id)).expect(200);

      const stored = await prisma.project.findUniqueOrThrow({
        where: { id: project.id },
      });
      expect({
        description: stored.description,
        visibility: stored.visibility,
      }).toEqual({ description: null, visibility: "PRIVATE" });
    });

    it("keeps the current theme when undoing an earlier project edit", async () => {
      await call("patch", "", { description: "A drowned world" }).expect(200);
      await call("patch", "", { theme: "fantasy" }).expect(200);
      const project = await prisma.project.findUniqueOrThrow({
        where: { slug: projectSlug },
      });

      await undo(await latestEntryId("Project", project.id)).expect(200);

      const stored = await prisma.project.findUniqueOrThrow({
        where: { id: project.id },
      });
      expect({ description: stored.description, theme: stored.theme }).toEqual({
        description: null,
        theme: "fantasy",
      });
    });
  });
});
