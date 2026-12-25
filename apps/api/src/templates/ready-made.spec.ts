import type { INestApplication } from "@nestjs/common";
import type { TestingModule } from "@nestjs/testing";
import type {
  AddReadyMadeTypesResponse,
  FieldDefinition,
  ItemType,
  ReadyMadeTypesResponse,
} from "@loreum/types";
import { strFromU8, unzipSync } from "fflate";
import request from "supertest";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { ApiKeysService } from "../api-keys/api-keys.service";
import { PrismaService } from "../prisma/prisma.service";
import { cleanDatabase, createTestApp } from "../test/helpers";
import { TestMcpClient } from "../test/mcp-client";
import { questWorld, type QuestWorld } from "../test/quest-world";

describe("Ready-made types (integration)", () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let module: TestingModule;
  let world: QuestWorld;

  beforeAll(async () => {
    process.env.COLLABORATION_ENABLED = "true";
    process.env.QUESTS_ENABLED = "true";
    ({ app, prisma, module } = await createTestApp());
  });

  afterAll(async () => {
    await cleanDatabase(prisma);
    await app.close();
  });

  beforeEach(async () => {
    await cleanDatabase(prisma);
    world = await questWorld(app, prisma, module);
  });

  const add = (types: string[], extra: object = {}) =>
    world.call("post", "/ready-made-types", { types, ...extra });
  const added = async (types: string[], extra: object = {}) =>
    (await add(types, extra).expect(201)).body as AddReadyMadeTypesResponse;
  const options = async () =>
    (await world.call("get", "/ready-made-types").expect(200))
      .body as ReadyMadeTypesResponse;
  const types = async () =>
    (await world.call("get", "/entity-types").expect(200)).body as ItemType[];
  const characterFields = async () =>
    (await world.call("get", "/entity-schemas/CHARACTER").expect(200))
      .body as FieldDefinition[];
  const undo = (historyEntryId: string | null) =>
    world.call("post", `/history/${historyEntryId}/undo`).expect(200);

  /** A type's link fields, as "key: name of the type it links to". */
  const linksOf = async (fields: FieldDefinition[]) => {
    const names = new Map((await types()).map((type) => [type.id, type.name]));
    return fields
      .filter((field) => field.type === "entity_ref")
      .map(
        ({ key, entityTypeId }) =>
          `${key}: ${names.get(entityTypeId!) ?? entityTypeId}`,
      );
  };
  const typeNamed = async (name: string) =>
    (await types()).find((type) => type.name === name)!;

  const character = async (name: string) =>
    (await world.call("get", `/entities/${name}`).expect(200)).body.character;

  it("adds every type with the links between them, as one change that undo reverses", async () => {
    const result = await added([
      "species",
      "culture",
      "language",
      "magic_system",
      "spell",
      "technology",
    ]);

    expect(result.types.map(({ name }) => name)).toEqual([
      "Species",
      "Cultures",
      "Languages",
      "Magic systems",
      "Spells and abilities",
      "Technologies",
    ]);
    expect([
      await linksOf((await typeNamed("Cultures")).fieldSchema),
      await linksOf((await typeNamed("Languages")).fieldSchema),
      await linksOf((await typeNamed("Magic systems")).fieldSchema),
      await linksOf((await typeNamed("Spells and abilities")).fieldSchema),
      await linksOf(await characterFields()),
    ]).toEqual([
      ["homeland: LOCATION", "language: Languages"],
      ["comes_from: Languages"],
      ["part_of: Magic systems"],
      ["magic_system: Magic systems"],
      ["species: Species", "culture: Cultures"],
    ]);
    expect((await options()).types.map((option) => option.added?.name)).toEqual(
      result.types.map(({ name }) => name),
    );

    await undo(result.historyEntryId);
    expect([await types(), await characterFields()]).toEqual([[], []]);
  });

  it("adds a link once the type it leads to is there", async () => {
    await added(["spell"]);
    const alone = await linksOf(
      (await typeNamed("Spells and abilities")).fieldSchema,
    );
    await added(["magic_system"]);

    expect([
      alone,
      await linksOf((await typeNamed("Spells and abilities")).fieldSchema),
    ]).toEqual([[], ["magic_system: Magic systems"]]);
  });

  it("doesn't add a type again after it was renamed", async () => {
    const first = await added(["technology"]);
    await world
      .call("patch", `/entity-types/${first.types[0]!.slug}`, {
        name: "Discoveries",
      })
      .expect(200);
    const again = await added(["technology"]);

    expect([again.types[0], (await types()).length]).toEqual([
      { ...first.types[0], name: "Discoveries", slug: "discoveries" },
      1,
    ]);
  });

  it("uses a type of the author's own with that name and keeps its fields", async () => {
    await world
      .call("post", "/entity-types", {
        name: "Spells",
        fieldSchema: [{ key: "school", label: "School", type: "text" }],
      })
      .expect(201);
    const offered = (await options()).types.find(({ key }) => key === "spell");
    await added(["magic_system", "spell"]);
    const spells = await typeNamed("Spells");

    expect(offered).toMatchObject({
      added: null,
      uses: { name: "Spells", slug: "spells" },
    });
    expect(spells.fieldSchema.map(({ key }) => key)).toEqual([
      "school",
      "magic_system",
    ]);
    expect((await types()).map(({ name }) => name)).toEqual([
      "Magic systems",
      "Spells",
    ]);
  });

  it("turns species written as text into records, and undo brings the text back", async () => {
    await world.entity("CHARACTER", "Mira", {
      character: { species: "Tidefolk" },
    });
    await world.entity("CHARACTER", "Oren", {
      character: { species: " tidefolk" },
    });
    await world.entity("CHARACTER", "Unit Nine", {
      character: { species: "synth" },
    });
    expect((await options()).speciesAsText).toEqual({
      characters: 3,
      names: ["Synth", "Tidefolk"],
    });

    const result = await added(["species"], { linkSpecies: true });
    const type = await typeNamed("Species");
    const records = await prisma.entity.findMany({
      where: { item: { itemTypeId: type.id } },
      orderBy: { name: "asc" },
    });
    const [mira, oren] = [await character("mira"), await character("oren")];

    expect([result.linkedCharacters, result.remainingCharacters]).toEqual([
      3, 0,
    ]);
    expect(records.map(({ name, secret }) => [name, secret])).toEqual([
      ["Synth", false],
      ["Tidefolk", false],
    ]);
    expect(mira.customFields.species).toBe(records[1]!.id);
    expect(oren.customFields.species).toBe(records[1]!.id);
    expect([mira.species, oren.species]).toEqual(["Tidefolk", "Tidefolk"]);

    await undo(result.historyEntryId);
    expect((await character("mira")).species).toBe("Tidefolk");
    expect((await options()).speciesAsText.characters).toBe(3);
  });

  it("keeps a species secret when only hidden characters have it", async () => {
    await world.entity("CHARACTER", "Mira", {
      character: { species: "Tidefolk" },
    });
    await world.entity("CHARACTER", "Nox", {
      secret: true,
      character: { species: "Hollow" },
    });
    await world.entity("CHARACTER", "Vesper", {
      secret: true,
      character: { species: "Tidefolk" },
    });
    await added(["species"], { linkSpecies: true });
    const player = await world.join("PLAYER", "pia");
    const seen = await world.as(player, "get", "/entities").expect(200);

    expect(
      (seen.body as { name: string }[]).map(({ name }) => name).sort(),
    ).toEqual(["Mira", "Tidefolk"]);
    expect(seen.text).not.toContain("Hollow");
    await world.as(player, "get", "/ready-made-types").expect(403);
    await world
      .as(player, "post", "/ready-made-types", { types: ["culture"] })
      .expect(403);
  });

  it("hides a species that is made secret from players, the wiki, and the game data", async () => {
    await world.call("patch", "", { visibility: "PUBLIC" }).expect(200);
    await world.entity("CHARACTER", "Mira", {
      character: { species: "Tidefolk" },
    });
    await added(["species"], { linkSpecies: true });
    const player = await world.join("PLAYER", "pia");
    const wiki = async (path: string) =>
      (
        await request(app.getHttpServer())
          .get(`/v1/worlds/${world.slug}${path}`)
          .expect(200)
      ).text;
    const sheet = async () => {
      const res = await world
        .call("get", "/export/game-data?secrets=omit")
        .buffer(true)
        .parse((stream, done) => {
          const chunks: Buffer[] = [];
          stream.on("data", (chunk: Buffer) => chunks.push(chunk));
          stream.on("end", () => done(null, Buffer.concat(chunks)));
        })
        .expect(200);
      const archive = unzipSync(res.body as Buffer);
      return strFromU8(archive["tables/Sheet_Characters.json"]!);
    };
    const reads = async () => [
      (await world.as(player, "get", "/entities/mira").expect(200)).text,
      (await world.as(player, "get", "/entities").expect(200)).text,
      await wiki("/entities"),
      await wiki("/entities/mira"),
      await sheet(),
    ];
    const named = (texts: string[]) =>
      texts.map((text) => text.includes("Tidefolk"));

    expect(named(await reads())).toEqual([true, true, true, true, true]);
    await world
      .call("patch", "/entities/tidefolk", { secret: true })
      .expect(200);
    expect(named(await reads())).toEqual([false, false, false, false, false]);
    expect((await character("mira")).species).toBe("Tidefolk");
  });

  describe("names a character's species in lists only where their page does", () => {
    let player: Awaited<ReturnType<QuestWorld["join"]>>;

    beforeEach(async () => {
      await world.call("patch", "", { visibility: "PUBLIC" }).expect(200);
      await world.entity("CHARACTER", "Mira", {
        character: { species: "Tidefolk" },
      });
      await added(["species"], { linkSpecies: true });
      player = await world.join("PLAYER", "pia");
    });

    const speciesIn = (body: { character: { species: string | null } }) =>
      body.character.species;
    const inList = (body: { slug: string }[]) =>
      speciesIn(
        body.find(({ slug }) => slug === "mira") as unknown as Parameters<
          typeof speciesIn
        >[0],
      );
    /** What the public wiki and a player read in the list and on the page. */
    const reads = async () => {
      const wiki = `/v1/worlds/${world.slug}/entities`;
      const [list, article, playerList, playerPage] = await Promise.all([
        request(app.getHttpServer()).get(wiki).expect(200),
        request(app.getHttpServer()).get(`${wiki}/mira`).expect(200),
        world.as(player, "get", "/entities").expect(200),
        world.as(player, "get", "/entities/mira").expect(200),
      ]);
      return {
        list: inList(list.body),
        article: speciesIn(article.body),
        playerList: inList(playerList.body),
        playerPage: speciesIn(playerPage.body),
      };
    };
    const everywhere = (species: string | null) => ({
      list: species,
      article: species,
      playerList: species,
      playerPage: species,
    });
    const changeSpeciesField = async (change: object, type: object = {}) => {
      const fieldSchema = (await characterFields()).map((field) =>
        field.key === "species" ? { ...field, ...change } : field,
      );
      await world
        .call("put", "/entity-schemas/CHARACTER", { fieldSchema, ...type })
        .expect(200);
    };

    it("when the sheet that has it is kept off the wiki", async () => {
      expect(await reads()).toEqual(everywhere("Tidefolk"));
      await changeSpeciesField(
        { placement: "sheet" },
        { showSheetOnWiki: false },
      );
      expect(await reads()).toEqual(everywhere(null));
      expect((await character("mira")).species).toBe("Tidefolk");
    });

    it("when the field belongs to another kind of character", async () => {
      await changeSpeciesField({ kind: "Droid" }, { kinds: ["Droid"] });
      expect(await reads()).toEqual(everywhere(null));
    });

    it("by the name the species has at the story cutoff", async () => {
      await world
        .call("patch", "/entities/tidefolk", {
          name: "Drowned",
          names: [
            { name: "Tidefolk", start: null, end: { date: "1350-01-01" } },
          ],
        })
        .expect(200);
      await prisma.project.update({
        where: { id: world.projectId },
        data: { publicUntilDate: "1300-01-01" },
      });
      expect(await reads()).toEqual(everywhere("Tidefolk"));
    });
  });

  it("refuses other words for a linked species until the link is cleared", async () => {
    await world.entity("CHARACTER", "Mira", {
      character: { species: "Tidefolk" },
    });
    await added(["species"], { linkSpecies: true });
    const write = (body: object) =>
      world.call("patch", "/entities/mira", { character: body });

    const refused = await write({ species: "Human" });
    await write({ species: "Tidefolk", age: "30" }).expect(200);
    await write({
      species: "Half tide",
      customFields: { species: null },
    }).expect(200);

    expect([refused.status, refused.body.message]).toEqual([
      400,
      'This character\'s species links to "Tidefolk". Change the link in customFields.species, or clear it before writing other words.',
    ]);
    expect((await character("mira")).species).toBe("Half tide");
  });

  it("keeps species as text in a world without the species type", async () => {
    await world.entity("CHARACTER", "Mira");
    await world
      .call("patch", "/entities/mira", { character: { species: "Tidefolk" } })
      .expect(200);
    const refused = await add([], { linkSpecies: true });

    expect((await character("mira")).species).toBe("Tidefolk");
    expect(refused.status).toBe(400);
  });

  it("adds types over MCP", async () => {
    const { key } = await module
      .get(ApiKeysService)
      .create(world.projectId, world.owner.userId, {
        name: "rw",
        permissions: "READ_WRITE",
      });
    const mcp = new TestMcpClient(app, `/v1/mcp/${world.slug}`, key);
    const written = await mcp.run("entity_types", {
      add_ready_made: { types: ["magic_system", "spell"] },
    });
    expect(written.ok, written.text).toBe(true);
    const read = await mcp.run<ReadyMadeTypesResponse>(
      "get_ready_made_types",
      {},
    );
    expect(
      read.data.types.flatMap((option) => option.added?.name ?? []),
    ).toEqual(["Magic systems", "Spells and abilities"]);
  });

  it("knows the types that a world template made", async () => {
    const created = await request(app.getHttpServer())
      .post("/v1/templates/fantasy-novel/worlds")
      .set("Cookie", world.owner.cookie)
      .set("x-csrf-token", world.owner.csrfToken)
      .send({ name: "Ashmoor" })
      .expect(201);
    const listed = await request(app.getHttpServer())
      .get(`/v1/projects/${created.body.slug}/ready-made-types`)
      .set("Cookie", world.owner.cookie)
      .expect(200);
    expect(
      (listed.body as ReadyMadeTypesResponse).types.find(
        ({ key }) => key === "magic_system",
      )?.added,
    ).toEqual({ name: "Magic systems", slug: "magic-systems" });
  });
});
