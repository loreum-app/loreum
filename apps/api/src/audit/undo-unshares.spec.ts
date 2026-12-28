import { setTimeout as sleep } from "node:timers/promises";
import {
  afterAll,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest";
import type { INestApplication } from "@nestjs/common";
import type { TestingModule } from "@nestjs/testing";
import { ApiKeysService } from "../api-keys/api-keys.service";
import { PrismaService } from "../prisma/prisma.service";
import { ProjectsService } from "../projects/projects.service";
import { cleanDatabase, createTestApp } from "../test/helpers";
import { heldTransaction, sessionsWait } from "../test/held-transaction";
import { TestMcpClient } from "../test/mcp-client";
import { lockRecord } from "./record-snapshot";
import { EntriesToUndo } from "./undo-entries";
import {
  type Member,
  type Session,
  worldMembersFixture,
} from "../test/world-members";

/*
 * Who can read something secret after an undo. A section, another name, a
 * status change, or a record that gets earlier words back, or comes back after
 * it was deleted, is shared with nobody until an author shares it again. Mira
 * and Ben are players.
 */

const id = (name: string) => name.padEnd(24, "0");
const marker = (name: string) => `<!-- loreum:section ${id(name)} -->`;
const text = (...blocks: string[]) => blocks.join("\n\n");

const OLDER = "The king murdered his brother.";
const NEWER = "The king is ill.";

const GOT_WORDS_BACK =
  'A secret section of the lore article "Tides" got its earlier words back and is shared with nobody until you share it again.';
const CAME_BACK =
  'A secret section of the lore article "Tides" came back and is shared with nobody until you share it again.';
const WILL_GET_WORDS_BACK =
  "This section gets its earlier words back and will be shared with nobody until you share it again.";

describe("Undo and who can read something secret (integration)", () => {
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
    process.env.QUESTS_ENABLED = "true";
    ({ app, prisma, module } = await createTestApp());
    fixture = worldMembersFixture(app, prisma, module);
  });

  afterAll(async () => {
    delete process.env.COLLABORATION_ENABLED;
    delete process.env.SECRET_SECTIONS_ENABLED;
    delete process.env.QUESTS_ENABLED;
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
      expect(undone.notices).toEqual([CAME_BACK]);
    });

    it("names the records of the sections that a batch gave other words", async () => {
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
        'These got their earlier words back and are shared with nobody until you share them again: a secret section of the lore article "Crown", and a secret section of the lore article "Tides".',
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
    // Written directly: an entity's notes can't be shared any more, but what
    // an earlier release shared in them is still stored.
    const shareField = () =>
      prisma.knowledgeGrant.create({
        data: { projectId, sectionId: id("field"), audience: "ALL_PLAYERS" },
      });
    await edit(OLDER);
    await shareField();
    await edit(NEWER);

    const rewrite = await undo(await latest(recordId));
    const afterRewrite = await grants();
    await shareField();
    await save("delete", at);
    const deletion = await undo(await latest(recordId));

    expect([afterRewrite, await grants()]).toEqual([0, 0]);
    expect(await words("field")).toBe(OLDER);
    expect(rewrite.notices).toEqual([
      expect.stringMatching(
        /^A secret section of the .* got its earlier words/,
      ),
    ]);
    expect(deletion.notices).toEqual([
      expect.stringMatching(/^A secret section of the .* came back and is/),
    ]);
  });

  it.each([
    ["REST", undo],
    ["MCP", undoByMcp],
  ])(
    "unshares a section that the undo of a move into Notes through %s takes out of them, and says so",
    async (_channel, undoEntry) => {
      const section = (field: string) => [
        { id: id("oath"), field, body: OLDER },
      ];
      await save("patch", "/entities/kael", {
        description: text(OPEN, marker("oath")),
        sections: section("description"),
      });
      await share({ set: [toAllPlayers] }, "oath");
      await save("patch", "/entities/kael", {
        notes: marker("oath"),
        sections: section("notes"),
      });
      const move = await latest(kaelId);

      const preview = await api(dana, "get", `/history/${move}/undo`).expect(
        200,
      );
      const undone = await undoEntry(move);

      expect(preview.body.notices).toEqual([
        "This section comes back and will be shared with nobody until you share it again.",
      ]);
      expect(undone.notices).toEqual([
        'A secret section of the entity "Kael" came back and is shared with nobody until you share it again.',
      ]);
      expect(await grants()).toBe(0);
      const kael = await api(mira, "get", "/entities/kael").expect(200);
      expect(kael.body.description).toBe(OPEN);
    },
  );

  describe("another name and a status change", () => {
    let nameId: string;
    let statusId: string;
    const edit = (body: object) => save("patch", "/entities/anakin", body);
    const shareWith = (kind: string, target: string, change: object) =>
      save("patch", `/knowledge/${kind}/${target}`, change);
    /** The names of Anakin that a player reads. */
    const namesRead = async (session: Session) =>
      (
        await api(session, "get", "/entities/anakin").expect(200)
      ).body.names.map(({ name }: { name: string }) => name);
    const statusesRead = async (session: Session) =>
      (
        await api(session, "get", "/entities/anakin").expect(200)
      ).body.statuses.map(({ status }: { status: string }) => status);
    let anakinId: string;

    beforeEach(async () => {
      const duel = await save("post", "/timeline", {
        name: "Duel",
        date: "1100-01-01",
      });
      const { body } = await save("post", "/entities", {
        type: "CHARACTER",
        name: "Anakin",
        names: [{ name: "Darth Vader", secret: true }],
        statuses: [{ status: "Fallen", eventId: duel.body.id, secret: true }],
      });
      anakinId = body.id;
      nameId = body.names[0].id;
      statusId = body.statuses[0].id;
      ben = await fixture.join(dana, slug, "PLAYER", "Ben");
    });

    it("doesn't show an earlier secret name to the player a shared character was given to since", async () => {
      await shareWith("name", nameId, { set: [toKael()] });
      await edit({ names: [{ id: nameId, name: "Lord V", secret: true }] });
      const rewrite = await latest(anakinId);
      await play(ben, [kaelId]);
      expect(await namesRead(ben)).toEqual(["Lord V"]);

      const undone = await undo(rewrite);

      expect(await namesRead(ben)).toEqual([]);
      expect(undone.notices).toEqual([
        'The secret name "Darth Vader" of the entity "Anakin" got its earlier words back and is shared with nobody until you share it again.',
      ]);
    });

    it("doesn't show an earlier secret status to a player who joined since", async () => {
      await shareWith("status", statusId, { set: [toAllPlayers] });
      await edit({
        statusesPatch: { update: [{ id: statusId, status: "Missing" }] },
      });
      expect(await statusesRead(ben)).toEqual(["Missing"]);

      const undone = await undo(await latest(anakinId));

      expect(await statusesRead(ben)).toEqual([]);
      expect(undone.notices).toEqual([
        'The secret status change "Fallen" of the entity "Anakin" got its earlier words back and is shared with nobody until you share it again.',
      ]);
    });

    it("brings back a removed name shared with nobody", async () => {
      await shareWith("name", nameId, { set: [toAllPlayers] });
      await edit({ names: [] });

      const undone = await undo(await latest(anakinId));

      expect(await namesRead(ben)).toEqual([]);
      expect(undone.notices).toEqual([
        'The secret name "Darth Vader" of the entity "Anakin" came back and is shared with nobody until you share it again.',
      ]);
    });

    it("keep their sharing when the undo removes another name", async () => {
      await shareWith("name", nameId, { set: [toAllPlayers] });
      await shareWith("status", statusId, { set: [toAllPlayers] });
      await edit({
        namesPatch: { add: [{ name: "Ani" }] },
        summary: "A pilot.",
      });

      const undone = await undo(await latest(anakinId));

      expect(await namesRead(ben)).toEqual(["Darth Vader"]);
      expect(await statusesRead(ben)).toEqual(["Fallen"]);
      expect(undone.notices).toEqual([]);
    });

    it("a name stays unshared when the character it was shared with comes back", async () => {
      await shareWith("name", nameId, { set: [toKael()] });
      await edit({ names: [{ id: nameId, name: "Lord V", secret: true }] });
      const rewrite = await latest(anakinId);
      await save("delete", "/entities/kael");
      const deletion = await latest(kaelId);
      await undo(rewrite);

      const undone = await undo(deletion);
      await play(ben, [kaelId]);

      expect(await namesRead(ben)).toEqual([]);
      expect(undone.notices).toEqual([
        'Not shared again: another name of the entity "Anakin", because its words may have changed since the deletion.',
      ]);
    });
  });

  describe("a secret record", () => {
    /** Each kind: how to create it, change its words, and what it is called. */
    const RECORDS: [
      string,
      string,
      object,
      (body: { id: string; slug: string }) => string,
      object,
      string,
    ][] = [
      [
        "entity",
        "/entities",
        { type: "CHARACTER", name: "Orrin", summary: "A spy.", secret: true },
        ({ slug }) => `/entities/${slug}`,
        { summary: "A clerk." },
        'entity "Orrin"',
      ],
      [
        "entity",
        "/entities",
        {
          type: "CHARACTER",
          name: "Orrin",
          character: { species: "Dragon" },
          secret: true,
        },
        ({ slug }) => `/entities/${slug}`,
        { character: { species: "Human" } },
        'entity "Orrin"',
      ],
      [
        "entity",
        "/entities",
        {
          type: "CHARACTER",
          name: "Orrin",
          names: [{ name: "The Knife" }],
          secret: true,
        },
        ({ slug }) => `/entities/${slug}`,
        { names: [{ name: "The Clerk" }] },
        'entity "Orrin"',
      ],
      [
        "lore",
        "/lore",
        { title: "Oath", content: "Sworn in salt.", secret: true },
        ({ slug }) => `/lore/${slug}`,
        { content: "Never sworn." },
        'lore article "Oath"',
      ],
      [
        "event",
        "/timeline",
        { name: "Ambush", date: "1150-01-01", secret: true },
        ({ id }) => `/timeline/${id}`,
        { name: "Meeting" },
        'timeline event "Ambush"',
      ],
      [
        "era",
        "/timeline/eras",
        {
          name: "Silence",
          startDate: 1100,
          endDate: 1200,
          description: "All were dead.",
          secret: true,
        },
        ({ slug }) => `/timeline/eras/${slug}`,
        { description: "Nobody spoke." },
        'era "Silence"',
      ],
      [
        "relationship",
        "/relationships",
        {
          sourceEntitySlug: "kael",
          targetEntitySlug: "sena",
          label: "Spies on",
          targetLabel: "Is spied on by",
          secret: true,
        },
        ({ id }) => `/relationships/${id}`,
        { label: "Knows", targetLabel: "Is known by" },
        'relationship "Spies on"',
      ],
      [
        "quest",
        "/quests",
        { name: "Kill the king" },
        ({ slug }) => `/quests/${slug}`,
        { name: "Meet the king" },
        'quest "Kill the king"',
      ],
    ];

    beforeEach(() =>
      save("post", "/entities", { type: "CHARACTER", name: "Sena" }),
    );

    it.each(RECORDS)(
      "of the kind %s (%#) that gets earlier words back, or comes back, is shared with nobody",
      async (kind, path, body, address, change, called) => {
        const { body: record } = await save("post", path, body);
        const shareRecord = () =>
          save("patch", `/knowledge/${kind}/${record.id}`, {
            set: [toAllPlayers],
          });
        await shareRecord();
        await save("patch", address(record), change);

        const rewrite = await undo(await latest(record.id));
        const afterRewrite = await grants();
        await shareRecord();
        const { slug } =
          kind === "quest"
            ? await prisma.quest.findUniqueOrThrow({
                where: { id: record.id },
              })
            : record;
        await save("delete", address({ id: record.id, slug }));
        const deletion = await undo(await latest(record.id));

        expect([afterRewrite, await grants()]).toEqual([0, 0]);
        expect(rewrite.notices).toEqual([
          `The ${called} got its earlier words back and is shared with nobody until you share it again.`,
        ]);
        expect(deletion.notices).toEqual([
          `The ${called} came back and is shared with nobody until you share it again.`,
        ]);
      },
    );

    describe("that every player knows", () => {
      let orrinId: string;
      const edit = (body: object) => save("patch", "/entities/orrin", body);
      const NAMES = [{ name: "The Knife" }];
      const picture = async (name: string) =>
        (
          await prisma.image.create({
            data: {
              projectId,
              storageKey: `undo-unshares/${name}.png`,
              contentType: "image/png",
              byteSize: 1,
              width: 1,
              height: 1,
            },
          })
        ).id;
      const spiesOn = async () =>
        (
          await save("post", "/relationships", {
            sourceEntitySlug: "orrin",
            targetEntitySlug: "sena",
            label: "Spies on",
            targetLabel: "Is spied on by",
          })
        ).body.id as string;

      /** Each makes a change to undo, and returns whose history it is in. */
      const CHANGES: [string, () => Promise<string>][] = [
        [
          "an earlier picture from the web",
          async () => {
            await edit({ imageUrl: "https://example.com/knife.png" });
            await edit({ imageUrl: "https://example.com/clerk.png" });
            return orrinId;
          },
        ],
        [
          "a picture taken out of the gallery",
          async () => {
            const imageId = await picture("knife");
            await save("post", "/entities/orrin/images", { imageId });
            await save("delete", `/entities/orrin/images/${imageId}`);
            return orrinId;
          },
        ],
        [
          "an earlier profile picture",
          async () => {
            const [knife, clerk] = [
              await picture("knife"),
              await picture("clerk"),
            ];
            await save("post", "/entities/orrin/images", { imageId: knife });
            await save("post", "/entities/orrin/images", { imageId: clerk });
            await save("patch", `/entities/orrin/images/${clerk}`, {
              isProfile: true,
            });
            return orrinId;
          },
        ],
        [
          "a name that was made secret",
          async () => {
            const { body } = await edit({ names: NAMES });
            const names = [{ id: body.names[0].id, name: "The Knife" }];
            await edit({ names: names.map((n) => ({ ...n, secret: true })) });
            return orrinId;
          },
        ],
        [
          "a status change that was made secret",
          async () => {
            const event = await save("post", "/timeline", {
              name: "Duel",
              date: "1100-01-01",
            });
            const status = { status: "Fallen", eventId: event.body.id };
            const { body } = await edit({ statuses: [status] });
            const { id: statusId } = body.statuses[0];
            await edit({
              statuses: [{ ...status, id: statusId, secret: true }],
            });
            return orrinId;
          },
        ],
        [
          "ordinary text that was made a secret section",
          async () => {
            await edit({ description: text("Open.", OLDER) });
            await edit({
              description: text("Open.", marker("orrin")),
              sections: [
                { id: id("orrin"), field: "description", body: OLDER },
              ],
            });
            return orrinId;
          },
        ],
        [
          "a relationship that was made secret",
          async () => {
            const relationshipId = await spiesOn();
            await save("patch", `/relationships/${relationshipId}`, {
              secret: true,
            });
            return relationshipId;
          },
        ],
        [
          "the earlier label of a relationship",
          async () => {
            const relationshipId = await spiesOn();
            await save("patch", `/relationships/${relationshipId}`, {
              label: "Knows",
              targetLabel: "Is known by",
            });
            return relationshipId;
          },
        ],
        [
          "a deleted relationship",
          async () => {
            const relationshipId = await spiesOn();
            await save("delete", `/relationships/${relationshipId}`);
            return relationshipId;
          },
        ],
        [
          "a relationship deleted with its other end",
          async () => {
            await spiesOn();
            const { id: senaId } = await prisma.entity.findFirstOrThrow({
              where: { projectId, slug: "sena" },
            });
            await save("delete", "/entities/sena");
            return senaId;
          },
        ],
      ];

      beforeEach(async () => {
        const { body } = await save("post", "/entities", {
          type: "CHARACTER",
          name: "Orrin",
          secret: true,
        });
        orrinId = body.id;
        await save("patch", `/knowledge/entity/${orrinId}`, {
          set: [toAllPlayers],
        });
      });

      it.each(CHANGES)(
        "is shared with nobody once an undo shows its readers %s",
        async (_what, change) => {
          const entryId = await latest(await change());
          await api(mira, "get", "/entities/orrin").expect(200);

          const undone = await undo(entryId);

          await api(mira, "get", "/entities/orrin").expect(404);
          expect(undone.notices).toEqual([
            'The entity "Orrin" got its earlier words back and is shared with nobody until you share it again.',
          ]);
        },
      );
    });

    it.each(["patch", "delete"] as const)(
      "the undo of a %s of a relationship waits for a change of either end",
      async (method) => {
        const { body } = await save("post", "/relationships", {
          sourceEntitySlug: "kael",
          targetEntitySlug: "sena",
          label: "Spies on",
          targetLabel: "Is spied on by",
        });
        const { sourceEntityId, targetEntityId } =
          await prisma.relationship.findUniqueOrThrow({
            where: { id: body.id },
          });
        for (const targetId of [sourceEntityId, targetEntityId]) {
          await save(
            method,
            `/relationships/${body.id}`,
            method === "patch" ? { label: `Knows ${targetId}` } : undefined,
          );
          const change = await heldTransaction(prisma, (tx) =>
            lockRecord(tx, { projectId, model: "Entity", targetId }),
          );

          const undone = undo(await latest(body.id));

          await sessionsWait(prisma).finally(() => change.commit());
          await undone;
        }
      },
    );

    it("keeps its sharing when the undo brings back no words a player reads", async () => {
      const { body: era } = await save("post", "/timeline/eras", {
        name: "Silence",
        startDate: 1100,
        endDate: 1200,
        color: "#111111",
        secret: true,
      });
      const { body: orrin } = await save("post", "/entities", {
        type: "CHARACTER",
        name: "Orrin",
        secrets: "He is the heir.",
        secret: true,
      });
      await save("patch", `/knowledge/era/${era.id}`, { set: [toAllPlayers] });
      await save("patch", `/knowledge/entity/${orrin.id}`, {
        set: [toAllPlayers],
      });
      await save("patch", "/timeline/eras/silence", { color: "#222222" });
      await save("patch", "/entities/orrin", {
        secrets: "He is the thief.",
        summary: "A clerk.",
      });

      const recolored = await undo(await latest(era.id));
      const edited = await undo(await latest(orrin.id));

      expect([...recolored.notices, ...edited.notices]).toEqual([]);
      expect(await grants()).toBe(2);
    });

    it("keeps its sharing when its player undoes their own edit", async () => {
      await save("patch", "/entities/kael", { backstory: "Born at sea." });
      await save("patch", `/knowledge/entity/${kaelId}`, {
        secret: true,
        set: [toAllPlayers],
      });
      await play(mira, [kaelId]);
      await api(mira, "patch", "/entities/kael")
        .send({ backstory: "Born on land." })
        .expect(200);

      const undone = await api(
        mira,
        "post",
        `/history/${await latest(kaelId)}/undo`,
      ).expect(200);

      expect(undone.body.notices).toEqual([]);
      expect(await grants()).toBe(1);
    });
  });

  it("names five records that an undo brings back, and counts the rest", async () => {
    const names = ["A", "B", "C", "D", "E", "F", "G"];
    for (const name of names) {
      await save("post", "/lore", { title: name, content: "x", secret: true });
      const { id: target } = await prisma.loreArticle.findFirstOrThrow({
        where: { title: name },
      });
      await save("patch", `/knowledge/lore/${target}`, { set: [toAllPlayers] });
    }
    const { historyEntryId } = await tool<{ historyEntryId: string }>("lore", {
      update_articles: names.map((name) => ({
        articleSlug: name.toLowerCase(),
        content: "y",
      })),
    });

    const undone = await undo(historyEntryId);

    expect(undone.notices).toEqual([
      'These got their earlier words back and are shared with nobody until you share them again: the lore article "G", the lore article "F", the lore article "E", the lore article "D", the lore article "C", and 2 more.',
    ]);
  });

  it("unshares a section whose marker comes back when the section itself didn't change", async () => {
    await share({ set: [toAllPlayers] });
    await save("patch", "/lore/tides", {
      content: text("Rewritten.", marker("king")),
    });
    // A release older than 0.15.0 leaves the section of a removed marker.
    await prisma.loreArticle.update({
      where: { id: tidesId },
      data: { content: "Rewritten." },
    });

    const undone = await undo(await latest());

    expect(await reads(mira)).toBe(OPEN);
    expect(undone.notices).toEqual([CAME_BACK]);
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
    expect(undone.notices).toEqual([
      'A secret section of the entity "Dawn" came back and is shared with nobody until you share it again.',
    ]);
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

    it("when the undo of a rename puts back a name with a colon that isn't a kind of record", async () => {
      const { body: event } = await save("post", "/timeline", {
        name: "Chapter 1: The Fall",
        date: "1100-01-01",
      });
      await reword("It began in [[Chapter 1: The Fall]].");
      await share({ set: [toAllPlayers] });
      await save("patch", `/timeline/${event.id}`, { name: "The Landing" });
      expect(await words()).toBe("It began in [[The Landing]].");

      const undone = await undo(await latest(event.id));

      expect(await words()).toBe("It began in [[Chapter 1: The Fall]].");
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

  it("records it in the entry of each text that the undo of a batch puts back", async () => {
    const names = ["crown", "harbour", "lantern", "winter"];
    for (const name of names) {
      await save("post", "/lore", {
        title: name,
        content: marker(name),
        sections: [{ id: id(name), field: "content", body: OLDER }],
      });
      await share({ set: [toAllPlayers] }, name);
    }
    const { historyEntryId } = await tool<{ historyEntryId: string }>("lore", {
      update_articles: names.map((name) => ({
        articleSlug: name,
        sections: [{ id: id(name), field: "content", body: NEWER }],
      })),
    });

    await undo(historyEntryId);

    expect(await grants()).toBe(0);
    const undone = await prisma.ledgerEntry.findMany({
      where: { projectId, operation: "UNDO" },
      select: { beforeData: true, afterData: true },
    });
    const knownBy = (view: unknown) =>
      (view as { knownBy?: string[] }).knownBy ?? null;
    expect(
      undone.map(({ beforeData, afterData }) => [
        knownBy(beforeData),
        knownBy(afterData),
      ]),
    ).toEqual(names.map(() => [["of a secret section to all players"], null]));
  });

  describe("an older change undone afterwards", () => {
    it("doesn't bring back who knew the section, and says so", async () => {
      await share({ set: [toAllPlayers] });
      await share({ remove: [toAllPlayers] });
      const older = await latest();
      await reword(NEWER);
      await undo(await latest());
      const notShared =
        'Not shared again: a secret section of the lore article "Tides", because an undo brought back earlier words since that change.';

      const preview = await api(dana, "get", `/history/${older}/undo`);
      const undone = await undo(older);

      expect(preview.body.notices).toEqual([notShared]);
      expect(undone.notices).toEqual([notShared]);
      expect(await reads(mira)).toBe(OPEN);
      await share({ set: [toAllPlayers] });
      expect(await reads(mira)).toBe(text(OPEN, OLDER));
    });

    it("doesn't bring back who knew an earlier version of a secret record", async () => {
      const change = (body: object) =>
        save("patch", `/knowledge/lore/${tidesId}`, body);
      await change({ secret: true, set: [toAllPlayers] });
      await change({ remove: [toAllPlayers] });
      const older = await latest();
      await save("patch", "/lore/tides", {
        content: text("Rewritten.", marker("king")),
      });
      await undo(await latest());

      const undone = await undo(older);

      await api(mira, "get", "/lore/tides").expect(404);
      expect(undone.notices).toEqual([
        'Not shared again: the lore article "Tides", because an undo brought back earlier words since that change.',
      ]);
    });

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

        const preview = await api(dana, "get", `/history/${deletion}/undo`);
        const undone = await undo(deletion);
        await play(mira, [kaelId]);

        expect(await reads(mira)).toBe(OPEN);
        expect(preview.body.notices).toEqual([NOT_SHARED]);
        expect(undone.notices).toEqual([NOT_SHARED]);
      },
    );

    it("stays unshared when the character comes back after a restore of the words they knew", async () => {
      const version = await prisma.ledgerEntry.findFirstOrThrow({
        where: { targetId: tidesId, operation: "CREATE" },
      });
      await save("delete", "/entities/kael");
      const deletion = await latest(kaelId);
      await reword(NEWER);
      await save("post", `/history/${version.id}/restore`);
      expect(await words()).toBe(OLDER);

      const undone = await undo(deletion);
      await play(mira, [kaelId]);

      expect(await reads(mira)).toBe(OPEN);
      expect(undone.notices).toEqual([NOT_SHARED]);
    });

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

    it("is answered when reading a large change takes longer than Prisma's usual five seconds", async () => {
      await share({ set: [toAllPlayers] });
      await reword(NEWER);
      const entryId = await latest();
      const find = EntriesToUndo.find.bind(EntriesToUndo);
      const slowly = vi
        .spyOn(EntriesToUndo, "find")
        .mockImplementationOnce(async (...args) => {
          await sleep(5_500);
          return find(...args);
        });

      const res = await preview(entryId);
      slowly.mockRestore();

      expect([res.status, res.body]).toEqual([
        200,
        { notices: [WILL_GET_WORDS_BACK] },
      ]);
    }, 20_000);

    it("counts several sections of one record", async () => {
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
          '2 secret sections of the lore article "Tides" come back and will be shared with nobody until you share them again.',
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
