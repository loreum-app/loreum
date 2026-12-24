import {
  afterAll,
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
} from "vitest";
import type { INestApplication } from "@nestjs/common";
import type { TestingModule } from "@nestjs/testing";
import type { HistoryEntry } from "@loreum/types";
import { PrismaService } from "../prisma/prisma.service";
import { ProjectsService } from "../projects/projects.service";
import { cleanDatabase, createTestApp } from "../test/helpers";
import {
  type Member,
  type Session,
  worldMembersFixture,
} from "../test/world-members";

const id = (name: string) => name.padEnd(24, "0");
const marker = (name: string) => `<!-- loreum:section ${id(name)} -->`;
const text = (...blocks: string[]) => blocks.join("\n\n");

describe("Restoring an older version of a text (integration)", () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let module: TestingModule;
  let fixture: ReturnType<typeof worldMembersFixture>;
  let dana: Session;
  let slug: string;
  let projectId: string;

  beforeAll(async () => {
    process.env.COLLABORATION_ENABLED = "true";
    process.env.SECRET_SECTIONS_ENABLED = "true";
    ({ app, prisma, module } = await createTestApp());
    fixture = worldMembersFixture(app, prisma, module);
  });

  afterAll(async () => {
    delete process.env.COLLABORATION_ENABLED;
    delete process.env.SECRET_SECTIONS_ENABLED;
    await cleanDatabase(prisma);
    await app.close();
  });

  beforeEach(async () => {
    await cleanDatabase(prisma);
    dana = await fixture.signIn("Dana");
    ({ slug, id: projectId } = await module
      .get(ProjectsService)
      .create(dana.userId, { name: "Saltmere", kind: "TABLETOP" }));
  });

  afterEach(() => {
    process.env.SECRET_SECTIONS_ENABLED = "true";
  });

  function api(
    session: Session,
    method: "get" | "post" | "patch" | "put" | "delete",
    path: string,
    body?: object,
  ) {
    const req = fixture.as(session, method, `/v1/projects/${slug}${path}`);
    return body ? req.send(body) : req;
  }

  /** A record's history, newest first. */
  async function historyOf(targetId: string): Promise<HistoryEntry[]> {
    const res = await api(dana, "get", `/history?targetId=${targetId}`).expect(
      200,
    );
    return res.body.entries;
  }

  const restore = (entryId: string, session: Session = dana) =>
    api(session, "post", `/history/${entryId}/restore`);

  async function addTides(content = "First."): Promise<string> {
    const res = await api(dana, "post", "/lore", {
      title: "Tides",
      content,
    }).expect(201);
    return res.body.id;
  }

  const saveTides = (body: object) =>
    api(dana, "patch", "/lore/tides", body).expect(200);

  const storedTides = async () =>
    (await prisma.loreArticle.findFirstOrThrow({ where: { projectId } }))
      .content;

  const storedSections = () =>
    prisma.textSection.findMany({
      orderBy: { id: "asc" },
      select: { id: true, field: true, body: true },
    });

  it("writes the version as a new change that undoes, and keeps the replaced text in history", async () => {
    const tides = await addTides();
    await saveTides({ content: "Second." });
    await saveTides({ content: "Third." });
    const [, second] = await historyOf(tides);

    const res = await restore(second!.id).expect(200);

    expect(await storedTides()).toBe("Second.");
    const entries = await historyOf(tides);
    expect(entries).toHaveLength(4);
    expect(entries[0]).toMatchObject({
      id: res.body.id,
      operation: "UPDATE",
      person: { id: dana.userId },
      reversible: true,
      beforeData: { content: "Third." },
      afterData: { content: "Second." },
    });
    await api(dana, "post", `/history/${res.body.id}/undo`).expect(200);
    expect(await storedTides()).toBe("Third.");
  });

  it("restores only the texts the entry changed", async () => {
    const kael = (
      await api(dana, "post", "/entities", {
        type: "CHARACTER",
        name: "Kael",
        backstory: "Born at sea.",
      }).expect(201)
    ).body;
    const save = (body: object) =>
      api(dana, "patch", "/entities/kael", body).expect(200);
    await save({ description: "Tall.", summary: "A sailor." });
    await save({ description: "Short.", backstory: "Born ashore." });
    const [, tall] = await historyOf(kael.id);
    expect(tall!.restorableTexts).toEqual([
      { field: "description", label: "Description" },
    ]);

    await restore(tall!.id).expect(200);

    expect(
      await prisma.entity.findUniqueOrThrow({
        where: { id: kael.id },
        select: { description: true, backstory: true, summary: true },
      }),
    ).toEqual({
      description: "Tall.",
      backstory: "Born ashore.",
      summary: "A sailor.",
    });
  });

  it("restores a version that was undone", async () => {
    const tides = await addTides();
    await saveTides({ content: "Second." });
    const [second] = await historyOf(tides);
    await api(dana, "post", `/history/${second!.id}/undo`).expect(200);

    await restore(second!.id).expect(200);

    expect(await storedTides()).toBe("Second.");
  });

  it("counts a restored manuscript's words again and links what it names", async () => {
    await addTides();
    await api(dana, "post", "/storyboard/works", {
      title: "Book",
      chronologicalOrder: 1,
      releaseOrder: 1,
    }).expect(201);
    const work = await prisma.work.findFirstOrThrow({ where: { projectId } });
    const chapter = await prisma.chapter.create({
      data: { projectId, workId: work.id, title: "One", sequenceNumber: 1 },
    });
    const scene = (
      await api(dana, "post", "/storyboard/scenes", {
        chapterId: chapter.id,
        sequenceNumber: 1,
        title: "Dock",
        content: "She read [[Tides]] twice.",
      }).expect(201)
    ).body;
    await api(dana, "patch", `/storyboard/scenes/${scene.id}`, {
      content: "Gone.",
    }).expect(200);
    const entries = await historyOf(scene.id);

    await restore(entries.at(-1)!.id).expect(200);

    expect(
      await prisma.scene.findUniqueOrThrow({
        where: { id: scene.id },
        select: { content: true, wordCount: true },
      }),
    ).toEqual({ content: "She read [[Tides]] twice.", wordCount: 4 });
    expect(
      await prisma.contentReference.findMany({
        where: { sourceModel: "Scene", sourceId: scene.id },
        select: { field: true, target: true },
      }),
    ).toEqual([{ field: "content", target: "Tides" }]);
  });

  describe("offers and accepts", () => {
    it("an entry's text unless it is the record's latest", async () => {
      const tides = await addTides();
      await saveTides({ content: "Second." });
      await saveTides({ tags: ["sea"] });

      const entries = await historyOf(tides);
      expect(entries.map((entry) => entry.restorableTexts)).toEqual([
        [],
        [{ field: "content", label: "Content" }],
        [{ field: "content", label: "Content" }],
      ]);
      const same = await restore(entries[1]!.id).expect(409);
      expect(same.body.message).toBe("This version is the current text.");
      await restore(entries[0]!.id).expect(400);
    });

    it("nothing for a record that was deleted", async () => {
      const tides = await addTides();
      await saveTides({ content: "Second." });
      await api(dana, "delete", "/lore/tides").expect((res) =>
        expect(res.status).toBeLessThan(300),
      );

      const entries = await historyOf(tides);
      expect(entries.map((entry) => entry.restorableTexts)).toEqual([
        [],
        [],
        [],
      ]);
      const res = await restore(entries[1]!.id).expect(409);
      expect(res.body.message).toBe(
        "This version can't be restored: the lore article no longer exists.",
      );
    });

    it("nothing of another world", async () => {
      const tides = await addTides();
      await saveTides({ content: "Second." });
      const entries = await historyOf(tides);
      const other = await module
        .get(ProjectsService)
        .create(dana.userId, { name: "Elsewhere" });

      await fixture
        .as(
          dana,
          "post",
          `/v1/projects/${other.slug}/history/${entries[1]!.id}/restore`,
        )
        .expect(404);
    });
  });

  describe("with secret sections", () => {
    const heir = (body: string) => ({
      id: id("heir"),
      field: "content",
      body,
    });
    let tides: string;

    beforeEach(async () => {
      tides = await addTides();
      await saveTides({
        content: text("Open.", marker("heir")),
        sections: [heir("Kael is the heir.")],
      });
    });

    const withHeir = async () =>
      (await historyOf(tides)).find(
        (entry) =>
          (entry.afterData?.sections as string[] | undefined)?.[0] ===
          "Kael is the heir.",
      )!;

    it("brings back a section's earlier words", async () => {
      const version = await withHeir();
      await saveTides({
        content: text("Opened.", marker("heir")),
        sections: [heir("Vela is the heir.")],
      });

      await restore(version.id).expect(200);

      expect(await storedTides()).toBe(text("Open.", marker("heir")));
      expect(await storedSections()).toEqual([heir("Kael is the heir.")]);
    });

    it("restores a version in which only a section's words changed", async () => {
      await saveTides({ sections: [heir("Vela is the heir.")] });
      await saveTides({ sections: [heir("Nobody is the heir.")] });
      const [, vela] = await historyOf(tides);
      expect(vela!.restorableTexts).toEqual([
        { field: "content", label: "Content" },
      ]);

      await restore(vela!.id).expect(200);

      expect(await storedSections()).toEqual([heir("Vela is the heir.")]);
    });

    it("brings back a deleted section, shared with nobody", async () => {
      const version = await withHeir();
      await prisma.knowledgeGrant.create({
        data: { projectId, sectionId: id("heir"), audience: "ALL_PLAYERS" },
      });
      await saveTides({
        content: "Open.",
        sections: [heir("Kael is the heir.")],
      });
      expect(await storedSections()).toEqual([]);

      await restore(version.id).expect(200);

      expect(await storedSections()).toEqual([heir("Kael is the heir.")]);
      expect(await prisma.knowledgeGrant.count()).toBe(0);
    });

    it("removes a section added since, and an undo brings it back with who knows it", async () => {
      const version = await withHeir();
      await saveTides({
        content: text("Open.", marker("heir"), marker("map")),
        sections: [{ id: id("map"), field: "content", body: "The map." }],
      });
      await prisma.knowledgeGrant.create({
        data: { projectId, sectionId: id("map"), audience: "ALL_PLAYERS" },
      });

      const restored = await restore(version.id).expect(200);
      expect(await storedSections()).toEqual([heir("Kael is the heir.")]);

      await api(dana, "post", `/history/${restored.body.id}/undo`).expect(200);
      expect((await storedSections()).map((section) => section.id)).toEqual([
        id("heir"),
        id("map"),
      ]);
      expect(await prisma.knowledgeGrant.count()).toBe(1);
    });

    it("finds the words of a version that was undone and written over", async () => {
      await saveTides({ sections: [heir("Vela is the heir.")] });
      const [vela] = await historyOf(tides);
      await api(dana, "post", `/history/${vela!.id}/undo`).expect(200);
      await saveTides({ sections: [heir("Nobody is the heir.")] });

      await restore(vela!.id).expect(200);

      expect(await storedSections()).toEqual([heir("Vela is the heir.")]);
    });

    it("changes nothing when a section's words are no longer kept", async () => {
      const version = await withHeir();
      await saveTides({
        content: "Open again.",
        sections: [heir("Kael is the heir.")],
      });
      await prisma.ledgerEntry.updateMany({
        where: { targetId: tides },
        data: { restoreData: {} },
      });

      const res = await restore(version.id).expect(409);

      expect(res.body.message).toBe(
        "This version can't be restored: the words of one of its secret sections are no longer in the history.",
      );
      expect(await storedTides()).toBe("Open again.");
    });

    describe("read by a player", () => {
      let mira: Member;

      beforeEach(async () => {
        mira = await fixture.join(dana, slug, "PLAYER", "Mira");
      });

      const share = () =>
        prisma.knowledgeGrant.create({
          data: {
            projectId,
            sectionId: id("heir"),
            audience: "MEMBER",
            memberId: mira.memberId,
          },
        });
      const read = async () =>
        (await api(mira, "get", "/lore/tides").expect(200)).body
          .content as string;

      it("stops sharing a section with someone it was shared with after those words were replaced", async () => {
        const version = await withHeir();
        await saveTides({ sections: [heir("There is an heir.")] });
        await share();
        expect(await read()).toContain("There is an heir.");

        await restore(version.id).expect(200);

        expect(await read()).not.toContain("heir");
      });

      it("keeps sharing a section with someone who could read those words", async () => {
        await share();
        await saveTides({ content: text("Opened.", marker("heir")) });
        const [version] = await historyOf(tides);
        await saveTides({ sections: [heir("There is an heir.")] });
        // The version changed only the open text; the one before the section
        // changed is restored with its words.
        await saveTides({
          content: text("Closed.", marker("heir")),
        });

        await restore(version!.id).expect(200);

        expect(await read()).toContain("Kael is the heir.");
      });

      it("refuses the player, whatever the entry", async () => {
        const version = await withHeir();
        await saveTides({ content: "Now." });

        const real = await restore(version.id, mira).expect(403);
        const missing = await restore("no-such-entry", mira).expect(403);

        expect(real.body).toEqual(missing.body);
        expect(await storedTides()).toContain("Now.");
      });
    });
  });
});
