import {
  afterAll,
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
} from "vitest";
import request from "supertest";
import { INestApplication } from "@nestjs/common";
import { TestingModule } from "@nestjs/testing";
import { PrismaService } from "../prisma/prisma.service";
import { ApiKeysService } from "../api-keys/api-keys.service";
import {
  createTestApp,
  createAuthenticatedUser,
  cleanDatabase,
} from "../test/helpers";
import { TestMcpClient } from "../test/mcp-client";
import type { WorldKind } from "@loreum/types";
import type { FieldDefinition } from "./field-schema";

/**
 * How much of a sheet players read. In a tabletop game, two world settings decide for
 * characters: one for the party's, one for NPCs. For every other type, and in
 * a story, the type's "Show the sheet on the public wiki" switch decides.
 * With a sheet hidden, players get the summary fields and nothing else.
 * Players always read their own characters' sheets whole, and authors every
 * sheet.
 */

const creatureFields: FieldDefinition[] = [
  { key: "habitat", label: "Habitat", type: "text" },
  {
    key: "challenge",
    label: "Challenge",
    type: "number",
    placement: "summary",
  },
  {
    key: "strength",
    label: "Strength",
    type: "number",
    placement: "sheet",
  },
  {
    key: "strength_modifier",
    label: "Strength modifier",
    type: "calculated",
    formula: "floor((strength - 10) / 2)",
    format: "signed",
    placement: "sheet",
  },
  {
    key: "hit_points",
    label: "Hit points",
    type: "pool",
    placement: "sheet",
  },
];

const creatureValues = {
  habitat: "Mountain caves",
  challenge: 17,
  strength: 27,
  hit_points: { current: 256, max: 256 },
};

const summaryFields = [
  { key: "habitat", label: "Habitat", type: "text" },
  {
    key: "challenge",
    label: "Challenge",
    type: "number",
    placement: "summary",
  },
];

const summaryValues = { habitat: "Mountain caves", challenge: 17 };

type Session = { cookie: string; csrfToken: string; userId: string };

describe("Sheets a player reads (integration)", () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let module: TestingModule;
  let owner: Session;
  let player: Session;
  let slug: string;
  let projectId: string;
  let memberId: string;

  beforeAll(async () => {
    ({ app, prisma, module } = await createTestApp());
  });

  afterAll(async () => {
    await cleanDatabase(prisma);
    await app.close();
  });

  function as(
    session: Session,
    method: "get" | "post" | "patch" | "put",
    path: string,
  ) {
    return request(app.getHttpServer())
      [method](`/v1/projects/${slug}${path}`)
      .set("Cookie", session.cookie)
      .set("x-csrf-token", session.csrfToken);
  }

  beforeEach(async () => {
    process.env.COLLABORATION_ENABLED = "true";
    await cleanDatabase(prisma);
    const signIn = async (email: string): Promise<Session> => {
      const auth = await createAuthenticatedUser(prisma, module, { email });
      return {
        cookie: auth.cookie,
        csrfToken: auth.csrfToken,
        userId: auth.user.id,
      };
    };
    owner = await signIn("gm@example.com");
    player = await signIn("mira@example.com");
    const created = await request(app.getHttpServer())
      .post("/v1/projects")
      .set("Cookie", owner.cookie)
      .set("x-csrf-token", owner.csrfToken)
      .send({ name: "Dragon Coast" })
      .expect(201);
    slug = created.body.slug;
    projectId = created.body.id;

    const creatures = await as(owner, "post", "/entity-types")
      .send({
        name: "Creatures",
        fieldSchema: creatureFields,
        showSheetOnWiki: false,
      })
      .expect(201);
    await as(owner, "post", "/entities")
      .send({
        type: "ITEM",
        name: "Ancient Red Dragon",
        item: { itemTypeId: creatures.body.id, fields: creatureValues },
      })
      .expect(201);

    const member = await prisma.worldMember.create({
      data: {
        projectId,
        userId: player.userId,
        role: "PLAYER",
        canConnectAi: true,
      },
    });
    memberId = member.id;
  });

  afterEach(() => {
    delete process.env.COLLABORATION_ENABLED;
  });

  it("gives a player only the summary of a record whose type hides its sheet", async () => {
    const res = await as(player, "get", "/entities/ancient-red-dragon").expect(
      200,
    );

    expect(res.body.item.fields).toEqual(summaryValues);
    expect(res.body.item.itemType.fieldSchema).toEqual(summaryFields);
    expect(res.body.calculated).toEqual({});
  });

  it("gives an author viewing the world as a player only the summary", async () => {
    const res = await as(owner, "get", "/entities/ancient-red-dragon")
      .set("Loreum-View-As", memberId)
      .expect(200);

    expect(res.body.item.fields).toEqual(summaryValues);
    expect(res.body.calculated).toEqual({});
  });

  it("lists the record for a player with only its summary values", async () => {
    const res = await as(player, "get", "/entities?type=ITEM").expect(200);

    expect(res.body).toHaveLength(1);
    expect(res.body[0].item.fields).toEqual(summaryValues);
    expect(res.body[0].item.itemType.fieldSchema).toEqual(summaryFields);
  });

  it("gives a player's AI connection only the summary field values", async () => {
    const { key } = await module
      .get(ApiKeysService)
      .create(projectId, player.userId, {
        name: "mira",
        permissions: "READ_ONLY",
      });
    const mcp = new TestMcpClient(app, `/v1/mcp/${slug}`, key);

    const read = await mcp.run<{
      fieldValues: { key: string }[];
      item: { fields: unknown };
      calculated?: unknown;
    }>("get_entity", { entitySlug: "ancient-red-dragon" });
    const listed = await mcp.run<{ item: { fields: unknown } }[]>(
      "list_entities",
      { type: "ITEM" },
    );

    expect(read.data.fieldValues.map((field) => field.key)).toEqual([
      "habitat",
      "challenge",
    ]);
    expect(read.data.item.fields).toEqual(summaryValues);
    expect(read.data.calculated).toBeUndefined();
    expect(listed.data.map((row) => row.item.fields)).toEqual([summaryValues]);
  });

  it("gives an author the whole sheet with its calculated values", async () => {
    const res = await as(owner, "get", "/entities/ancient-red-dragon").expect(
      200,
    );

    expect(res.body.item.fields).toEqual(creatureValues);
    expect(res.body.calculated).toEqual({
      strength_modifier: { value: 8, display: "+8" },
    });
  });

  it("gives a player the whole sheet of their own character while the type hides its sheet", async () => {
    await as(owner, "put", "/entity-schemas/CHARACTER")
      .send({ fieldSchema: creatureFields, showSheetOnWiki: false })
      .expect(200);
    const kael = await as(owner, "post", "/entities")
      .send({
        type: "CHARACTER",
        name: "Kael",
        character: { customFields: creatureValues },
      })
      .expect(201);
    await as(owner, "post", "/entities")
      .send({
        type: "CHARACTER",
        name: "Vela",
        character: { customFields: creatureValues },
      })
      .expect(201);
    await prisma.characterAssignment.create({
      data: { projectId, entityId: kael.body.id, memberId },
    });

    const own = await as(player, "get", "/entities/kael").expect(200);
    const other = await as(player, "get", "/entities/vela").expect(200);

    expect(own.body.character.customFields).toEqual(creatureValues);
    expect(own.body.calculated).toEqual({
      strength_modifier: { value: 8, display: "+8" },
    });
    expect(other.body.character.customFields).toEqual(summaryValues);
    expect(other.body.calculated).toEqual({});
  });

  describe("the sheets of characters", () => {
    /**
     * Kael is the reading player's, Vela is another player's, and Orsk is an
     * NPC. All three have the same stored values.
     */
    async function party({
      kind,
      showSheetOnWiki = true,
    }: {
      kind: WorldKind;
      showSheetOnWiki?: boolean;
    }) {
      await as(owner, "patch", "").send({ kind }).expect(200);
      await as(owner, "put", "/entity-schemas/CHARACTER")
        .send({ fieldSchema: creatureFields, showSheetOnWiki })
        .expect(200);
      const create = async (name: string) =>
        (
          await as(owner, "post", "/entities")
            .send({
              type: "CHARACTER",
              name,
              character: { customFields: creatureValues },
            })
            .expect(201)
        ).body.id as string;
      const kael = await create("Kael");
      const vela = await create("Vela");
      await create("Orsk");
      const { user } = await createAuthenticatedUser(prisma, module, {
        email: "teagan@example.com",
      });
      const teagan = await prisma.worldMember.create({
        data: { projectId, userId: user.id, role: "PLAYER" },
      });
      await prisma.characterAssignment.createMany({
        data: [
          { projectId, entityId: kael, memberId },
          { projectId, entityId: vela, memberId: teagan.id },
        ],
      });
      return { teaganMemberId: teagan.id };
    }

    /** What the player reads of each character's stored values. */
    async function valuesRead() {
      const read = async (slug: string) =>
        (await as(player, "get", `/entities/${slug}`).expect(200)).body
          .character.customFields as unknown;
      return {
        kael: await read("kael"),
        vela: await read("vela"),
        orsk: await read("orsk"),
      };
    }

    it("shows a game's players the party's sheets and not NPCs' until the GM changes it", async () => {
      await party({ kind: "TABLETOP" });

      expect(await valuesRead()).toEqual({
        kael: creatureValues,
        vela: creatureValues,
        orsk: summaryValues,
      });
    });

    it("shows NPCs' sheets when the GM turns them on", async () => {
      await party({ kind: "TABLETOP" });

      await as(owner, "patch", "")
        .send({ playersSeeNpcSheets: true })
        .expect(200);

      expect(await valuesRead()).toEqual({
        kael: creatureValues,
        vela: creatureValues,
        orsk: creatureValues,
      });
    });

    it("hides the party's sheets from each other when the GM turns them off, and keeps a player's own", async () => {
      await party({ kind: "TABLETOP" });

      await as(owner, "patch", "")
        .send({ playersSeePartySheets: false, playersSeeNpcSheets: true })
        .expect(200);

      expect(await valuesRead()).toEqual({
        kael: creatureValues,
        vela: summaryValues,
        orsk: creatureValues,
      });
    });

    it("follows the GM's settings and not the wiki switch in a game", async () => {
      await party({ kind: "TABLETOP", showSheetOnWiki: false });

      expect(await valuesRead()).toEqual({
        kael: creatureValues,
        vela: creatureValues,
        orsk: summaryValues,
      });
    });

    it("counts a character as an NPC once its player leaves the world", async () => {
      const { teaganMemberId } = await party({ kind: "TABLETOP" });

      await prisma.worldMember.update({
        where: { id: teaganMemberId },
        data: { status: "REMOVED", removedAt: new Date() },
      });

      expect((await valuesRead()).vela).toEqual(summaryValues);
    });

    it.each(["STORY", "VIDEO_GAME"] as const)(
      "follows the type's wiki switch for readers of a %s world",
      async (kind) => {
        await party({ kind });

        expect(await valuesRead()).toEqual({
          kael: creatureValues,
          vela: creatureValues,
          orsk: creatureValues,
        });
      },
    );

    it("lists characters for a player with only the values they may read", async () => {
      await party({ kind: "TABLETOP" });

      const res = await as(player, "get", "/entities?type=CHARACTER").expect(
        200,
      );

      expect(
        Object.fromEntries(
          res.body.map(
            (row: { slug: string; character: { customFields: unknown } }) => [
              row.slug,
              row.character.customFields,
            ],
          ),
        ),
      ).toEqual({
        kael: creatureValues,
        vela: creatureValues,
        orsk: summaryValues,
      });
    });

    it("lists on a species' page the characters whose sheets show the player their species", async () => {
      await party({ kind: "TABLETOP" });
      await as(owner, "put", "/entity-schemas/CHARACTER")
        .send({
          fieldSchema: [
            {
              key: "species",
              label: "Species",
              type: "entity_ref",
              placement: "sheet",
            },
          ],
          showSheetOnWiki: true,
        })
        .expect(200);
      const { body: tidefolk } = await as(owner, "post", "/entities")
        .send({ type: "ORGANIZATION", name: "Tidefolk" })
        .expect(201);
      await prisma.character.updateMany({
        where: { entity: { projectId } },
        data: { customFields: { species: tidefolk.id } },
      });
      const listed = async (settings: Record<string, boolean>) => {
        await as(owner, "patch", "").send(settings).expect(200);
        const { body } = await as(
          player,
          "get",
          "/entities/tidefolk/species-characters",
        ).expect(200);
        return [
          body.total,
          ...body.characters.map(({ name }: { name: string }) => name),
        ];
      };

      expect(
        await listed({
          playersSeePartySheets: true,
          playersSeeNpcSheets: false,
        }),
      ).toEqual([2, "Kael", "Vela"]);
      expect(
        await listed({
          playersSeePartySheets: false,
          playersSeeNpcSheets: true,
        }),
      ).toEqual([2, "Kael", "Orsk"]);
      expect(await listed({ playersSeeNpcSheets: false })).toEqual([1, "Kael"]);
    });

    it("refuses to let a player change which sheets players see", async () => {
      await as(player, "patch", "")
        .send({ playersSeeNpcSheets: true })
        .expect(403);
    });
  });

  /** Gives the player a character named Kael with the given fields and values. */
  async function playKael(
    fieldSchema: FieldDefinition[],
    customFields: Record<string, unknown>,
  ): Promise<string> {
    await as(owner, "put", "/entity-schemas/CHARACTER")
      .send({ fieldSchema, showSheetOnWiki: false })
      .expect(200);
    const kael = await as(owner, "post", "/entities")
      .send({ type: "CHARACTER", name: "Kael", character: { customFields } })
      .expect(201);
    await prisma.characterAssignment.create({
      data: { projectId, entityId: kael.body.id, memberId },
    });
    return kael.body.id;
  }

  it("keeps every stored value when a player saves their own character while the type hides its sheet", async () => {
    const kaelId = await playKael(creatureFields, creatureValues);
    // A value kept from a field the type no longer has.
    await prisma.character.update({
      where: { entityId: kaelId },
      data: { customFields: { ...creatureValues, old_title: "Harbormaster" } },
    });
    const stored = async () =>
      (
        await prisma.character.findUniqueOrThrow({
          where: { entityId: kaelId },
        })
      ).customFields;

    await as(player, "patch", "/entities/kael")
      .send({ character: { customFields: { habitat: "The harbor" } } })
      .expect(200);
    const afterOneField = await stored();
    await as(player, "patch", "/entities/kael")
      .send({ summary: "A sailor." })
      .expect(200);

    expect(afterOneField).toEqual({
      habitat: "The harbor",
      challenge: 17,
      strength: 27,
      hit_points: { current: 256, max: 256 },
      old_title: "Harbormaster",
    });
    expect(await stored()).toEqual(afterOneField);
  });

  it("reads another record's hidden sheet as empty through a player's formulas and table links", async () => {
    const dragon = await prisma.entity.findUniqueOrThrow({
      where: { projectId_slug: { projectId, slug: "ancient-red-dragon" } },
      select: { id: true, item: { select: { itemTypeId: true } } },
    });
    const creaturesId = dragon.item!.itemTypeId!;
    await playKael(
      [
        {
          key: "mount",
          label: "Mount",
          type: "entity_ref",
          entityTypeId: creaturesId,
        },
        {
          key: "mount_strength",
          label: "Mount strength",
          type: "calculated",
          formula: "mount.strength",
        },
        {
          key: "mount_challenge",
          label: "Mount challenge",
          type: "calculated",
          formula: "mount.challenge",
        },
        {
          key: "mount_is_strong",
          label: "Mount is strong",
          type: "calculated",
          formula: 'if(mount.strength > 20, "Strong", "")',
        },
        {
          key: "foes",
          label: "Foes",
          type: "table",
          placement: "sheet",
          columns: [
            {
              key: "foe",
              label: "Foe",
              type: "entity_ref",
              entityTypeId: creaturesId,
            },
            {
              key: "foe_strength",
              label: "Foe strength",
              type: "calculated",
              formula: "foe.strength",
            },
            {
              key: "foe_modifier",
              label: "Foe modifier",
              type: "calculated",
              formula: "foe.strength_modifier",
            },
          ],
        },
        {
          key: "total_strength",
          label: "Total strength",
          type: "calculated",
          formula: "sum(foes.foe_strength)",
        },
      ],
      {
        mount: dragon.id,
        foes: [{ id: "first", cells: { foe: dragon.id } }],
      },
    );

    const seenByPlayer = await as(player, "get", "/entities/kael").expect(200);
    const seenByOwner = await as(owner, "get", "/entities/kael").expect(200);

    const empty = { value: null, display: "" };
    expect(seenByPlayer.body.calculated).toEqual({
      mount_strength: empty,
      mount_challenge: { value: 17, display: "17" },
      mount_is_strong: empty,
      foes: { rows: { first: { foe_strength: empty, foe_modifier: empty } } },
      total_strength: { value: 0, display: "0" },
    });
    expect(seenByOwner.body.calculated).toEqual({
      mount_strength: { value: 27, display: "27" },
      mount_challenge: { value: 17, display: "17" },
      mount_is_strong: { value: "Strong", display: "Strong" },
      foes: {
        rows: {
          first: {
            foe_strength: { value: 27, display: "27" },
            foe_modifier: { value: 8, display: "8" },
          },
        },
      },
      total_strength: { value: 27, display: "27" },
    });
  });
});
