import { randomUUID } from "crypto";
import { EventEmitter } from "events";
import type { INestApplication } from "@nestjs/common";
import type { TestingModule } from "@nestjs/testing";
import type { Response as ExpressResponse } from "express";
import { strFromU8, unzipSync } from "fflate";
import request from "supertest";
import {
  afterAll,
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest";
import type { Prisma } from "../../generated/prisma/client";
import { PrismaService } from "../prisma/prisma.service";
import { SharedRedis } from "../redis/shared-redis";
import {
  cleanDatabase,
  createAuthenticatedUser,
  createTestApp,
} from "../test/helpers";
import { clientId } from "../test/quest-world";
import {
  MAX_ARCHIVE_STARTS,
  MAX_CONCURRENT_ARCHIVES,
  ProjectExportService,
} from "./project-export.service";

type Row = Record<string, unknown> & { Name: string };

describe("Markdown and game data exports (integration)", () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let module: TestingModule;
  let owner: { id: string; cookie: string };
  let projectId: string;
  /** Record ids by slug. */
  let ids: Record<string, string>;

  beforeAll(async () => {
    // Members and secret records exist only while collaboration is on.
    process.env.COLLABORATION_ENABLED = "true";
    ({ app, prisma, module } = await createTestApp());
  });

  afterAll(async () => {
    await cleanDatabase(prisma);
    await app.close();
  });

  async function signIn(email: string) {
    const auth = await createAuthenticatedUser(prisma, module, { email });
    return { id: auth.user.id, cookie: auth.cookie };
  }

  function get(path: string, cookie = owner.cookie) {
    return request(app.getHttpServer())
      .get(`/v1/projects/saltmere/export/${path}`)
      .set("Cookie", cookie)
      .buffer(true)
      .parse((res, done) => {
        const chunks: Buffer[] = [];
        res.on("data", (chunk: Buffer) => chunks.push(chunk));
        res.on("end", () => done(null, Buffer.concat(chunks)));
      });
  }

  it.each(["export", "export/markdown", "export/game-data"])(
    "refuses %s to a link on another site, and leaves the world's allowance as it is",
    async (path) => {
      const from = (site: string) =>
        request(app.getHttpServer())
          .get(`/v1/projects/saltmere/${path}`)
          .set("Cookie", owner.cookie)
          .set("Sec-Fetch-Site", site);
      const used = async () =>
        (
          await request(app.getHttpServer())
            .get("/v1/projects/saltmere/export/allowance")
            .set("Cookie", owner.cookie)
            .expect(200)
        ).body;
      const before = await used();

      const { body } = await from("cross-site").expect(403);
      expect(body.message).toBe("Start this download from Loreum.");
      expect(await used()).toEqual(before);
      await from("same-site").expect(200);
    },
  );

  async function files(path: string): Promise<Record<string, string>> {
    const res = await get(path).expect(200);
    return Object.fromEntries(
      Object.entries(unzipSync(res.body as Buffer)).map(([name, data]) => [
        name,
        strFromU8(data),
      ]),
    );
  }

  const table = (archive: Record<string, string>, name: string) =>
    JSON.parse(archive[`tables/${name}.json`] ?? "[]") as Row[];
  const row = (archive: Record<string, string>, name: string, id: string) =>
    table(archive, name).find((candidate) => candidate.Name === id);

  async function entity(
    type: "CHARACTER" | "LOCATION" | "ITEM",
    slug: string,
    data: object,
  ) {
    const created = await prisma.entity.create({
      data: { projectId, type, slug, name: slug, ...data },
    });
    ids[slug] = created.id;
    return created.id;
  }

  /**
   * Saltmere: Mira gives a quest that branches at a conversation with the
   * secret Drowned King. Creatures have a sheet with every kind of field.
   */
  beforeEach(async () => {
    await cleanDatabase(prisma);
    owner = await signIn("owner@example.com");
    ids = {};
    const project = await prisma.project.create({
      data: {
        name: "Saltmere",
        slug: "saltmere",
        ownerId: owner.id,
        kind: "VIDEO_GAME",
      },
    });
    projectId = project.id;

    await prisma.entityFieldSchema.create({
      data: {
        projectId,
        entityType: "CHARACTER",
        fieldSchema: [
          { key: "strength", label: "Strength", type: "number" },
          {
            key: "strength_modifier",
            label: "Strength modifier",
            type: "calculated",
            formula: "floor((strength - 10) / 2)",
            format: "signed",
          },
          { key: "patron", label: "Patron", type: "entity_ref" },
        ],
      },
    });
    const creatures = await prisma.itemType.create({
      data: {
        projectId,
        name: "Creatures",
        slug: "creatures",
        fieldSchema: [
          { key: "hit_points", label: "Hit points", type: "pool" },
          { key: "armored", label: "Armored", type: "boolean" },
          {
            key: "habitats",
            label: "Habitats",
            type: "multi_select",
            options: ["Marsh", "Sea"],
          },
          { key: "speed", label: "Speed", type: "number", unit: "m" },
          {
            key: "attacks",
            label: "Attacks",
            type: "table",
            columns: [
              { key: "attack", label: "Attack", type: "text" },
              { key: "damage", label: "Damage", type: "dice" },
              { key: "bonus", label: "Bonus", type: "number" },
            ],
          },
        ],
      },
    });
    await entity("CHARACTER", "drowned-king", {
      name: "The Drowned King",
      secret: true,
      character: { create: {} },
    });
    await entity("CHARACTER", "mira", {
      name: "Mira",
      summary: "Runs the [[Location:Ferry House|ferry]].",
      description: "Tall.\n\n<!-- loreum:section sectionmira000000000 -->",
      secrets: "Serves the king.",
      notes: "Hoarse voice.",
      character: {
        create: {
          species: "Human",
          customFields: { strength: 7, patron: ids["drowned-king"] },
        },
      },
    });
    await prisma.textSection.create({
      data: {
        id: "sectionmira000000000",
        projectId,
        entityId: ids.mira,
        field: "description",
        body: "She has gills.",
      },
    });
    await entity("ITEM", "eel", {
      name: "Marsh eel",
      item: {
        create: {
          itemTypeId: creatures.id,
          fields: {
            hit_points: { current: 9, max: 12 },
            armored: false,
            habitats: ["Marsh", "Sea"],
            speed: "fast",
            attacks: [
              {
                id: "rbite",
                cells: { attack: "Bite", damage: "1d6", bonus: 2 },
              },
            ],
          },
        },
      },
    });

    const conversation = await prisma.conversation.create({
      data: { projectId, name: "At the pier", slug: "at-the-pier" },
    });
    const line = (id: string, data: object) =>
      prisma.conversationLine.create({
        data: {
          id: clientId(id),
          projectId,
          conversationId: conversation.id,
          kind: "LINE",
          ...data,
        },
      });
    await line("open", {
      text: "You came.",
      speakerId: ids["drowned-king"],
    });
    await line("agree", {
      kind: "REPLY",
      parentId: clientId("open"),
      text: "I'll help.",
    });
    await line("refuse", {
      kind: "REPLY",
      parentId: clientId("open"),
      sortOrder: 1,
      text: "Never.",
    });
    await line("sworn", {
      kind: "ENDING",
      parentId: clientId("agree"),
      text: "Sworn",
    });
    ids.conversation = conversation.id;

    const quest = await prisma.quest.create({
      data: {
        projectId,
        name: "The last ferry",
        slug: "the-last-ferry",
        summary: "Cross the water.",
        notes: "The king is the ferryman.",
        reward: "20 silver",
        giverId: ids.mira,
      },
    });
    ids.quest = quest.id;
    const card = (id: string, data: object, y: number) =>
      prisma.questNode.create({
        data: {
          id: clientId(id),
          projectId,
          questId: quest.id,
          kind: "STEP",
          x: 0,
          y,
          ...data,
        },
      });
    await card("arrive", { title: "Arrive" }, 0);
    await card(
      "talk",
      { kind: "CONVERSATION", conversationId: conversation.id },
      100,
    );
    await card("done", { kind: "ENDING", title: "Across" }, 200);
    await prisma.questPath.createMany({
      data: [
        {
          id: clientId("pathone"),
          projectId,
          questId: quest.id,
          fromNodeId: clientId("arrive"),
          toNodeId: clientId("talk"),
        },
        {
          id: clientId("pathtwo"),
          projectId,
          questId: quest.id,
          fromNodeId: clientId("talk"),
          toNodeId: clientId("done"),
          endingLineId: clientId("sworn"),
        },
      ],
    });

    const fact = async (name: string, data: object = {}) => {
      const key = name.toLowerCase();
      const { id } = await prisma.storyFact.create({
        data: {
          projectId,
          name,
          nameKey: key,
          exportKey: key,
          type: "BOOLEAN",
          startValue: "false",
          ...data,
        },
      });
      return id;
    };
    // Renamed after an export: its id there is still made from "Met Mira".
    const metMira = await fact("Knows Mira", {
      exportKey: "met mira",
      description: "She remembers a face.",
    });
    const swore = await fact("Swore to the king");
    const persuasion = await fact("Persuasion 14 or higher");
    const approval = await fact("Approval", {
      type: "NUMBER",
      startValue: "10",
      mergedExportKeys: ["trust"],
    });
    await fact("Faction", { type: "TEXT", startValue: "None" });
    const agrees = { lineId: clientId("agree") };
    const uses: Omit<Prisma.StoryFactUseCreateManyInput, "projectId">[] = [
      {
        nodeId: clientId("arrive"),
        factId: metMira,
        operator: "SET",
        value: "true",
      },
      { ...agrees, factId: metMira, operator: "EQUALS", value: "true" },
      {
        ...agrees,
        factId: approval,
        operator: "AT_LEAST",
        value: "5",
        sortOrder: 1,
      },
      { ...agrees, factId: swore, operator: "SET", value: "true" },
      {
        ...agrees,
        factId: approval,
        operator: "ADD",
        value: "2.5",
        sortOrder: 1,
      },
      {
        ...agrees,
        factId: approval,
        operator: "SUBTRACT",
        value: "1",
        sortOrder: 2,
      },
      {
        lineId: clientId("refuse"),
        factId: persuasion,
        operator: "EQUALS",
        value: "true",
      },
    ];
    await prisma.storyFactUse.createMany({
      data: uses.map((use) => ({ ...use, projectId })),
    });
  });

  describe("game data", () => {
    it("lists its tables in the manifest, each with a schema and the rows it says", async () => {
      const archive = await files("game-data");
      const manifest = JSON.parse(archive["manifest.json"]!);

      expect(manifest).toMatchObject({
        format: "loreum-game-data",
        version: 1,
        world: { id: projectId, name: "Saltmere", slug: "saltmere" },
        containsSecrets: true,
      });
      expect(
        manifest.tables.map(
          (entry: { name: string; rows: number }) =>
            [entry.name, entry.rows] as const,
        ),
      ).toEqual([
        ["Quests", 1],
        ["QuestSteps", 3],
        ["QuestPaths", 2],
        ["Conversations", 1],
        ["ConversationLines", 4],
        ["Conditions", 3],
        ["Outcomes", 4],
        ["Facts", 5],
        ["Records", 3],
        ["Sheet_Characters", 2],
        ["Sheet_Creatures", 1],
        ["Sheet_Creatures_Attacks", 1],
        ["Fields", 12],
      ]);
      expect(Object.keys(archive).sort()).toEqual(
        [
          "manifest.json",
          ...manifest.tables.flatMap(
            (entry: { file: string; schema: string }) => [
              entry.file,
              entry.schema,
            ],
          ),
        ].sort(),
      );
    });

    it("gives every row every column its schema names, and never null", async () => {
      const archive = await files("game-data");
      const manifest = JSON.parse(archive["manifest.json"]!);

      for (const { name, schema } of manifest.tables) {
        const { required } = JSON.parse(archive[schema]!).items;
        for (const tableRow of table(archive, name)) {
          expect(Object.keys(tableRow)).toEqual(required);
          expect(Object.values(tableRow)).not.toContain(null);
        }
      }
    });

    it("writes a quest's steps and paths, naming a conversation's paths by its endings", async () => {
      const archive = await files("game-data");

      expect(table(archive, "Quests")).toEqual([
        {
          Name: ids.quest,
          DisplayName: "The last ferry",
          Summary: "Cross the water.",
          Status: "Planned",
          GiverId: ids.mira,
          LocationId: "",
          Reward: "20 silver",
          RecommendedLevel: "",
          StartStepIds: [clientId("arrive")],
          Notes: "The king is the ferryman.",
        },
      ]);
      expect(row(archive, "QuestSteps", clientId("talk"))).toEqual({
        Name: clientId("talk"),
        QuestId: ids.quest,
        Kind: "Conversation",
        DisplayName: "At the pier",
        Description: "",
        LocationId: "",
        CharacterIds: [],
        ConversationId: ids.conversation,
        OutcomeIds: [],
      });
      expect(
        row(archive, "QuestPaths", `${clientId("talk")}_${clientId("sworn")}`),
      ).toEqual({
        Name: `${clientId("talk")}_${clientId("sworn")}`,
        QuestId: ids.quest,
        FromStepId: clientId("talk"),
        ToStepId: clientId("done"),
        SortOrder: 0,
        Label: "Sworn",
        EndingLineId: clientId("sworn"),
        ConditionIds: [],
        OutcomeIds: [],
      });
    });

    it("writes a conversation's lines with what follows each", async () => {
      const archive = await files("game-data");

      expect(table(archive, "Conversations")).toMatchObject([
        { Name: ids.conversation, StartLineIds: [clientId("open")] },
      ]);
      expect(row(archive, "ConversationLines", clientId("open"))).toEqual({
        Name: clientId("open"),
        ConversationId: ids.conversation,
        ParentId: "",
        SortOrder: 0,
        Kind: "Line",
        Text: "You came.",
        SpeakerId: ids["drowned-king"],
        SpeakerLeftOut: false,
        Direction: "",
        GoesToId: "",
        Difficulty: "",
        Outcome: "None",
        NextLineIds: [clientId("agree"), clientId("refuse")],
        ConditionIds: [],
        OutcomeIds: [],
      });
    });

    it("writes every fact with its type and starting value, under the id of its first name", async () => {
      const archive = await files("game-data");

      expect(
        table(archive, "Facts").map((fact) => [
          fact.Name,
          fact.DisplayName,
          fact.Description,
          fact.Type,
          fact.DefaultValue,
          fact.SetByStory,
          fact.MergedIds,
        ]),
      ).toEqual([
        ["approval", "Approval", "", "Number", "10", true, ["trust"]],
        ["faction", "Faction", "", "Text", "None", false, []],
        [
          "met_mira",
          "Knows Mira",
          "She remembers a face.",
          "Boolean",
          "false",
          true,
          [],
        ],
        [
          "persuasion_14_or_higher",
          "Persuasion 14 or higher",
          "",
          "Boolean",
          "false",
          false,
          [],
        ],
        [
          "swore_to_the_king",
          "Swore to the king",
          "",
          "Boolean",
          "false",
          true,
          [],
        ],
      ]);
    });

    it("leaves a fact's description out when secrets are left out", async () => {
      const archive = await files("game-data?secrets=omit");

      expect(row(archive, "Facts", "met_mira")).toMatchObject({
        DisplayName: "Knows Mira",
        Description: "",
      });
    });

    it("writes conditions and outcomes in order, with a name of its own for a second change to one fact", async () => {
      const archive = await files("game-data");
      const agree = clientId("agree");
      const uses = (name: string) =>
        table(archive, name)
          .filter((use) => use.OwnerId === agree)
          .map((use) => [
            use.Name,
            use.SortOrder,
            use.FactId,
            use.Operator,
            use.Value,
          ]);

      expect(uses("Conditions")).toEqual([
        [`${agree}_if_met_mira`, 0, "met_mira", "Equals", "true"],
        [`${agree}_if_approval`, 1, "approval", "AtLeast", "5"],
      ]);
      expect(uses("Outcomes")).toEqual([
        [
          `${agree}_then_swore_to_the_king`,
          0,
          "swore_to_the_king",
          "Set",
          "true",
        ],
        [`${agree}_then_approval`, 1, "approval", "Add", "2.5"],
        [`${agree}_then_approval__2`, 2, "approval", "Subtract", "1"],
      ]);
      expect(row(archive, "ConversationLines", agree)).toMatchObject({
        ConditionIds: [`${agree}_if_met_mira`, `${agree}_if_approval`],
        OutcomeIds: [
          `${agree}_then_swore_to_the_king`,
          `${agree}_then_approval`,
          `${agree}_then_approval__2`,
        ],
      });
      expect(
        row(archive, "Outcomes", `${clientId("arrive")}_then_met_mira`),
      ).toMatchObject({ OwnerTable: "QuestSteps", Operator: "Set" });
    });

    it("writes sheets with a typed column per field and a table for each table on them", async () => {
      const archive = await files("game-data");

      expect(row(archive, "Sheet_Characters", ids.mira!)).toEqual({
        Name: ids.mira,
        DisplayName: "Mira",
        Kind: "",
        Species: "Human",
        Age: "",
        Role: "",
        Gender: "",
        Pronouns: "",
        Unset: ["Age", "Role", "Gender", "Pronouns"],
        Strength: 7,
        StrengthModifier: -2,
        StrengthModifierText: "\u22122",
        PatronId: ids["drowned-king"],
      });
      expect(table(archive, "Sheet_Creatures")).toEqual([
        {
          Name: ids.eel,
          DisplayName: "Marsh eel",
          Kind: "",
          Unset: ["Speed"],
          HitPointsCurrent: 9,
          HitPointsMax: 12,
          Armored: false,
          Habitats: ["Marsh", "Sea"],
          Speed: 0,
        },
      ]);
      expect(table(archive, "Sheet_Creatures_Attacks")).toEqual([
        {
          Name: `${ids.eel}_rbite`,
          RecordId: ids.eel,
          SortOrder: 0,
          Unset: [],
          Attack: "Bite",
          Damage: "1d6",
          Bonus: 2,
        },
      ]);
      expect(JSON.parse(archive["manifest.json"]!).warnings).toEqual([
        {
          table: "Sheet_Creatures",
          row: ids.eel,
          column: "Speed",
          message: "The stored value isn't a number.",
        },
      ]);
    });

    it("writes what needs what, and what is strong against what, without the secret ones when asked", async () => {
      const links = [
        ["mira", "needs", "eel", false],
        ["eel", "strong_against", "mira", true],
        ["mira", "needs", "drowned-king", false],
        ["eel", null, "mira", false],
      ] as const;
      for (const [source, meaning, target, secret] of links) {
        await prisma.relationship.create({
          data: {
            projectId,
            sourceEntityId: ids[source]!,
            targetEntityId: ids[target]!,
            label: `${source} to ${target}`,
            description: "At dusk.",
            meaning,
            secret,
          },
        });
      }
      const rows = async (path: string) =>
        table(await files(path), "RecordLinks")
          .map(({ Name, ...columns }) => {
            expect(Name).not.toBe("");
            return columns;
          })
          .sort((a, b) => String(a.Label).localeCompare(String(b.Label)));
      const eelNeeded = {
        FromId: ids.mira,
        ToId: ids.eel,
        Kind: "Needs",
        Family: "",
        Label: "mira to eel",
        Note: "At dusk.",
        Secret: false,
      };

      expect(await rows("game-data")).toEqual([
        {
          FromId: ids.eel,
          ToId: ids.mira,
          Kind: "StrongAgainst",
          Family: "",
          Label: "eel to mira",
          Note: "At dusk.",
          Secret: true,
        },
        {
          FromId: ids.mira,
          ToId: ids["drowned-king"],
          Kind: "Needs",
          Family: "",
          Label: "mira to drowned-king",
          Note: "At dusk.",
          Secret: false,
        },
        eelNeeded,
      ]);
      expect(await rows("game-data?secrets=omit")).toEqual([eelNeeded]);
    });

    it("writes who is family, by the author's choice or the labels, without secret relationships and people when asked", async () => {
      for (const name of ["tam", "wren"]) {
        ids[name] = (
          await prisma.entity.create({
            data: { projectId, type: "CHARACTER", name, slug: name },
          })
        ).id;
      }
      const relationship = (
        source: string,
        label: string,
        targetLabel: string,
        target: string,
        rest: Partial<Prisma.RelationshipUncheckedCreateInput> = {},
      ) =>
        prisma.relationship.create({
          data: {
            projectId,
            sourceEntityId: ids[source]!,
            targetEntityId: ids[target]!,
            label,
            targetLabel,
            ...rest,
          },
        });
      await relationship("mira", "Mother of", "Son of", "tam");
      await relationship("tam", "Raised by", "Raised", "wren", {
        family: "foster_child",
        meaning: "needs",
      });
      await relationship("mira", "Wife of", "Wife of", "wren", {
        secret: true,
      });
      await relationship("drowned-king", "Father of", "Daughter of", "mira");
      // Not in the family tree.
      await relationship("wren", "Friend of", "Friend of", "mira");
      await relationship("wren", "Sister of", "Brother of", "tam", {
        family: "none",
      });
      await relationship("eel", "Mother of", "Son of", "tam");
      const rows = async (path: string) =>
        table(await files(path), "RecordLinks")
          .map(({ FromId, ToId, Kind, Family, Label, Secret }) => ({
            FromId,
            ToId,
            Kind,
            Family,
            Label,
            Secret,
          }))
          .sort((a, b) => String(a.Label).localeCompare(String(b.Label)));
      const motherOf = {
        FromId: ids.mira,
        ToId: ids.tam,
        Kind: "Family",
        Family: "Parent",
        Label: "Mother of",
        Secret: false,
      };
      const raisedBy = {
        FromId: ids.tam,
        ToId: ids.wren,
        Kind: "Needs",
        Family: "FosterChild",
        Label: "Raised by",
        Secret: false,
      };

      expect(await rows("game-data")).toEqual([
        {
          FromId: ids["drowned-king"],
          ToId: ids.mira,
          Kind: "Family",
          Family: "Parent",
          Label: "Father of",
          Secret: false,
        },
        motherOf,
        raisedBy,
        {
          FromId: ids.mira,
          ToId: ids.wren,
          Kind: "Family",
          Family: "Partner",
          Label: "Wife of",
          Secret: true,
        },
      ]);
      expect(await rows("game-data?secrets=omit")).toEqual([
        motherOf,
        raisedBy,
      ]);
    });

    it("writes the level or era that each record needs, without naming a secret one it comes from", async () => {
      // The secret king is past level 10, and Mira needs him.
      await prisma.relationship.create({
        data: {
          projectId,
          sourceEntityId: ids.mira!,
          targetEntityId: ids["drowned-king"]!,
          label: "Needs",
          meaning: "needs",
        },
      });
      await prisma.relationship.create({
        data: {
          projectId,
          sourceEntityId: ids.eel!,
          targetEntityId: ids.mira!,
          label: "Beats",
          meaning: "strong_against",
        },
      });
      await prisma.treeLayout.create({
        data: {
          projectId,
          places: {
            create: [
              { entityId: ids.mira!, forward: 0, side: 0 },
              { entityId: ids["drowned-king"]!, forward: 228, side: 0 },
              { entityId: ids.eel!, forward: 684, side: 0 },
            ],
          },
          levels: {
            create: [
              { forward: 186, level: 10 },
              { forward: 414, name: "Stone Age" },
              { forward: 642, name: "Bronze Age" },
            ],
          },
        },
      });
      const requirements = async (path: string) =>
        table(await files(path), "RecordRequirements").sort((a, b) =>
          String(a.LevelName).localeCompare(String(b.LevelName)),
        );
      const needs = (id: string, LevelName = "", LevelNameOrder = 0) => ({
        Name: id,
        RecordId: id,
        Level: 10,
        LevelName,
        LevelNameOrder,
      });

      expect(await requirements("game-data")).toHaveLength(3);
      expect(await requirements("game-data")).toEqual(
        expect.arrayContaining([
          needs(ids.mira!),
          needs(ids["drowned-king"]!),
          needs(ids.eel!, "Bronze Age", 2),
        ]),
      );
      expect(await requirements("game-data?secrets=omit")).toEqual([
        needs(ids.mira!),
        needs(ids.eel!, "Bronze Age", 2),
      ]);
    });

    it("keeps every id when records are renamed", async () => {
      const before = await files("game-data");
      await prisma.entity.update({
        where: { id: ids.mira },
        data: { name: "Mirabel", slug: "mirabel" },
      });
      await prisma.quest.update({
        where: { id: ids.quest },
        data: { name: "The first ferry", slug: "the-first-ferry" },
      });

      const after = await files("game-data");

      const rowIds = (archive: Record<string, string>) =>
        Object.keys(archive)
          .filter((name) => name.startsWith("tables/"))
          .map((name) => [
            name,
            (JSON.parse(archive[name]!) as Row[]).map((r) => r.Name),
          ]);
      expect(rowIds(after)).toEqual(rowIds(before));
      expect(row(after, "Records", ids.mira!)!.DisplayName).toBe("Mirabel");
    });

    it("leaves out secret records, secret text, and notes when asked, and names none of them", async () => {
      const archive = await files("game-data?secrets=omit");

      expect(JSON.parse(archive["manifest.json"]!).containsSecrets).toBe(false);
      expect(row(archive, "Records", ids.mira!)).toMatchObject({
        Summary: "Runs the ferry.",
        Description: "Tall.",
        Secrets: "",
        Notes: "",
      });
      expect(row(archive, "ConversationLines", clientId("open"))).toMatchObject(
        {
          Text: "You came.",
          SpeakerId: "",
          SpeakerLeftOut: true,
        },
      );
      expect(row(archive, "Sheet_Characters", ids.mira!)).toMatchObject({
        PatronId: "",
      });
      const everything = Object.values(archive).join("\n");
      for (const secret of [
        ids["drowned-king"]!,
        "The Drowned King",
        "gills",
        "Serves the king",
        "Hoarse",
        "The king is the ferryman",
      ]) {
        expect(everything).not.toContain(secret);
      }
    });

    it("writes a backstory as it writes a description, with its secret sections only when secrets are included", async () => {
      await prisma.entity.update({
        where: { id: ids.mira },
        data: {
          backstory:
            "Born on [[Location:Ferry House|the ferry]].\n\n<!-- loreum:section sectionpast000000000 -->",
        },
      });
      await prisma.textSection.create({
        data: {
          id: "sectionpast000000000",
          projectId,
          entityId: ids.mira,
          field: "backstory",
          body: "She drowned once.",
        },
      });

      const all = await files("game-data");
      const open = await files("game-data?secrets=omit");

      expect(row(all, "Records", ids.mira!)!.Backstory).toBe(
        "Born on the ferry.\n\nShe drowned once.",
      );
      expect(row(open, "Records", ids.mira!)!.Backstory).toBe(
        "Born on the ferry.",
      );
    });

    it("keeps a type's table when a type with the same table name is added later, and warns about the new one", async () => {
      const add = async (name: string, slug: string, createdAt: string) => {
        const type = await prisma.itemType.create({
          data: { projectId, name, slug, createdAt: new Date(createdAt) },
        });
        await entity("ITEM", `one-of-${slug}`, {
          item: { create: { itemTypeId: type.id } },
        });
        return type.id;
      };
      const tables = async () => {
        const manifest = JSON.parse(
          (await files("game-data"))["manifest.json"]!,
        );
        return {
          names: new Map<string, string>(
            manifest.tables.map((entry: { typeId?: string; name: string }) => [
              entry.typeId,
              entry.name,
            ]),
          ),
          warnings: manifest.warnings as { table: string }[],
        };
      };
      const older = await add("Sea things", "sea-things", "2026-01-01");
      expect((await tables()).names.get(older)).toBe("Sheet_SeaThings");

      const newer = await add("Seathings", "seathings", "2026-01-02");
      const { names, warnings } = await tables();

      expect(names.get(older)).toBe("Sheet_SeaThings");
      expect(names.get(newer)).toMatch(/^Sheet_Seathings_[0-9a-f]{8}$/);
      expect(
        warnings.filter(({ table }) => table === names.get(newer)),
      ).toEqual([
        {
          table: names.get(newer),
          row: "",
          column: "",
          message:
            "An older type would have the same table name as Seathings, so this one has a code.",
        },
      ]);
    });

    async function setCreature(
      fieldSchema: object[],
      fields: Record<string, unknown>,
    ) {
      await prisma.itemType.updateMany({
        where: { projectId, slug: "creatures" },
        data: { fieldSchema },
      });
      await prisma.item.update({
        where: { entityId: ids.eel },
        data: { fields: fields as object },
      });
    }

    it("warns about a field whose column has a code because another's would be the same", async () => {
      await setCreature(
        [
          { key: "hp", label: "Health", type: "pool" },
          { key: "hp_max", label: "Most health", type: "number" },
          { key: "speed", label: "Speed", type: "number" },
        ],
        { hp: { current: 3, max: 4 }, hp_max: 5, speed: 6 },
      );

      const archive = await files("game-data");

      const [eel] = table(archive, "Sheet_Creatures");
      expect(eel).toMatchObject({
        HpCurrent: 3,
        HpMax: 4,
        HpMax_e007393d: 5,
        Speed: 6,
      });
      expect(JSON.parse(archive["manifest.json"]!).warnings).toEqual([
        {
          table: "Sheet_Creatures",
          row: "",
          column: "HpMax_e007393d",
          message:
            "The plain column name of the field hp_max was already in use, so its name has a code. The name won't change.",
        },
      ]);
    });

    it("lists a pool's maximum as unset, with a warning, when its formula fails", async () => {
      await setCreature(
        [
          { key: "level", label: "Level", type: "number" },
          {
            key: "hp",
            label: "Health",
            type: "pool",
            maxFormula: "10 / level",
          },
        ],
        { level: 0, hp: { current: 3 } },
      );

      const archive = await files("game-data");

      expect(table(archive, "Sheet_Creatures")).toMatchObject([
        { Unset: ["HpMax"], HpCurrent: 3, HpMax: 0 },
      ]);
      expect(JSON.parse(archive["manifest.json"]!).warnings).toEqual([
        {
          table: "Sheet_Creatures",
          row: ids.eel,
          column: "HpMax",
          message: expect.stringMatching(/\w/),
        },
      ]);
    });

    it("writes a pool's calculated maximum when it has no current value", async () => {
      await setCreature(
        [{ key: "hp", label: "Health", type: "pool", maxFormula: "10 + 2" }],
        {},
      );

      const archive = await files("game-data");

      expect(table(archive, "Sheet_Creatures")).toMatchObject([
        { Unset: ["HpCurrent"], HpCurrent: 0, HpMax: 12 },
      ]);
    });

    const withoutTime = (archive: Record<string, string>) => ({
      ...archive,
      "manifest.json": archive["manifest.json"]!.replace(
        /"exportedAt": "[^"]*"/,
        "",
      ),
    });

    it("shows a type whose records are all secret as it shows one with none", async () => {
      const type = await prisma.itemType.create({
        data: {
          projectId,
          name: "Phantoms",
          slug: "phantoms",
          fieldSchema: [{ key: "chill", label: "Chill", type: "number" }],
        },
      });
      const none = await files("game-data?secrets=omit");
      await entity("ITEM", "wraith", {
        secret: true,
        item: { create: { itemTypeId: type.id, fields: { chill: 3 } } },
      });

      const allSecret = await files("game-data?secrets=omit");

      expect(withoutTime(allSecret)).toEqual(withoutTime(none));
      const tables = JSON.parse(allSecret["manifest.json"]!).tables.map(
        ({ name }: { name: string }) => name,
      );
      expect(
        table(allSecret, "Fields").filter(
          (field) => !tables.includes(field.Table),
        ),
      ).toEqual([]);
    });

    describe("with a kind that only a secret record has", () => {
      const BOND = { key: "bond", label: "Bond", type: "text" };
      /** Mira's fields: her own, and those of the kinds given. */
      const setCharacterFields = (fieldSchema: object[]) =>
        prisma.entityFieldSchema.updateMany({
          where: { projectId, entityType: "CHARACTER" },
          data: { fieldSchema },
        });
      const TRAITOR_FIELDS = [
        { key: "bon_d", label: "True bond", type: "text", kind: "Traitor" },
        { key: "paymaster", label: "Paymaster", type: "text", kind: "Traitor" },
        {
          key: "betrayals",
          label: "Betrayals",
          type: "table",
          kind: "Traitor",
          columns: [{ key: "victim", label: "Victim", type: "text" }],
        },
      ];
      const addTraitor = () =>
        entity("CHARACTER", "olen", {
          name: "Olen",
          kind: "Traitor",
          secret: true,
          character: {
            create: {
              customFields: {
                bond: "None",
                bon_d: "The crown",
                paymaster: "The abbot",
                betrayals: [{ id: "rone", cells: { victim: "Mira" } }],
              },
            },
          },
        });

      it("leaves the kind, its fields, and their tables out without secrets, and keeps them with secrets", async () => {
        await setCharacterFields([BOND]);
        const without = await files("game-data?secrets=omit");
        await setCharacterFields([BOND, ...TRAITOR_FIELDS]);
        const olen = await addTraitor();

        const open = await files("game-data?secrets=omit");
        const all = await files("game-data");

        expect(withoutTime(open)).toEqual(withoutTime(without));
        expect(row(all, "Sheet_Characters", olen)).toEqual({
          Name: olen,
          DisplayName: "Olen",
          Kind: "Traitor",
          Species: "",
          Age: "",
          Role: "",
          Gender: "",
          Pronouns: "",
          Unset: ["Species", "Age", "Role", "Gender", "Pronouns"],
          Bond: "None",
          BonD_3d1106e5: "The crown",
          Paymaster: "The abbot",
        });
        expect(table(all, "Sheet_Characters_Betrayals")).toEqual([
          {
            Name: `${olen}_rone`,
            RecordId: olen,
            SortOrder: 0,
            Unset: [],
            Victim: "Mira",
          },
        ]);
        expect(
          table(all, "Fields")
            .filter((field) => field.Kind === "Traitor")
            .map((field) => field.Name),
        ).toEqual([
          "Sheet_Characters_BonD_3d1106e5",
          "Sheet_Characters_Paymaster",
          "Sheet_Characters_Betrayals_Victim",
        ]);
      });

      it("gives a field that stays the same column with and without secrets, though a field left out has the plain name", async () => {
        await setCharacterFields([...TRAITOR_FIELDS, BOND]);
        await addTraitor();

        const open = await files("game-data?secrets=omit");
        const all = await files("game-data");

        const columns = (archive: Record<string, string>) =>
          Object.keys(row(archive, "Sheet_Characters", ids.mira!)!);
        const own = [
          "Name",
          "DisplayName",
          "Kind",
          "Species",
          "Age",
          "Role",
          "Gender",
          "Pronouns",
          "Unset",
        ];
        expect(columns(all)).toEqual([
          ...own,
          "BonD",
          "Paymaster",
          "Bond_f21dea74",
        ]);
        expect(columns(open)).toEqual([...own, "Bond_f21dea74"]);
      });

      it("keeps the kind's fields without secrets once an open record has the kind", async () => {
        await setCharacterFields([BOND, ...TRAITOR_FIELDS]);
        await addTraitor();
        await prisma.entity.update({
          where: { id: ids.mira },
          data: { kind: "Traitor" },
        });

        const open = await files("game-data?secrets=omit");

        expect(
          table(open, "Fields")
            .filter((field) => field.Table === "Sheet_Characters")
            .map((field) => field.FieldKey),
        ).toEqual(["bond", "bon_d", "paymaster"]);
      });

      it("doesn't name the kind's field in the error of a formula that looks for it in a linked record", async () => {
        await setCharacterFields([
          {
            key: "rival",
            label: "Rival",
            type: "entity_ref",
            entityTypeId: "CHARACTER",
          },
          {
            key: "price",
            label: "Price",
            type: "calculated",
            formula: "rival.bounty",
          },
          { key: "bounty", label: "Bounty", type: "number", kind: "Traitor" },
        ]);
        const tam = await entity("CHARACTER", "tam", {
          character: { create: {} },
        });
        await prisma.character.update({
          where: { entityId: ids.mira },
          data: { customFields: { rival: tam } },
        });

        const warningsOf = async (path: string) =>
          JSON.parse((await files(path))["manifest.json"]!).warnings;
        const warning = {
          table: "Sheet_Characters",
          row: ids.mira,
          column: "Price",
        };

        expect(await warningsOf("game-data")).toContainEqual({
          ...warning,
          message: "Rival links to a record without a field bounty.",
        });
        const open = await warningsOf("game-data?secrets=omit");
        expect(open).toContainEqual({
          ...warning,
          message: "The formula has no result for this record.",
        });
        expect(JSON.stringify(open)).not.toContain("bounty");
      });
    });

    it("doesn't say without secrets that a type's name has a code because of a type left out", async () => {
      const add = async (name: string, slug: string, secret: boolean) => {
        const { id } = await prisma.itemType.create({
          data: {
            projectId,
            name,
            slug,
            createdAt: new Date(secret ? "2026-01-01" : "2026-01-02"),
          },
        });
        await entity("ITEM", `one-of-${slug}`, {
          secret,
          item: { create: { itemTypeId: id } },
        });
      };
      await add("Sea things", "sea-things", true);
      await add("Seathings", "seathings", false);
      const typeTables = async (path: string) => {
        const manifest = JSON.parse((await files(path))["manifest.json"]!);
        return {
          names: (manifest.tables as { name: string }[])
            .map(({ name }) => name)
            .filter((name) => /^Sheet_Sea/.test(name)),
          warned: (manifest.warnings as { table: string }[])
            .map((warning) => warning.table)
            .filter((name) => /^Sheet_Sea/.test(name)),
        };
      };

      const all = await typeTables("game-data");
      const open = await typeTables("game-data?secrets=omit");

      const [older, newer] = all.names;
      expect(older).toBe("Sheet_SeaThings");
      expect(newer).toMatch(/^Sheet_Seathings_[0-9a-f]{8}$/);
      expect(all.warned).toEqual([newer]);
      expect(open).toEqual({ names: [newer], warned: [] });
    });

    it("refuses a secrets value it doesn't know", async () => {
      await get("game-data?secrets=none").expect(400);
    });

    it("exports an empty world as a manifest alone", async () => {
      await prisma.project.update({
        where: { id: projectId },
        data: { slug: "old" },
      });
      await prisma.project.create({
        data: { name: "Saltmere", slug: "saltmere", ownerId: owner.id },
      });

      const archive = await files("game-data");

      expect(Object.keys(archive)).toEqual(["manifest.json"]);
    });

    it("exports more records than one page of rows", async () => {
      await prisma.entity.createMany({
        data: Array.from({ length: 450 }, (_, i) => ({
          projectId,
          type: "LOCATION" as const,
          name: `Isle ${i}`,
          slug: `isle-${i}`,
        })),
      });

      const archive = await files("game-data");

      const records = table(archive, "Records");
      expect(records).toHaveLength(453);
      expect(new Set(records.map((record) => record.Name)).size).toBe(453);
      expect(table(archive, "Sheet_Locations")).toHaveLength(450);
    });
  });

  describe("Markdown", () => {
    it("writes a file for each record, with its secrets marked", async () => {
      const archive = await files("markdown");

      expect(Object.keys(archive).sort()).toEqual([
        "README.md",
        "characters/drowned-king.md",
        "characters/mira.md",
        "conversations/at-the-pier.md",
        "quests/the-last-ferry.md",
        "story-facts.md",
        "types/creatures/eel.md",
      ]);
      expect(archive["README.md"]).toContain("This export contains secrets.");
      expect(archive["characters/mira.md"]).toBe(`# Mira

- **Type:** Character
- **Species:** Human

Runs the ferry.

## Sheet

- **Strength:** 7
- **Strength modifier:** \u22122
- **Patron:** The Drowned King

## Description

Tall.

She has gills.

## Secrets

Serves the king.

## Notes

Hoarse voice.
`);
      expect(archive["characters/drowned-king.md"]).toContain("**Secret**");
      expect(archive["types/creatures/eel.md"]).toContain(
        "| Attack | Damage | Bonus |\n| --- | --- | --- |\n| Bite | 1d6 | 2 |",
      );
    });

    it("writes a quest's branches and a conversation's replies under the lines they follow", async () => {
      const archive = await files("markdown");

      expect(archive["quests/the-last-ferry.md"]).toContain(
        "## At the pier\n\n- **Kind:** conversation\n\n- Sworn: leads to Across",
      );
      expect(archive["conversations/at-the-pier.md"]).toBe(`# At the pier

## Lines

- **The Drowned King:** You came.
  - **Reply:** I'll help. (only if: Knows Mira; Approval is at least 5; then: Swore to the king; Approval goes up by 2.5; Approval goes down by 1)
    - **Ending:** Sworn
  - **Reply:** Never. (only if: Persuasion 14 or higher)
`);
    });

    it("holds the exporter's own private notes and no one else's", async () => {
      const other = await signIn("other@example.com");
      await prisma.memberNote.createMany({
        data: [
          { projectId, authorUserId: owner.id, title: "Mine", body: "Mine." },
          { projectId, authorUserId: other.id, title: "Theirs", body: "No." },
          {
            projectId,
            authorUserId: other.id,
            title: "Shared",
            body: "All.",
            audience: "PARTY",
          },
        ],
      });

      const archive = await files("markdown");

      expect(
        Object.keys(archive)
          .filter((name) => name.startsWith("notes/"))
          .sort(),
      ).toEqual(["notes/mine.md", "notes/shared.md"]);
    });

    it("writes lore, the timeline, relationships, and chapters", async () => {
      await prisma.loreArticle.create({
        data: {
          projectId,
          title: "../Tides",
          slug: "tides",
          content: "High twice a day. [[Mira]] knows.",
        },
      });
      await prisma.timelineEvent.create({
        data: { projectId, name: "The flood", date: "1204", sortOrder: 0 },
      });
      await prisma.relationship.create({
        data: {
          projectId,
          sourceEntityId: ids.mira!,
          targetEntityId: ids["drowned-king"]!,
          label: "serves",
          secret: true,
        },
      });
      await prisma.relationship.create({
        data: {
          projectId,
          sourceEntityId: ids.mira!,
          targetEntityId: ids["drowned-king"]!,
          label: "Learns from",
          targetLabel: "Teaches",
          meaning: "needs",
          family: "foster_child",
        },
      });
      const work = await prisma.work.create({
        data: {
          projectId,
          title: "Low water",
          slug: "low-water",
          chronologicalOrder: 1,
          releaseOrder: 1,
        },
      });
      await prisma.chapter.create({
        data: {
          projectId,
          workId: work.id,
          title: "The pier",
          sequenceNumber: 1,
          scenes: {
            create: { sequenceNumber: 1, title: "Dawn", content: "Fog." },
          },
        },
      });

      const archive = await files("markdown");

      expect(archive["lore/tides.md"]).toBe(
        "# ../Tides\n\nHigh twice a day. Mira knows.\n",
      );
      expect(archive["timeline.md"]).toContain(
        "## The flood\n\n- **Date:** 1204",
      );
      expect(archive["relationships.md"]).toContain(
        "- **Mira** to **The Drowned King**: serves (secret)",
      );
      expect(archive["relationships.md"]).toContain(
        "- **Mira** to **The Drowned King**: Learns from (the other way: Teaches, in a skill or tech tree: Mira needs The Drowned King, in the family tree: foster child)",
      );
      expect(archive["works/low-water/01-the-pier.md"]).toBe(
        "# Chapter 1: The pier\n\n## Dawn\n\n### Text\n\nFog.\n",
      );
    });
  });

  describe("running archives", () => {
    /** A client that takes the headers and then reads nothing. */
    function stalledResponse() {
      const res = Object.assign(new EventEmitter(), {
        destroyed: false,
        headersSent: false,
        setHeader: () => res,
        setTimeout: () => res,
        status: () => res,
        write: () => {
          res.headersSent = true;
          return false;
        },
        end: () => res,
        destroy: () => {
          if (res.destroyed) return;
          res.destroyed = true;
          res.emit("close");
        },
      });
      return res;
    }

    it("leave a backup of the same world by the same person free to run, up to their own limit", async () => {
      const service = app.get(ProjectExportService);
      const worlds = [{ id: projectId, caller: owner.id }];
      for (let i = 1; i < MAX_CONCURRENT_ARCHIVES; i += 1) {
        const other = await prisma.project.create({
          data: { name: `W${i}`, slug: `w-${i}`, ownerId: owner.id },
        });
        worlds.push({ id: other.id, caller: `caller-${i}` });
      }
      const stalled = worlds.map(({ id, caller }) => {
        const res = stalledResponse();
        const done = service.writeArchive(
          id,
          { format: "game-data", caller, secrets: true },
          res as unknown as ExpressResponse,
        );
        return { res, done };
      });
      try {
        await vi.waitFor(() =>
          expect(stalled.every(({ res }) => res.headersSent)).toBe(true),
        );

        await get("").expect(200);
        const sameWorld = await get("markdown").expect(429);
        expect(JSON.parse(String(sameWorld.body)).error).toBe("export_running");
        const another = await prisma.project.create({
          data: { name: "Third", slug: "third", ownerId: owner.id },
        });
        await expect(
          service.writeArchive(
            another.id,
            { format: "markdown", caller: "someone", secrets: true },
            stalledResponse() as unknown as ExpressResponse,
          ),
        ).rejects.toMatchObject({ response: { error: "server_busy" } });
      } finally {
        stalled.forEach(({ res }) => res.destroy());
        await Promise.all(stalled.map(({ done }) => done));
      }
      await get("markdown").expect(200);
    });
  });

  describe("abuse alerts", () => {
    afterEach(() => {
      vi.restoreAllMocks();
      vi.unstubAllEnvs();
    });

    it("stay quiet while archives are within the daily limit, and are raised by requests past it", async () => {
      vi.stubEnv("ABUSE_EXPORTS_PER_DAY", "2");
      vi.stubEnv("ALERT_WEBHOOK_URL", "https://alerts.example.test/hook");
      const webhook = vi
        .spyOn(globalThis, "fetch")
        .mockImplementation(() => Promise.resolve(new Response("ok")));
      const redis = app.get(SharedRedis);
      // Every test here is one client to the monitor, so start its day again.
      const counted = await redis.keys("abuse:export:*");
      if (counted.length) await redis.del(...counted);
      const key = `export:archive-starts:markdown:${projectId}`;
      await redis.zadd(
        key,
        ...Array.from({ length: MAX_ARCHIVE_STARTS.markdown - 3 }, () => [
          Date.now() - 1000,
          randomUUID(),
        ]).flat(),
      );

      for (let i = 0; i < 3; i += 1) await get("markdown").expect(200);
      expect(webhook).not.toHaveBeenCalled();

      await get("markdown").expect(429);
      await get("markdown").expect(429);
      await vi.waitFor(() => expect(webhook).toHaveBeenCalledTimes(1));
    });
  });

  describe.each(["markdown", "game-data"] as const)("%s access", (format) => {
    it("downloads under a name made from the world's address", async () => {
      const res = await get(format).expect(200);

      expect(res.headers["content-type"]).toBe("application/zip");
      expect(res.headers["cache-control"]).toBe("private, no-store");
      expect(res.headers["content-disposition"]).toBe(
        `attachment; filename="saltmere-${format}.zip"; filename*=UTF-8''saltmere-${format}.zip`,
      );
    });

    it("refuses everyone the JSON export refuses", async () => {
      await request(app.getHttpServer())
        .get(`/v1/projects/saltmere/export/${format}`)
        .expect(401);
      const stranger = await signIn("stranger@example.com");
      const asStranger = await get(format, stranger.cookie);
      const jsonAsStranger = await get("", stranger.cookie);
      expect(asStranger.status).toBe(jsonAsStranger.status);
      expect(asStranger.status).toBeGreaterThanOrEqual(403);

      const statuses: Record<string, number> = {};
      for (const [who, member] of Object.entries({
        player: { role: "PLAYER", isAdmin: false },
        author: { role: "AUTHOR", isAdmin: false },
        admin: { role: "AUTHOR", isAdmin: true },
      } as const)) {
        const { id, cookie } = await signIn(`${who}@example.com`);
        await prisma.worldMember.create({
          data: { projectId, userId: id, ...member },
        });
        statuses[who] = (await get(format, cookie)).status;
      }
      expect(statuses).toEqual({ player: 403, author: 403, admin: 200 });
    });

    it("has its own daily limit and leaves the full export's alone", async () => {
      const now = Date.now();
      await app
        .get(SharedRedis)
        .zadd(
          `export:archive-starts:${format}:${projectId}`,
          ...Array.from({ length: MAX_ARCHIVE_STARTS[format] }, (_, i) => [
            now - 1000,
            `start-${i}`,
          ]).flat(),
        );

      const refused = await request(app.getHttpServer())
        .get(`/v1/projects/saltmere/export/${format}`)
        .set("Cookie", owner.cookie)
        .expect(429);

      expect(refused.body.error).toBe("download_limit_used");
      expect(Number(refused.headers["retry-after"])).toBeGreaterThan(86_000);
      const allowance = await request(app.getHttpServer())
        .get("/v1/projects/saltmere/export/allowance")
        .set("Cookie", owner.cookie)
        .expect(200);
      expect(allowance.body).toMatchObject({ state: "allowed", startsUsed: 0 });
    });
  });
});
