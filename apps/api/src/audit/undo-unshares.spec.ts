import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import type { INestApplication } from "@nestjs/common";
import type { TestingModule } from "@nestjs/testing";
import { ApiKeysService } from "../api-keys/api-keys.service";
import { PrismaService } from "../prisma/prisma.service";
import { ProjectsService } from "../projects/projects.service";
import { cleanDatabase, createTestApp } from "../test/helpers";
import { TestMcpClient } from "../test/mcp-client";
import {
  type Member,
  type Session,
  worldMembersFixture,
} from "../test/world-members";

/*
 * Who can read a secret section after an undo. One that gets earlier words
 * back, or comes back after it was deleted, is shared with nobody until an
 * author shares it again. Mira and Ben are players.
 */

const id = (name: string) => name.padEnd(24, "0");
const marker = (name: string) => `<!-- loreum:section ${id(name)} -->`;
const text = (...blocks: string[]) => blocks.join("\n\n");

const OLDER = "The king murdered his brother.";
const NEWER = "The king is ill.";

const GOT_WORDS_BACK =
  "This section got its earlier words back and is shared with nobody until you share it again.";
const WILL_GET_WORDS_BACK =
  "This section gets its earlier words back and will be shared with nobody until you share it again.";

describe("Undo and who can read a secret section (integration)", () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let module: TestingModule;
  let fixture: ReturnType<typeof worldMembersFixture>;
  let dana: Session;
  let mira: Member;
  let ben: Member;
  let slug: string;
  let projectId: string;
  let kaelId: string;
  let tidesId: string;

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

  const api = (
    session: Session,
    method: "get" | "post" | "patch" | "put" | "delete",
    path: string,
  ) => fixture.as(session, method, `/v1/projects/${slug}${path}`);

  /** Sends an author's change, which must be accepted. */
  async function save(
    method: "post" | "patch" | "put" | "delete",
    path: string,
    body?: object,
  ) {
    const res = await api(dana, method, path).send(body);
    if (res.status >= 300) throw new Error(`${res.status} ${res.text}`);
    return res;
  }

  /** The answer of an MCP tool to the author, parsed. */
  async function tool<T>(name: string, args: object): Promise<T> {
    const { key } = await module
      .get(ApiKeysService)
      .create(projectId, dana.userId, {
        name: "test",
        permissions: "READ_WRITE",
      });
    const client = new TestMcpClient(app, `/v1/mcp/${slug}`, key);
    await client.initialize();
    const { message } = await client.rpc("tools/call", {
      name,
      arguments: args,
    });
    await prisma.apiKey.deleteMany({ where: { projectId } });
    const result = message?.result;
    if (!result || result.isError) throw new Error(JSON.stringify(message));
    return JSON.parse(result.content![0]!.text) as T;
  }

  const latest = async (targetId = tidesId) =>
    (
      await prisma.ledgerEntry.findFirstOrThrow({
        where: { projectId, targetId },
        orderBy: { sequence: "desc" },
      })
    ).id;

  const undo = async (entryId: string) =>
    (await save("post", `/history/${entryId}/undo`)).body as {
      id: string;
      notices: string[];
    };
  const undoByMcp = (entryId: string) =>
    tool<{ id: string; notices: string[] }>("undo_change", { entryId });

  const reword = (body: string) =>
    save("patch", "/lore/tides", {
      sections: [{ id: id("king"), field: "content", body }],
    });
  const removeSection = () =>
    save("patch", "/lore/tides", {
      content: "Open.",
      sections: [{ id: id("king"), field: "content", body: OLDER }],
    });
  const share = (change: object, section = "king") =>
    save("patch", `/knowledge/section/${id(section)}`, change);
  const toAllPlayers = { audience: "ALL_PLAYERS" };
  const toKael = () => ({ audience: "CHARACTER", character: { id: kaelId } });
  const play = (member: Member, entityIds: string[]) =>
    save("put", `/members/${member.memberId}/characters`, { entityIds });

  const reads = async (session: Session) =>
    (await api(session, "get", "/lore/tides").expect(200)).body
      .content as string;
  const OPEN = "Open.";
  const grants = () => prisma.knowledgeGrant.count();
  const words = async (name = "king") =>
    (await prisma.textSection.findUniqueOrThrow({ where: { id: id(name) } }))
      .body;

  beforeEach(async () => {
    await cleanDatabase(prisma);
    dana = await fixture.signIn("Dana");
    ({ slug, id: projectId } = await module
      .get(ProjectsService)
      .create(dana.userId, { name: "Saltmere", kind: "TABLETOP" }));
    kaelId = (
      await save("post", "/entities", { type: "CHARACTER", name: "Kael" })
    ).body.id;
    mira = await fixture.join(dana, slug, "PLAYER", "Mira");
    tidesId = (
      await save("post", "/lore", {
        title: "Tides",
        content: text(OPEN, marker("king")),
        sections: [{ id: id("king"), field: "content", body: OLDER }],
      })
    ).body.id;
  });

  describe.each([
    ["REST", undo],
    ["MCP", undoByMcp],
  ])("through %s", (_channel, undoEntry) => {
    it("doesn't show a player who joined after a rewrite the earlier words", async () => {
      await share({ set: [toAllPlayers] });
      await reword(NEWER);
      const rewrite = await latest();
      ben = await fixture.join(dana, slug, "PLAYER", "Ben");
      expect(await reads(ben)).toBe(text(OPEN, NEWER));

      const undone = await undoEntry(rewrite);

      expect(await reads(ben)).toBe(OPEN);
      expect(await reads(mira)).toBe(OPEN);
      expect(await words()).toBe(OLDER);
      expect(await grants()).toBe(0);
      expect(undone.notices).toEqual([GOT_WORDS_BACK]);
    });

    it("doesn't show the earlier words to the player a shared character was given to since", async () => {
      ben = await fixture.join(dana, slug, "PLAYER", "Ben");
      await play(mira, [kaelId]);
      await share({ set: [toKael()] });
      await reword(NEWER);
      const rewrite = await latest();
      await play(mira, []);
      await play(ben, [kaelId]);
      expect(await reads(ben)).toBe(text(OPEN, NEWER));

      const undone = await undoEntry(rewrite);

      expect(await reads(ben)).toBe(OPEN);
      expect(undone.notices).toEqual([GOT_WORDS_BACK]);
    });

    it.each([
      ["a deleted section", removeSection],
      ["a deleted record's section", () => save("delete", "/lore/tides")],
    ])("brings back %s shared with nobody", async (_what, remove) => {
      await share({ set: [toAllPlayers] });
      await remove();

      const undone = await undoEntry(await latest());

      expect(await reads(mira)).toBe(OPEN);
      expect(await words()).toBe(OLDER);
      expect(await grants()).toBe(0);
      expect(undone.notices).toEqual([GOT_WORDS_BACK]);
    });

    it("counts the sections that a batch gave other words", async () => {
      await save("post", "/lore", {
        title: "Crown",
        content: marker("crown"),
        sections: [{ id: id("crown"), field: "content", body: OLDER }],
      });
      await share({ set: [toAllPlayers] });
      await share({ set: [toAllPlayers] }, "crown");
      const section = (name: string) => [
        { id: id(name), field: "content", body: NEWER },
      ];
      const { historyEntryId } = await tool<{ historyEntryId: string }>(
        "lore",
        {
          update_articles: [
            { articleSlug: "tides", sections: section("king") },
            { articleSlug: "crown", sections: section("crown") },
          ],
        },
      );

      const undone = await undoEntry(historyEntryId);

      expect(await reads(mira)).toBe(OPEN);
      expect([await words("king"), await words("crown")]).toEqual([
        OLDER,
        OLDER,
      ]);
      expect(await grants()).toBe(0);
      expect(undone.notices).toEqual([
        "2 secret sections got their earlier words back and are shared with nobody until you share them again.",
      ]);
    });
  });

  it.each<[string, string, () => Promise<string>, () => string]>([
    ...(["description", "backstory", "notes"] as const).map(
      (field): [string, string, () => Promise<string>, () => string] => [
        `a character's ${field}`,
        field,
        async () => kaelId,
        () => "/entities/kael",
      ],
    ),
    [
      "an event's description",
      "description",
      async () =>
        (
          await save("post", "/timeline", {
            name: "Feast",
            date: "1100-01-01",
          })
        ).body.id,
      () => "/timeline/",
    ],
  ])("covers %s", async (_what, field, record, path) => {
    const recordId = await record();
    const at = path().endsWith("/") ? path() + recordId : path();
    const edit = (body: string) =>
      save("patch", at, {
        [field]: marker("field"),
        sections: [{ id: id("field"), field, body }],
      });
    await edit(OLDER);
    await share({ set: [toAllPlayers] }, "field");
    await edit(NEWER);

    const rewrite = await undo(await latest(recordId));
    const afterRewrite = await grants();
    await share({ set: [toAllPlayers] }, "field");
    await save("delete", at);
    const deletion = await undo(await latest(recordId));

    expect([afterRewrite, await grants()]).toEqual([0, 0]);
    expect(await words("field")).toBe(OLDER);
    expect([...rewrite.notices, ...deletion.notices]).toEqual([
      GOT_WORDS_BACK,
      GOT_WORDS_BACK,
    ]);
  });

  it("brings back the sections of the entities deleted with their type shared with nobody", async () => {
    const type = await save("post", "/entity-types", {
      name: "Sword",
      icon: "sword",
      color: "#888888",
    });
    await save("post", "/entities", {
      type: "ITEM",
      name: "Dawn",
      item: { itemTypeId: type.body.id },
      description: marker("sword"),
      sections: [{ id: id("sword"), field: "description", body: OLDER }],
    });
    await share({ set: [toAllPlayers, toKael()] }, "sword");
    await save("delete", "/entities/kael");
    const kaelDeleted = await latest(kaelId);
    await save("delete", `/entity-types/${type.body.slug}?entities=delete`);
    expect(await prisma.textSection.count({ where: { id: id("sword") } })).toBe(
      0,
    );

    const undone = await undo(await latest(type.body.id));
    const kaelUndone = await undo(kaelDeleted);

    expect(await words("sword")).toBe(OLDER);
    expect(await grants()).toBe(0);
    expect(undone.notices).toEqual([GOT_WORDS_BACK]);
    expect(kaelUndone.notices).toEqual([
      'Not shared again: a secret section of the entity "Dawn", because its words may have changed since the deletion.',
    ]);
  });

  describe("keeps the sharing", () => {
    it("of a section whose words the undo leaves alone", async () => {
      await save("patch", "/lore/tides", {
        content: text(OPEN, marker("king"), marker("queen")),
        sections: [
          { id: id("king"), field: "content", body: OLDER },
          { id: id("queen"), field: "content", body: "The queen knows." },
        ],
      });
      await share({ set: [toAllPlayers] });
      await share({ set: [toAllPlayers] }, "queen");
      await save("patch", "/lore/tides", {
        content: text("Rewritten.", marker("king"), marker("queen")),
        sections: [{ id: id("king"), field: "content", body: NEWER }],
      });

      const undone = await undo(await latest());

      expect(await reads(mira)).toBe(text(OPEN, "The queen knows."));
      expect(undone.notices).toEqual([GOT_WORDS_BACK]);
    });

    it("when only the open text comes back", async () => {
      await share({ set: [toAllPlayers] });
      await save("patch", "/lore/tides", {
        content: text("Rewritten.", marker("king")),
      });

      const undone = await undo(await latest());

      expect(await reads(mira)).toBe(text(OPEN, OLDER));
      expect(undone.notices).toEqual([]);
    });

    it("when a change of sharing is undone", async () => {
      await share({ set: [toAllPlayers] });
      await share({ remove: [toAllPlayers] });
      expect(await reads(mira)).toBe(OPEN);

      const undone = await undo(await latest());

      expect(await reads(mira)).toBe(text(OPEN, OLDER));
      expect(undone.notices).toEqual([]);
    });

    it("when the undo of a rename puts the old name back in a link", async () => {
      await reword("[[Kael]] murdered his brother, [[Kael|he]] says.");
      await share({ set: [toAllPlayers] });
      await save("patch", "/entities/kael", { name: "King Kael" });
      expect(await words()).toBe(
        "[[King Kael]] murdered his brother, [[King Kael|he]] says.",
      );

      const undone = await undo(await latest(kaelId));

      expect(await words()).toBe(
        "[[Kael]] murdered his brother, [[Kael|he]] says.",
      );
      expect(await grants()).toBe(1);
      expect(undone.notices).toEqual([]);
    });

    it("when a batch changed the words and changed them back", async () => {
      await share({ set: [toAllPlayers] });
      const rewrite = (body: string) => ({
        articleSlug: "tides",
        sections: [{ id: id("king"), field: "content", body }],
      });
      const { historyEntryId } = await tool<{ historyEntryId: string }>(
        "lore",
        { update_articles: [rewrite(NEWER), rewrite(OLDER)] },
      );

      const undone = await undo(historyEntryId);

      expect(await reads(mira)).toBe(text(OPEN, OLDER));
      expect(undone.notices).toEqual([]);
    });
  });

  it("unshares a section whose link was changed to another record, when that is undone", async () => {
    await save("post", "/entities", { type: "CHARACTER", name: "Sena" });
    await reword("[[Kael]] is the murderer.");
    await share({ set: [toAllPlayers] });
    await reword("[[Sena]] is the murderer.");

    await undo(await latest());

    expect(await words()).toBe("[[Kael]] is the murderer.");
    expect(await grants()).toBe(0);
  });

  it("says nothing about a section that was shared with nobody", async () => {
    await reword(NEWER);

    expect((await undo(await latest())).notices).toEqual([]);
    expect(await words()).toBe(OLDER);
  });

  it("refuses to undo the undo, and undoing the rewrite made again keeps the section unshared", async () => {
    await share({ set: [toAllPlayers] });
    await reword(NEWER);
    const { id: undoId } = await undo(await latest());

    await api(dana, "post", `/history/${undoId}/undo`).expect(400);
    await reword(NEWER);
    const readsAgain = await reads(mira);
    await undo(await latest());

    expect(readsAgain).toBe(OPEN);
    expect(await reads(mira)).toBe(OPEN);
    expect(await grants()).toBe(0);
  });

  it("can be shared again after the undo", async () => {
    await share({ set: [toAllPlayers] });
    await reword(NEWER);
    await undo(await latest());

    await share({ set: [toAllPlayers] });

    expect(await reads(mira)).toBe(text(OPEN, OLDER));
  });

  it("records the lost sharing in the undo's history entry", async () => {
    await share({ set: [toAllPlayers] });
    await reword(NEWER);

    const undone = await undo(await latest());

    const entry = await api(dana, "get", `/history/${undone.id}`).expect(200);
    expect(entry.body.beforeData.knownBy).toEqual([
      "of a secret section to all players",
    ]);
    expect(entry.body.afterData.knownBy).toBeUndefined();
    expect(
      entry.body.changes.map(({ label }: { label: string }) => label),
    ).toContain("Who knows this");
  });

  describe("an older change undone afterwards", () => {
    it("doesn't share the section again when it changed who knows another part of the record", async () => {
      await share({ set: [toAllPlayers] });
      await save("patch", `/knowledge/lore/${tidesId}`, { set: [toKael()] });
      const older = await latest();
      await reword(NEWER);
      await undo(await latest());

      await undo(older);

      expect(await reads(mira)).toBe(OPEN);
      expect(await grants()).toBe(0);
    });

    it("doesn't share the section again after the record's deletion was undone", async () => {
      await share({ set: [toAllPlayers] });
      await save("patch", `/knowledge/lore/${tidesId}`, { set: [toKael()] });
      const older = await latest();
      await save("delete", "/lore/tides");
      await undo(await latest());

      await undo(older);

      expect(await reads(mira)).toBe(OPEN);
      expect(await grants()).toBe(0);
    });
  });

  describe("shared with a character that is deleted meanwhile", () => {
    const NOT_SHARED =
      'Not shared again: a secret section of the lore article "Tides", because its words may have changed since the deletion.';

    beforeEach(async () => {
      await play(mira, [kaelId]);
      await share({ set: [toKael()] });
    });

    it.each<[string, () => Promise<unknown>, () => Promise<unknown>]>([
      ["before", () => reword(NEWER), async () => {}],
      ["after", async () => {}, () => reword(NEWER)],
    ])(
      "stays unshared when the character comes back, for a rewrite made %s the deletion",
      async (_when, before, after) => {
        await before();
        const rewriteBefore = await latest();
        await save("delete", "/entities/kael");
        const deletion = await latest(kaelId);
        await after();
        const rewriteAfter = await latest();
        await undo(
          rewriteAfter === rewriteBefore ? rewriteBefore : rewriteAfter,
        );
        expect(await words()).toBe(OLDER);

        const undone = await undo(deletion);
        await play(mira, [kaelId]);

        expect(await reads(mira)).toBe(OPEN);
        expect(undone.notices).toEqual([NOT_SHARED]);
      },
    );

    it("is shared with the character again while no undo changed its words", async () => {
      await save("delete", "/entities/kael");
      const deletion = await latest(kaelId);
      await save("patch", "/lore/tides", {
        content: text("Rewritten.", marker("king")),
      });

      const undone = await undo(deletion);
      await play(mira, [kaelId]);

      expect(await reads(mira)).toBe(text("Rewritten.", OLDER));
      expect(undone.notices).toEqual([]);
    });
  });

  describe("the preview", () => {
    const preview = (entryId: string, session: Session = dana) =>
      api(session, "get", `/history/${entryId}/undo`);

    it("says what the undo will stop sharing, and changes nothing", async () => {
      await share({ set: [toAllPlayers] });
      await reword(NEWER);

      const res = await preview(await latest()).expect(200);

      expect(res.body).toEqual({ notices: [WILL_GET_WORDS_BACK] });
      expect(await reads(mira)).toBe(text(OPEN, NEWER));
    });

    it("counts several sections", async () => {
      await save("patch", "/lore/tides", {
        content: text(OPEN, marker("king"), marker("queen")),
        sections: [
          { id: id("king"), field: "content", body: OLDER },
          { id: id("queen"), field: "content", body: "The queen knows." },
        ],
      });
      await share({ set: [toAllPlayers] });
      await share({ set: [toAllPlayers] }, "queen");
      await save("delete", "/lore/tides");

      const res = await preview(await latest()).expect(200);

      expect(res.body).toEqual({
        notices: [
          "2 secret sections get their earlier words back and will be shared with nobody until you share them again.",
        ],
      });
    });

    it("tells a player nothing", async () => {
      await share({ set: [toAllPlayers] });
      await reword(NEWER);

      const res = await preview(await latest(), mira).expect(200);

      expect(res.body).toEqual({ notices: [] });
    });

    it("refuses an entry that can't be undone", async () => {
      await reword(NEWER);
      const rewrite = await latest();
      const { id: undoId } = await undo(rewrite);

      await preview(undoId).expect(400);
      await preview(rewrite).expect(409);
      await preview("nothing").expect(404);
    });
  });
});
