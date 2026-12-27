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
import { type HistoryEntry, SECTION_LIMITS } from "@loreum/types";
import { PrismaService } from "../prisma/prisma.service";
import { ProjectsService } from "../projects/projects.service";
import { cleanDatabase, createTestApp } from "../test/helpers";
import { VisibilityVersions } from "../world-access/visibility-versions";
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

  const previewOf = (entryId: string) =>
    api(dana, "get", `/history/${entryId}/restore`);
  const preview = async (entryId: string) =>
    (await previewOf(entryId).expect(200)).body;
  /** A preview with these counts of sections, and nothing else to tell. */
  const effects = (sections: object, more: object = {}) => ({
    notices: [],
    sections: {
      removed: 0,
      staying: 0,
      ...sections,
    },
    otherTexts: [],
    exposed: [],
    ...more,
  });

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

    it("removes a section added since, and an undo brings it back shared with nobody", async () => {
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
      expect(await prisma.knowledgeGrant.count()).toBe(0);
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

    it("gives each section its own words when two sections had each other's", async () => {
      const both = (first: string, second: string) =>
        saveTides({
          content: text("Open.", marker("heir"), marker("map")),
          sections: [
            heir(first),
            { id: id("map"), field: "content", body: second },
          ],
        });
      await both("Red.", "Blue.");
      const [redBlue] = await historyOf(tides);
      await both("Blue.", "Red.");
      const [blueRed] = await historyOf(tides);
      await both("Now.", "Then.");
      const words = async () =>
        (await storedSections()).map((section) => section.body);

      await restore(redBlue!.id).expect(200);
      expect(await words()).toEqual(["Red.", "Blue."]);
      await restore(blueRed!.id).expect(200);
      expect(await words()).toEqual(["Blue.", "Red."]);
    });

    it("changes nothing when the history doesn't say which words a section had", async () => {
      // A section without its marker: the version's digests can't be told
      // apart by the text's markers.
      const [article] = await prisma.loreArticle.findMany({
        where: { projectId },
      });
      await prisma.textSection.create({
        data: {
          id: id("lost"),
          projectId,
          loreArticleId: article!.id,
          field: "content",
          body: "Vela is the heir.",
        },
      });
      await saveTides({ content: text("Opened.", marker("heir")) });
      const [version] = await historyOf(tides);
      await saveTides({ sections: [heir("Vela is the heir.")] });
      await saveTides({ content: text("Closed.", marker("heir")) });

      const res = await restore(version!.id).expect(409);

      expect(res.body.message).toBe(
        "This version can't be restored: the history doesn't say which words one of its secret sections had.",
      );
      expect(await storedTides()).toContain("Closed.");
    });

    it("says beforehand what a restore does to the secret sections", async () => {
      const version = await withHeir();
      await saveTides({ content: text("Opened.", marker("heir")) });
      expect(await preview(version.id)).toEqual(effects({}));

      await saveTides({
        content: text("Opened.", marker("heir"), marker("map")),
        sections: [
          heir("There is an heir."),
          { id: id("map"), field: "content", body: "The map." },
        ],
      });
      expect(await preview(version.id)).toEqual(effects({ removed: 1 }));

      await prisma.knowledgeGrant.create({
        data: { projectId, sectionId: id("heir"), audience: "ALL_PLAYERS" },
      });
      expect(await preview(version.id)).toEqual(
        effects(
          { removed: 1 },
          {
            notices: [
              "This section gets its earlier words back and will be shared with nobody until you share it again.",
            ],
          },
        ),
      );

      await saveTides({
        content: "Open.",
        sections: [
          heir("There is an heir."),
          { id: id("map"), field: "content", body: "The map." },
        ],
      });
      expect(await preview(version.id)).toEqual(
        effects(
          {},
          {
            notices: [
              "This section comes back and will be shared with nobody until you share it again.",
            ],
          },
        ),
      );
      expect(await storedTides()).toBe("Open.");
    });

    it("names the sentences that are open again and secret now", async () => {
      await saveTides({
        content: text("The tide rises. Vela betrayed Kael.", marker("heir")),
      });
      const [version] = await historyOf(tides);
      await saveTides({
        content: text("The tide rises.", marker("heir")),
        sections: [heir("Kael is the heir. Vela betrayed Kael.")],
      });

      expect(await preview(version!.id)).toEqual(
        effects({}, { exposed: ["Vela betrayed Kael."] }),
      );
    });

    describe("in several texts", () => {
      const mark = (field: string) => ({
        id: id("mark"),
        field,
        body: "Branded.",
      });
      const save = (body: object) =>
        api(dana, "patch", "/entities/kael", body).expect(200);
      const latest = async (kaelId: string) => (await historyOf(kaelId))[0]!.id;
      const storedKael = () =>
        prisma.entity.findFirstOrThrow({
          where: { projectId, slug: "kael" },
          select: { description: true, backstory: true },
        });
      let kaelId: string;

      beforeEach(async () => {
        const res = await api(dana, "post", "/entities", {
          type: "CHARACTER",
          name: "Kael",
        }).expect(201);
        kaelId = res.body.id;
      });

      it("keeps a section that the version had in another text", async () => {
        await save({
          backstory: text("Born at sea.", marker("mark")),
          sections: [mark("backstory")],
        });
        await save({ description: "Tall." });
        const version = await latest(kaelId);
        await save({
          description: text("Short.", marker("mark")),
          backstory: "Born at sea.",
          sections: [mark("description")],
        });
        await prisma.knowledgeGrant.create({
          data: { projectId, sectionId: id("mark"), audience: "ALL_PLAYERS" },
        });

        expect(await preview(version)).toEqual(effects({ staying: 1 }));
        await restore(version).expect(200);

        const kael = await storedKael();
        expect(kael.description).toContain("Tall.");
        expect(kael.description).toContain(marker("mark"));
        expect(await prisma.knowledgeGrant.count()).toBe(1);
      });

      it.each([
        ["with the words it has", "Branded."],
        ["with earlier words", "Scarred."],
      ])(
        "takes a section out of Notes %s without its readers, and says so before and after",
        async (_which, body) => {
          await save({
            description: text("Tall.", marker("mark")),
            sections: [mark("description")],
          });
          const version = await latest(kaelId);
          await save({
            description: "Tall.",
            notes: marker("mark"),
            sections: [{ ...mark("notes"), body }],
          });
          await prisma.knowledgeGrant.create({
            data: { projectId, sectionId: id("mark"), audience: "ALL_PLAYERS" },
          });
          const what =
            body === "Branded."
              ? ["comes back", "came back"]
              : ["gets its earlier words back", "got its earlier words back"];

          const before = await preview(version);
          const restored = await restore(version).expect(200);

          expect(before.notices).toEqual([
            `This section ${what[0]} and will be shared with nobody until you share it again.`,
          ]);
          expect(restored.body.notices).toEqual([
            `A secret section of the entity "Kael" ${what[1]} and is shared with nobody until you share it again.`,
          ]);
          expect(await storedSections()).toEqual([
            heir("Kael is the heir."),
            mark("description"),
          ]);
          expect(await prisma.knowledgeGrant.count()).toBe(0);
        },
      );

      it("says which other text a section is taken back from", async () => {
        await save({
          description: text("Tall.", marker("mark")),
          sections: [mark("description")],
        });
        const version = await latest(kaelId);
        await save({
          description: "Short.",
          backstory: text("Born at sea.", marker("mark")),
          sections: [mark("backstory")],
        });

        expect(await preview(version)).toEqual(
          effects(
            {},
            { otherTexts: [{ field: "backstory", label: "Backstory" }] },
          ),
        );
        await restore(version).expect(200);

        expect(await storedKael()).toEqual({
          description: text("Tall.", marker("mark")),
          backstory: "Born at sea.",
        });
      });
    });

    describe("refuses in the preview what the restore refuses", () => {
      /** A version with the section, which was deleted since. */
      const versionOfDeleted = async () => {
        const version = await withHeir();
        await saveTides({
          content: "Open.",
          sections: [heir("Kael is the heir.")],
        });
        return version.id;
      };
      const refusals = async (entryId: string) => {
        const [first, second] = [
          await previewOf(entryId),
          await restore(entryId),
        ];
        expect([first.status, first.body.message]).toEqual([
          second.status,
          second.body.message,
        ]);
        return [first.status, first.body.message];
      };

      it("when secret sections are switched off", async () => {
        const version = await versionOfDeleted();
        process.env.SECRET_SECTIONS_ENABLED = "false";

        expect(await refusals(version)).toEqual([
          400,
          "Secret sections can't be created on this server yet.",
        ]);
      });

      it("when another record uses the section's id", async () => {
        const version = await versionOfDeleted();
        await api(dana, "post", "/lore", {
          title: "Storms",
          content: marker("heir"),
          sections: [heir("Another.")],
        }).expect(201);

        expect(await refusals(version)).toEqual([
          409,
          `The id "${id("heir")}" is already used by a secret section in another record. Use a new id.`,
        ]);
      });

      it("when the record would have too many sections", async () => {
        const version = await versionOfDeleted();
        await prisma.textSection.createMany({
          data: Array.from({ length: SECTION_LIMITS.sections }, (_, n) => ({
            id: id(`s${n}x`),
            projectId,
            loreArticleId: tides,
            field: "content",
            body: "More.",
          })),
        });

        expect(await refusals(version)).toEqual([
          400,
          `A record can have at most ${SECTION_LIMITS.sections} secret sections.`,
        ]);
      });

      it("when the version is the current text", async () => {
        const version = await withHeir();
        await saveTides({ tags: ["sea"] });

        expect(await refusals(version.id)).toEqual([
          409,
          "This version is the current text.",
        ]);
      });
    });

    describe("shared with a character that is deleted meanwhile", () => {
      let kaelId: string;
      let deletion: string;

      const deleteKael = async () => {
        const kael = await api(dana, "post", "/entities", {
          type: "CHARACTER",
          name: "Kael",
        }).expect(201);
        kaelId = kael.body.id;
        await prisma.knowledgeGrant.create({
          data: {
            projectId,
            sectionId: id("heir"),
            audience: "CHARACTER",
            characterId: kaelId,
          },
        });
        await api(dana, "delete", "/entities/kael").expect((res) =>
          expect(res.status).toBeLessThan(300),
        );
        deletion = (await historyOf(kaelId))[0]!.id;
      };
      const undoDeletion = async () => {
        const res = await api(dana, "post", `/history/${deletion}/undo`).expect(
          200,
        );
        return {
          notices: res.body.notices,
          grants: await prisma.knowledgeGrant.count(),
        };
      };
      const LEFT_OUT = [
        'Not shared again: a secret section of the lore article "Tides", because its words may have changed since the deletion.',
      ];

      it("doesn't share with them earlier words that a restore brought back", async () => {
        const version = await withHeir();
        await saveTides({ sections: [heir("There is an heir.")] });
        await deleteKael();
        await restore(version.id).expect(200);

        expect(await undoDeletion()).toEqual({ notices: LEFT_OUT, grants: 0 });
      });

      it("doesn't share with them a deleted section that a restore brought back with earlier words", async () => {
        const version = await withHeir();
        await saveTides({ sections: [heir("There is an heir.")] });
        await deleteKael();
        await saveTides({
          content: "Open.",
          sections: [heir("There is an heir.")],
        });
        await restore(version.id).expect(200);

        expect(await undoDeletion()).toEqual({ notices: LEFT_OUT, grants: 0 });
      });

      it("shares the section with them again while it has the words they knew", async () => {
        await deleteKael();
        await saveTides({ content: text("Opened.", marker("heir")) });
        await saveTides({ sections: [heir("There is an heir.")] });
        await saveTides({ sections: [heir("Kael is the heir.")] });

        expect(await undoDeletion()).toEqual({ notices: [], grants: 1 });
      });

      it("doesn't share it again when the history doesn't say which words they knew", async () => {
        await prisma.textSection.create({
          data: {
            id: id("lost"),
            projectId,
            loreArticleId: tides,
            field: "content",
            body: "No marker.",
          },
        });
        await deleteKael();
        await saveTides({ content: text("Opened.", marker("heir")) });

        expect(await undoDeletion()).toEqual({ notices: LEFT_OUT, grants: 0 });
      });
    });

    describe("read by a player", () => {
      let mira: Member;

      beforeEach(async () => {
        mira = await fixture.join(dana, slug, "PLAYER", "Mira");
      });

      const share = (grant: object) =>
        prisma.knowledgeGrant.create({
          data: { projectId, sectionId: id("heir"), ...grant } as never,
        });
      const read = async (session: Session = mira) =>
        (await api(session, "get", "/lore/tides").expect(200)).body
          .content as string;
      /** A version made while the section was already shared. */
      const versionSharedWith = async (grant: object) => {
        await share(grant);
        await saveTides({ content: text("Opened.", marker("heir")) });
        return (await historyOf(tides))[0]!;
      };
      const reword = (body: string) => saveTides({ sections: [heir(body)] });

      it("shares a section with nobody once its words change, also after the restore is undone", async () => {
        const version = await withHeir();
        await reword("There is an heir.");
        await share({ audience: "MEMBER", memberId: mira.memberId });
        expect(await read()).toContain("There is an heir.");

        const restored = await restore(version.id).expect(200);

        expect(restored.body.notices).toEqual([
          'A secret section of the lore article "Tides" got its earlier words back and is shared with nobody until you share it again.',
        ]);
        expect(await read()).not.toContain("heir");
        expect(await prisma.knowledgeGrant.count()).toBe(0);
        await api(dana, "post", `/history/${restored.body.id}/undo`).expect(
          200,
        );
        expect(await storedSections()).toEqual([heir("There is an heir.")]);
        expect(await read()).not.toContain("heir");
      });

      it("keeps the words an undo replaced while it stops sharing the section", async () => {
        await reword("There is an heir.");
        const [version] = await historyOf(tides);
        await share({ audience: "ALL_PLAYERS" });
        await api(dana, "post", `/history/${version!.id}/undo`).expect(200);
        expect(await read()).not.toContain("heir");

        await restore(version!.id).expect(200);

        expect(await storedSections()).toEqual([heir("There is an heir.")]);
        expect(await read()).not.toContain("heir");
      });

      it("keeps sharing a section whose words don't change", async () => {
        const version = await withHeir();
        await share({ audience: "ALL_PLAYERS" });
        await saveTides({ content: text("Closed.", marker("heir")) });

        await restore(version.id).expect(200);

        expect(await read()).toContain("Open.");
        expect(await read()).toContain("Kael is the heir.");
      });

      // In each case the section was shared before its words were replaced, and
      // the reader is someone who could never read the replaced words.

      it("doesn't show replaced words to a player who joined later", async () => {
        const version = await versionSharedWith({ audience: "ALL_PLAYERS" });
        await reword("There is an heir.");
        const noor = await fixture.join(dana, slug, "PLAYER", "Noor");
        expect(await read(noor)).toContain("There is an heir.");

        await restore(version.id).expect(200);

        expect(await read(noor)).not.toContain("heir");
      });

      it("doesn't show replaced words to the player a character was given to later", async () => {
        const kael = await api(dana, "post", "/entities", {
          type: "CHARACTER",
          name: "Kael",
        }).expect(201);
        const entityId = kael.body.id as string;
        const version = await versionSharedWith({
          audience: "CHARACTER",
          characterId: entityId,
        });
        await reword("There is an heir.");
        await prisma.characterAssignment.create({
          data: { projectId, entityId, memberId: mira.memberId },
        });
        expect(await read()).toContain("There is an heir.");

        await restore(version.id).expect(200);

        expect(await read()).not.toContain("heir");
      });

      it("doesn't show words written and replaced while a player was removed to that player", async () => {
        await share({ audience: "ALL_PLAYERS" });
        await api(dana, "delete", `/members/${mira.memberId}`).expect(204);
        await reword("Kael fled.");
        const [version] = await historyOf(tides);
        await reword("There is an heir.");
        const link = await api(dana, "post", "/members/invites", {
          role: "PLAYER",
          email: mira.email,
          expiresInDays: 7,
        }).expect(201);
        const token = new URL(link.body.url).pathname.split("/").pop()!;
        await fixture
          .as(mira, "post", `/v1/invites/${token}/accept`)
          .expect(201);
        expect(await read()).toContain("There is an heir.");

        await restore(version!.id).expect(200);

        expect(await read()).not.toContain("Kael fled.");
      });

      it("doesn't show words replaced before the players' present reached the section", async () => {
        const event = await prisma.timelineEvent.create({
          data: { projectId, name: "The crowning", date: "300", sortOrder: 1 },
        });
        await prisma.project.update({
          where: { id: projectId },
          data: { playersNowSet: true, playersNowDate: "200" },
        });
        const version = await versionSharedWith({
          audience: "ALL_PLAYERS",
          fromSet: true,
          fromEventId: event.id,
        });
        expect(await read()).not.toContain("heir");
        await reword("There is an heir.");
        await prisma.project.update({
          where: { id: projectId },
          data: { playersNowDate: null, playersNowEventId: event.id },
        });
        await module.get(VisibilityVersions).changed(projectId);
        expect(await read()).toContain("There is an heir.");

        await restore(version.id).expect(200);

        expect(await read()).not.toContain("heir");
      });

      it("refuses the player, whatever the entry", async () => {
        const version = await withHeir();
        await saveTides({ content: "Now." });

        const real = await restore(version.id, mira).expect(403);
        const missing = await restore("no-such-entry", mira).expect(403);

        expect(real.body).toEqual(missing.body);
        for (const entryId of [version.id, "no-such-entry"]) {
          const preview = await api(
            mira,
            "get",
            `/history/${entryId}/restore`,
          ).expect(403);
          expect(preview.body).toEqual(real.body);
        }
        expect(await storedTides()).toContain("Now.");
      });
    });
  });
});
