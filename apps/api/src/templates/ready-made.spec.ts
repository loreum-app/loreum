import type { INestApplication } from "@nestjs/common";
import type { TestingModule } from "@nestjs/testing";
import type {
  AddReadyMadeTypesResponse,
  FieldDefinition,
  ItemType,
  ReadyMadeTypesResponse,
  SpeciesCharacters,
} from "@loreum/types";
import { strFromU8, unzipSync } from "fflate";
import request from "supertest";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { omit } from "../common/utils/omit";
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

  it("gives every type a sheet, and requires none of its fields", async () => {
    await added([
      "species",
      "culture",
      "language",
      "magic_system",
      "spell",
      "technology",
    ]);
    const sheets = (await types()).map(({ name, fieldSchema }) => {
      const sections = new Map<string, string[]>();
      for (const { placement, section = "", label } of fieldSchema) {
        if (placement !== "sheet") continue;
        sections.set(section, [...(sections.get(section) ?? []), label]);
      }
      return [name, Object.fromEntries(sections)];
    });
    expect(Object.fromEntries(sheets)).toEqual({
      Species: { "": ["Appearance", "Traits"] },
      Cultures: { "": ["Values", "Taboos", "Rituals"] },
      Languages: { "": ["Sound", "Words"] },
      "Magic systems": { "How it works": ["Source", "Cost", "Limits"] },
      "Spells and abilities": {
        Basics: ["Type", "Level", "Target"],
        Use: ["Cost", "Cooldown", "Range", "Duration"],
        Effect: ["Damage or healing", "Effect"],
        Ranks: ["Ranks"],
      },
      Technologies: {
        Basics: ["Area", "Level"],
        Research: ["Cost", "Time"],
        Effect: ["Effect", "Unlocks"],
      },
    });
    expect(
      (await types()).flatMap(({ fieldSchema }) =>
        fieldSchema.filter(({ required }) => required),
      ),
    ).toEqual([]);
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

  it.each(["Race", "People"])(
    "uses the author's own type %s for species",
    async (name) => {
      await world.call("post", "/entity-types", { name }).expect(201);
      await added(["species"]);
      expect([
        (await types()).map((type) => type.name),
        await linksOf(await characterFields()),
      ]).toEqual([[name], [`species: ${name}`]]);
    },
  );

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
      skipped: 0,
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

  describe("a species' page", () => {
    const names = async (path: string) => {
      const { total, characters } = (await world.call("get", path).expect(200))
        .body as SpeciesCharacters;
      return [total, ...characters.map(({ name }) => name)];
    };

    it("lists the characters linked to the species by name, 50 at a time", async () => {
      await world.entity("CHARACTER", "Mira", {
        character: { species: "Tidefolk" },
      });
      await world.entity("CHARACTER", "Oren", {
        character: { species: "Synth" },
      });
      await added(["species"], { linkSpecies: true });
      const tidefolk = (await character("mira")).customFields.species as string;
      const crew = Array.from(
        { length: 51 },
        (_, index) => `Crew ${String(index + 1).padStart(2, "0")}`,
      );
      await prisma.entity.create({
        data: {
          projectId: world.projectId,
          type: "CHARACTER",
          name: "Bo",
          slug: "bo",
          character: { create: { customFields: { culture: tidefolk } } },
        },
      });
      for (const name of crew) {
        await prisma.entity.create({
          data: {
            projectId: world.projectId,
            type: "CHARACTER",
            name,
            slug: name.toLowerCase().replace(" ", "-"),
            character: { create: { customFields: { species: tidefolk } } },
          },
        });
      }

      const page = await world.call("get", "/entities/tidefolk").expect(200);
      expect(page.body.speciesCharacters.total).toBe(52);
      expect(page.body.speciesCharacters.characters[0]).toEqual({
        id: expect.any(String),
        name: "Crew 01",
        slug: "crew-01",
        type: "CHARACTER",
        summary: null,
        imageUrl: null,
        imageCrop: null,
      });
      expect(await names("/entities/tidefolk/species-characters")).toEqual([
        52,
        ...crew.slice(0, 50),
      ]);
      expect(
        await names("/entities/tidefolk/species-characters?offset=50"),
      ).toEqual([52, "Crew 51", "Mira"]);
      expect(
        await names("/entities/tidefolk/species-characters?offset=x"),
      ).toEqual([52, ...crew.slice(0, 50)]);
    });

    it("lists nothing for a record that is no character's species", async () => {
      await added(["species"]);
      await world.entity("LOCATION", "Harbor");
      const page = await world.call("get", "/entities/harbor").expect(200);

      expect(page.body.speciesCharacters).toBeNull();
      expect(await names("/entities/harbor/species-characters")).toEqual([0]);
    });

    it("leaves a character out once the link is cleared", async () => {
      await world.entity("CHARACTER", "Mira", {
        character: { species: "Tidefolk" },
      });
      await added(["species"], { linkSpecies: true });
      const listed = () => names("/entities/tidefolk/species-characters");
      const before = await listed();
      await world
        .call("patch", "/entities/mira", { character: { species: "" } })
        .expect(200);

      expect([before, await listed()]).toEqual([[1, "Mira"], [0]]);
    });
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

  it("clears the link when the species is emptied", async () => {
    await world.entity("CHARACTER", "Mira", {
      character: { species: "Tidefolk" },
    });
    await added(["species"], { linkSpecies: true });
    await world
      .call("patch", "/entities/mira", { character: { species: "" } })
      .expect(200);

    const mira = await character("mira");
    expect([mira.species, mira.customFields.species ?? null]).toEqual([
      null,
      null,
    ]);
  });

  it("links species whose words are names of JavaScript's own object members", async () => {
    await world.entity("CHARACTER", "Mira", {
      character: { species: "constructor" },
    });
    await world.entity("CHARACTER", "Oren", {
      character: { species: "toString" },
    });
    expect((await options()).speciesAsText.names).toEqual([
      "constructor",
      "toString",
    ]);
    await added(["species"], { linkSpecies: true });
    expect([
      (await character("mira")).species,
      (await character("oren")).species,
    ]).toEqual(["constructor", "toString"]);
  });

  it("tells species apart that differ only where a search pattern has a wildcard", async () => {
    const type = (await added(["species"])).types[0]!;
    await world.entity("ITEM", "Half-Elf", { item: { itemTypeId: type.id } });
    await world.entity("CHARACTER", "Mira", {
      character: { species: "Half_Elf" },
    });
    await world.entity("CHARACTER", "Oren", {
      character: { species: "Tidefolk" },
    });
    const result = await added([], { linkSpecies: true });
    const records = await prisma.entity.findMany({
      where: { item: { itemTypeId: type.id } },
      select: { name: true },
      orderBy: { name: "asc" },
    });

    expect(result.linkedCharacters).toBe(2);
    expect(records.map(({ name }) => name).sort()).toEqual([
      "Half-Elf",
      "Half_Elf",
      "Tidefolk",
    ]);
    expect([
      (await character("mira")).species,
      (await character("oren")).species,
    ]).toEqual(["Half_Elf", "Tidefolk"]);
  });

  it("counts the characters whose species can't become a record", async () => {
    await world.entity("CHARACTER", "Mira", {
      character: { species: "Tidefolk" },
    });
    await world.entity("CHARACTER", "Oren", {
      character: { species: "[[Tidefolk]]" },
    });
    await world.entity("CHARACTER", "Vesper", {
      character: { species: "x".repeat(101) },
    });
    await world.entity("CHARACTER", "Nox", { character: { species: " " } });
    const offered = (await options()).speciesAsText;
    const result = await added(["species"], { linkSpecies: true });

    expect(offered).toEqual({
      characters: 1,
      names: ["Tidefolk"],
      skipped: 2,
    });
    expect([
      result.linkedCharacters,
      result.remainingCharacters,
      result.skippedCharacters,
    ]).toEqual([1, 0, 2]);
  });

  describe("keeps a linked species that a change would blank", () => {
    const speciesField = async () =>
      (await characterFields()).find(({ key }) => key === "species")!;
    const saveFields = (fieldSchema: FieldDefinition[]) =>
      world.call("put", "/entity-schemas/CHARACTER", { fieldSchema });

    it("when its field is removed or gets another type", async () => {
      await world.entity("CHARACTER", "Mira", {
        character: { species: "Tidefolk" },
      });
      await added(["species"], { linkSpecies: true });
      const field = omit(await speciesField(), "entityTypeId");
      const removed = await saveFields([]);
      const retyped = await saveFields([{ ...field, type: "text" }]);

      expect([removed.status, removed.body.message]).toEqual([
        400,
        'The "Species" field can\'t be removed or changed to another type while 1 character links to a species with it. Clear their species first.',
      ]);
      expect(retyped.status).toBe(400);
      expect((await character("mira")).species).toBe("Tidefolk");

      await world
        .call("patch", "/entities/mira", {
          character: { customFields: { species: null } },
        })
        .expect(200);
      await saveFields([]).expect(200);
    });

    it("when undoing would remove its field", async () => {
      const own = await world
        .call("post", "/entity-types", { name: "Species" })
        .expect(201);
      await world.entity("ITEM", "Tidefolk", {
        item: { itemTypeId: own.body.id },
      });
      await world.entity("CHARACTER", "Mira");
      const result = await added(["species"]);
      await world
        .call("patch", "/entities/mira", {
          character: { customFields: { species: "tidefolk" } },
        })
        .expect(200);
      const refused = await world.call(
        "post",
        `/history/${result.historyEntryId}/undo`,
      );

      expect([refused.status, refused.body.message]).toEqual([
        409,
        'This change can\'t be undone: it would remove the "Species" field, and 1 character links to a species with it. Clear their species first.',
      ]);
      expect((await character("mira")).species).toBe("Tidefolk");
    });

    it("when undoing would delete a species that a later request linked more characters to", async () => {
      await world.entity("CHARACTER", "Mira", {
        character: { species: "Tidefolk" },
      });
      await added(["species"]);
      const first = await added([], { linkSpecies: true });
      await world.entity("CHARACTER", "Oren", {
        character: { customFields: { species: "tidefolk" } },
      });
      const refused = await world.call(
        "post",
        `/history/${first.historyEntryId}/undo`,
      );

      expect([refused.status, refused.body.message]).toEqual([
        409,
        'This change can\'t be undone: it would delete "Tidefolk", and 1 character was linked to it later. Undo that link or change their species first.',
      ]);
      expect([
        (await character("mira")).species,
        (await character("oren")).species,
      ]).toEqual(["Tidefolk", "Tidefolk"]);
    });

    it("until later requests are undone, newest first", async () => {
      await world.entity("CHARACTER", "Mira", {
        character: { species: "Tidefolk" },
      });
      await added(["species"]);
      const first = await added([], { linkSpecies: true });
      const type = await typeNamed("Species");
      await world.entity("CHARACTER", "Oren");
      // Text written before the world had the field.
      await prisma.character.updateMany({
        where: { entity: { projectId: world.projectId, slug: "oren" } },
        data: { species: "Tidefolk" },
      });
      const second = await added([], { linkSpecies: true });
      expect(second.linkedCharacters).toBe(1);
      await world
        .call("post", `/history/${first.historyEntryId}/undo`)
        .expect(409);
      await undo(second.historyEntryId);
      await undo(first.historyEntryId);

      expect([
        (await character("mira")).species,
        (await character("oren")).species,
        await prisma.item.count({ where: { itemTypeId: type.id } }),
      ]).toEqual(["Tidefolk", "Tidefolk", 0]);
    });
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
