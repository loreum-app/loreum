import type { INestApplication } from "@nestjs/common";
import type { TestingModule } from "@nestjs/testing";
import type { HistoryEntry } from "@loreum/types";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { CollabRooms } from "../collab/collab-rooms";
import { PrismaService } from "../prisma/prisma.service";
import { ProjectsService } from "../projects/projects.service";
import {
  collabTabs,
  createCoEditingApp,
  eventually,
  sharedText,
} from "../test/collab";
import { cleanDatabase } from "../test/helpers";
import { typeAfter } from "../test/shared-text";
import { type Session, worldMembersFixture } from "../test/world-members";
import { backfillSpaceCodes } from "./space-code-backfill";

describe("Removing the codes of spaces from stored texts (integration)", () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let module: TestingModule;
  let fixture: ReturnType<typeof worldMembersFixture>;
  let tabs: ReturnType<typeof collabTabs>;
  let dana: Session;
  let slug: string;

  beforeAll(async () => {
    process.env.COLLABORATION_ENABLED = "true";
    process.env.BILLING_ENABLED = "false";
    ({ app, prisma, module } = await createCoEditingApp({
      saveAfterMs: 50,
      saveAtLeastMs: 200,
    }));
    fixture = worldMembersFixture(app, prisma, module);
    tabs = collabTabs(app, fixture.as);
  });

  afterAll(async () => {
    await cleanDatabase(prisma);
    await app.close();
    delete process.env.COLLABORATION_ENABLED;
    delete process.env.CO_EDITING_ENABLED;
  });

  beforeEach(async () => {
    await cleanDatabase(prisma);
    dana = await fixture.signIn("Dana");
    ({ slug } = await module
      .get(ProjectsService)
      .create(dana.userId, { name: "Saltmere", kind: "VIDEO_GAME" }));
  });

  const api = (
    method: "get" | "post" | "patch" | "delete",
    path: string,
    body: object = {},
  ) => {
    const req = fixture.as(dana, method, `/v1/projects/${slug}${path}`);
    return method === "get" ? req : req.send(body);
  };

  /** Adds Kael, whose description was then saved twice, with codes in all. */
  async function addKael(): Promise<string> {
    const { body } = await api("post", "/entities", {
      type: "CHARACTER",
      name: "Kael",
      summary: "A ferryman&#x20;",
      description: "First.&#x20;\n\nUse `&#x20;` here.",
    }).expect(201);
    for (const description of ["Second.&#x20;", "&#x20;Third."]) {
      await saveKael({ description });
    }
    return body.id;
  }

  const saveKael = (body: object) =>
    api("patch", "/entities/kael", body).expect(200);

  const kael = () =>
    prisma.entity.findFirstOrThrow({ where: { slug: "kael" } });

  const clean = () => backfillSpaceCodes(prisma, { apply: true });

  /** A record's history, newest first. */
  const historyOf = async (targetId: string): Promise<HistoryEntry[]> =>
    (await api("get", `/history?targetId=${targetId}`).expect(200)).body
      .entries;

  const undo = (entry: HistoryEntry) =>
    api("post", `/history/${entry.id}/undo`).expect(200);

  it("cleans a record and its history, and nothing else about them", async () => {
    const id = await addKael();
    const before = await kael();

    await clean();

    expect(await kael()).toEqual({
      ...before,
      summary: "A ferryman",
      description: "Third.",
    });
    const texts = (await historyOf(id)).map(({ beforeData, afterData }) =>
      [beforeData, afterData].map(
        (view) => (view as { description?: string } | null)?.description,
      ),
    );
    expect(texts).toEqual([
      ["Second.", "Third."],
      ["First.\n\nUse `&#x20;` here.", "Second."],
      [undefined, "First.\n\nUse `&#x20;` here."],
    ]);
  });

  it("marks the world's history as having a gap up to its newest entry", async () => {
    await addKael();
    const newest = await prisma.ledgerEntry.findFirstOrThrow({
      orderBy: { sequence: "desc" },
      select: { sequence: true },
    });

    await clean();

    expect(
      await prisma.project.findFirstOrThrow({
        where: { slug },
        select: { historyCompleteFrom: true },
      }),
    ).toEqual({ historyCompleteFrom: newest.sequence });
  });

  it("only counts without apply, and finds nothing the second time", async () => {
    await addKael();
    const before = await kael();

    expect(await backfillSpaceCodes(prisma, { apply: false })).toEqual({
      records: 1,
      entries: 3,
      failed: [],
    });
    expect(await kael()).toEqual(before);
    expect(await clean()).toEqual({ records: 1, entries: 3, failed: [] });
    expect(await clean()).toEqual({ records: 0, entries: 0, failed: [] });
  });

  it("lets a place that a cleaned text links to be renamed", async () => {
    const harbor = (
      await api("post", "/entities", {
        type: "LOCATION",
        name: "Harbor",
      }).expect(201)
    ).body;
    const { id } = (
      await api("post", "/entities", {
        type: "CHARACTER",
        name: "Kael",
        description: "First.&#x20;\n\nHe works at [[Harbor]].",
      }).expect(201)
    ).body;

    await clean();
    await api("patch", `/entities/${harbor.slug}`, { name: "Old Quay" }).expect(
      200,
    );

    expect((await kael()).description).toBe(
      "First.\n\nHe works at [[Old Quay]].",
    );
    expect(
      await prisma.contentReference.findMany({
        select: { sourceId: true, position: true, target: true },
      }),
    ).toEqual([{ sourceId: id, position: 20, target: "Old Quay" }]);
  });

  it("cleans the other records when one can't be, and names that one", async () => {
    const id = await addKael();
    await api("post", "/entities", {
      type: "CHARACTER",
      name: "Mira",
      summary: "A smith&#x20;",
    }).expect(201);
    const before = await kael();
    // The database refuses to change Kael's row.
    await prisma.$executeRaw`
      ALTER TABLE "entities" ADD CONSTRAINT "kael_stays"
      CHECK ("slug" <> 'kael') NOT VALID`;
    try {
      const { records, entries, failed } = await clean();

      expect({ records, entries }).toEqual({ records: 1, entries: 1 });
      expect(failed).toEqual([
        {
          projectId: before.projectId,
          model: "Entity",
          targetId: id,
          reason: expect.stringContaining("kael_stays"),
        },
      ]);
    } finally {
      await prisma.$executeRaw`
        ALTER TABLE "entities" DROP CONSTRAINT "kael_stays"`;
    }
    expect(await kael()).toEqual(before);
    expect(
      await prisma.entity.findFirstOrThrow({ where: { slug: "mira" } }),
    ).toMatchObject({ summary: "A smith" });
    expect(await clean()).toEqual({ records: 1, entries: 3, failed: [] });
  });

  it("lets the newest and then an older change be undone", async () => {
    const id = await addKael();
    await clean();
    const [newest, older] = await historyOf(id);

    await undo(newest!);
    expect((await kael()).description).toBe("Second.");

    await undo(older!);
    expect((await kael()).description).toBe("First.\n\nUse `&#x20;` here.");
  });

  it("lets an older version be restored, and knows the current one", async () => {
    const id = await addKael();
    await clean();
    const [newest, older] = await historyOf(id);

    await api("post", `/history/${newest!.id}/restore`).expect(409);
    await api("post", `/history/${older!.id}/restore`).expect(200);

    expect((await kael()).description).toBe("Second.");
  });

  it("cleans what a delete took along, so that its undo brings back clean texts", async () => {
    const work = (
      await api("post", "/storyboard/works", {
        title: "Low Water",
        chronologicalOrder: 1,
        releaseOrder: 1,
      }).expect(201)
    ).body;
    const chapter = (
      await api("post", `/storyboard/works/${work.slug}/chapters`, {
        title: "One",
        sequenceNumber: 1,
      }).expect(201)
    ).body;
    await api("post", "/storyboard/scenes", {
      chapterId: chapter.id,
      title: "The bell",
      sequenceNumber: 1,
      content: "The bell rang.&#x20;",
    }).expect(201);
    await api("delete", `/storyboard/chapters/${chapter.id}`).expect(204);

    await clean();
    const [deletion] = await historyOf(chapter.id);
    await undo(deletion!);

    expect(await prisma.scene.findFirstOrThrow()).toMatchObject({
      content: "The bell rang.",
      wordCount: 3,
    });
  });

  it("sends a cleaned record with the next incremental export", async () => {
    const id = await addKael();
    const other = await api("post", "/entities", {
      type: "CHARACTER",
      name: "Mira",
    }).expect(201);
    const full = await api("get", "/export").expect(200);

    await clean();

    const changes = await api(
      "get",
      `/export?since=${encodeURIComponent(full.body.cursor)}`,
    ).expect(200);
    expect(
      changes.body.entities.map((row: { id: string; description: string }) => [
        row.id,
        row.description,
      ]),
    ).toEqual([[id, "Third."]]);
    expect(other.body.id).not.toBe(id);
  });

  it("opens a text that was written together before, and goes on with its history entry", async () => {
    const id = (
      await api("post", "/entities", {
        type: "CHARACTER",
        name: "Kael",
        description: "One.&#x20;\n\nTwo.",
      }).expect(201)
    ).body.id;
    const text = sharedText("Entity", id, "description");
    const becomes = (description: string) =>
      eventually(async () =>
        expect((await kael()).description).toBe(description),
      );
    const first = await tabs.join(dana, slug, text);
    typeAfter(first.provider.document, "Two", " more");
    await becomes("One.&#x20;\n\nTwo more.");
    tabs.closeAll();
    await eventually(() => expect(module.get(CollabRooms).size).toBe(0));

    await clean();
    const again = await tabs.join(dana, slug, text);
    typeAfter(again.provider.document, "One", " day");

    await becomes("One day.\n\nTwo more.");
    expect(
      (await historyOf(id)).map(({ operation, afterData }) => [
        operation,
        (afterData as { description: string }).description,
      ]),
    ).toEqual([
      ["UPDATE", "One day.\n\nTwo more."],
      ["CREATE", "One.\n\nTwo."],
    ]);
    tabs.closeAll();
    await eventually(() => expect(module.get(CollabRooms).size).toBe(0));
  });
});
