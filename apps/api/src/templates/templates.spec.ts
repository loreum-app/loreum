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
import { TagsService } from "../tags/tags.service";
import {
  createTestApp,
  createAuthenticatedUser,
  cleanDatabase,
} from "../test/helpers";
import { FIFTH_EDITION_CAMPAIGN } from "./fifth-edition-campaign";

type Method = "get" | "post" | "patch" | "put";

describe("World templates (integration)", () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let module: TestingModule;
  let authCookie: string;
  let csrfToken: string;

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
  });

  function call(method: Method, path: string, body?: object) {
    const req = request(app.getHttpServer())
      [method](`/v1${path}`)
      .set("Cookie", authCookie)
      .set("x-csrf-token", csrfToken);
    return body ? req.send(body) : req;
  }

  async function createWorld(template: string, name: string) {
    const res = await call("post", `/templates/${template}/worlds`, {
      name,
    }).expect(201);
    return res.body as { id: string; slug: string };
  }

  /** What a world holds that a template can set up, in a stable order. */
  async function setupOf(projectId: string) {
    const [types, schemas, tags, project] = await Promise.all([
      prisma.itemType.findMany({
        where: { projectId },
        orderBy: { name: "asc" },
        select: {
          id: true,
          name: true,
          slug: true,
          description: true,
          icon: true,
          color: true,
          fieldSchema: true,
          showSheetOnWiki: true,
          actsAsCharacter: true,
        },
      }),
      prisma.entityFieldSchema.findMany({
        where: { projectId },
        orderBy: { entityType: "asc" },
        select: { entityType: true, kinds: true, fieldSchema: true },
      }),
      prisma.tag.findMany({
        where: { projectId },
        orderBy: { name: "asc" },
        select: { name: true, color: true },
      }),
      prisma.project.findUniqueOrThrow({
        where: { id: projectId },
        select: { timelineMode: true, timelineLabelPrefix: true },
      }),
    ]);
    return { types, schemas, tags, timeline: project };
  }

  it("sets up a fantasy novel world with exactly the template's types, kinds, tags, and calendar", async () => {
    const world = await createWorld("fantasy-novel", "The Shattered Crown");

    const setup = await setupOf(world.id);
    const magicSystems = setup.types.find((t) => t.slug === "magic-systems");
    expect(setup).toEqual({
      types: [
        {
          id: expect.any(String),
          name: "Artifacts",
          slug: "artifacts",
          showSheetOnWiki: true,
          actsAsCharacter: false,
          description: "Objects of power and the stories attached to them.",
          icon: "gem",
          color: "#d97706",
          fieldSchema: [
            { key: "powers", label: "Powers", type: "textarea" },
            {
              key: "magic_system",
              label: "Magic system",
              type: "entity_ref",
              entityTypeId: magicSystems?.id,
            },
          ],
        },
        {
          id: expect.any(String),
          name: "Magic systems",
          slug: "magic-systems",
          showSheetOnWiki: true,
          actsAsCharacter: false,
          description:
            "How magic works in this world: where it comes from, what it costs, and what it can't do.",
          icon: "wand-sparkles",
          color: "#8b5cf6",
          fieldSchema: [
            { key: "source", label: "Source", type: "text" },
            { key: "cost", label: "Cost", type: "textarea" },
            { key: "limits", label: "Limits", type: "textarea" },
          ],
        },
      ],
      schemas: [
        {
          entityType: "LOCATION",
          kinds: ["Kingdom", "City", "Landmark", "Wilds"],
          fieldSchema: [],
        },
        {
          entityType: "ORGANIZATION",
          kinds: ["House", "Order", "Guild", "Cult"],
          fieldSchema: [],
        },
      ],
      tags: [
        { name: "Foreshadowing", color: "#0891b2" },
        { name: "Prophecy", color: "#7c3aed" },
      ],
      timeline: { timelineMode: "custom", timelineLabelPrefix: "Year " },
    });
  });

  it("sets up a 5e campaign world with the character sheet, its kinds, and every custom type", async () => {
    const world = await createWorld("5e-campaign", "Lost Mine");

    const setup = await setupOf(world.id);
    expect(setup.types.map((t) => t.name)).toEqual([
      "Creatures",
      "Equipment",
      "Quests",
      "Sessions",
      "Spells",
    ]);
    expect(
      setup.types.filter((t) => !t.showSheetOnWiki).map((t) => t.name),
    ).toEqual(["Creatures"]);
    expect(
      setup.types.filter((t) => t.actsAsCharacter).map((t) => t.name),
    ).toEqual(["Creatures"]);
    expect(setup.schemas.map((s) => [s.entityType, s.kinds])).toEqual([
      ["CHARACTER", ["Player character", "NPC"]],
      [
        "LOCATION",
        ["City", "Town", "Village", "Dungeon", "Wilderness", "Plane"],
      ],
      ["ORGANIZATION", ["Faction", "Guild", "Religious order", "Government"]],
    ]);
    const character = setup.schemas[0]!.fieldSchema as { key: string }[];
    expect(character.map((f) => f.key)).toEqual([
      "class",
      "subclass",
      "level",
      "background",
      "alignment",
      "experience_points",
      "heroic_inspiration",
      "player",
      "strength",
      "strength_modifier",
      "dexterity",
      "dexterity_modifier",
      "constitution",
      "constitution_modifier",
      "intelligence",
      "intelligence_modifier",
      "wisdom",
      "wisdom_modifier",
      "charisma",
      "charisma_modifier",
      "armor_class",
      "initiative_bonus",
      "speed",
      "hit_points",
      "temporary_hit_points",
      "hit_dice",
      "proficiency_bonus",
      "death_save_successes",
      "death_save_failures",
      "attacks",
      "saving_throws",
      "skill_proficiencies",
      "skill_expertise",
      "passive_perception",
      "other_proficiencies",
      "conditions",
      "exhaustion",
      "senses",
      "defenses",
      "spellcasting_ability",
      "spell_save_dc",
      "spell_attack_bonus",
      "spell_slots_1",
      "spell_slots_2",
      "spell_slots_3",
      "spell_slots_4",
      "spell_slots_5",
      "spell_slots_6",
      "spell_slots_7",
      "spell_slots_8",
      "spell_slots_9",
      "copper",
      "silver",
      "electrum",
      "gold",
      "platinum",
      "features_and_traits",
      "actions",
    ]);
    expect(character.find((f) => f.key === "strength")).toEqual({
      key: "strength",
      label: "Strength",
      type: "number",
      min: 1,
      max: 30,
      step: 1,
      display: "box",
      boxNote: "strength_modifier",
      section: "Ability scores",
      placement: "sheet",
    });
    expect(character.find((f) => f.key === "strength_modifier")).toEqual({
      key: "strength_modifier",
      label: "Strength modifier",
      type: "calculated",
      formula: "floor((strength - 10) / 2)",
      format: "signed",
      section: "Ability scores",
      placement: "sheet",
    });
    expect(
      character
        .filter((f) => (f as { format?: string }).format === "signed")
        .map((f) => f.key),
    ).toEqual([
      "strength_modifier",
      "dexterity_modifier",
      "constitution_modifier",
      "intelligence_modifier",
      "wisdom_modifier",
      "charisma_modifier",
      "initiative_bonus",
      "proficiency_bonus",
      "spell_attack_bonus",
    ]);
    expect(
      character
        .filter((f) => (f as { type?: string }).type === "pool")
        .map((f) => [
          f.key,
          (f as { poolStyle?: string }).poolStyle ?? null,
          (f as { maxFormula?: string }).maxFormula ?? null,
        ]),
    ).toEqual([
      ["hit_points", null, null],
      ["death_save_successes", "pips", "3"],
      ["death_save_failures", "pips", "3"],
      ["exhaustion", "pips", "6"],
      ...Array.from({ length: 9 }, (_, i) => [
        `spell_slots_${i + 1}`,
        "pips",
        null,
      ]),
    ]);
    expect(character.find((f) => f.key === "attacks")).toEqual({
      key: "attacks",
      label: "Attacks",
      type: "table",
      columns: [
        { key: "name", label: "Name", type: "text" },
        {
          key: "attack_bonus",
          label: "Attack bonus",
          type: "number",
          format: "signed",
        },
        { key: "damage", label: "Damage", type: "dice" },
        {
          key: "damage_type",
          label: "Damage type",
          type: "select",
          options: [
            "Acid",
            "Bludgeoning",
            "Cold",
            "Fire",
            "Force",
            "Lightning",
            "Necrotic",
            "Piercing",
            "Poison",
            "Psychic",
            "Radiant",
            "Slashing",
            "Thunder",
          ],
        },
        { key: "notes", label: "Notes", type: "text" },
      ],
      section: "Combat",
      placement: "sheet",
    });
    expect(character.find((f) => f.key === "player")).toEqual({
      key: "player",
      label: "Player",
      type: "text",
      description: "Who plays this character at the table.",
      section: "Adventurer",
      kind: "Player character",
    });

    const quests = setup.types.find((t) => t.name === "Quests")!;
    const sessions = setup.types.find((t) => t.name === "Sessions")!;
    expect(
      (sessions.fieldSchema as { key: string }[]).find(
        (f) => f.key === "quest",
      ),
    ).toEqual({
      key: "quest",
      label: "Quest",
      type: "entity_ref",
      entityTypeId: quests.id,
    });
    expect(setup.tags.map((t) => t.name)).toEqual([
      "Main quest",
      "Party",
      "Side quest",
      "Villain",
    ]);
    // A campaign keeps the default calendar.
    expect(setup.timeline).toEqual({
      timelineMode: "standard",
      timelineLabelPrefix: null,
    });
  });

  it("names every field of its sheets for the game data export", async () => {
    const world = await createWorld("5e-campaign", "Lost Mine");
    const { projectId, fieldSchema } =
      await prisma.entityFieldSchema.findUniqueOrThrow({
        where: {
          projectId_entityType: {
            projectId: world.id,
            entityType: "CHARACTER",
          },
        },
      });
    const names = await prisma.fieldExportName.findMany({
      where: { projectId, typeKey: "CHARACTER", tableKey: "" },
      select: { fieldKey: true, name: true },
    });

    const keys = (fieldSchema as { key: string }[]).map((field) => field.key);
    expect(new Set(names.map((name) => name.fieldKey))).toEqual(new Set(keys));
    expect(names.filter(({ name }) => name.includes("_"))).toEqual([]);
  });

  it("records the setup as one history entry after the world's own, and undoing it leaves an empty world", async () => {
    const world = await createWorld("5e-campaign", "Lost Mine");
    const entries = await prisma.ledgerEntry.findMany({
      where: { projectId: world.id, undoneByEntryId: null },
      orderBy: [{ createdAt: "asc" }],
      select: { id: true, targetModel: true, operationId: true, batch: true },
    });
    const setup = entries.filter((e) => e.targetModel !== "Project");
    const opening = setup[0]!;
    expect(entries[0]).toMatchObject({ targetModel: "Project" });
    expect(new Set(setup.map((e) => e.operationId))).toEqual(
      new Set([opening.id]),
    );
    expect(opening.batch).toBe(true);

    await call(
      "post",
      `/projects/${world.slug}/history/${opening.id}/undo`,
    ).expect(200);

    expect(await setupOf(world.id)).toEqual({
      types: [],
      schemas: [],
      tags: [],
      timeline: { timelineMode: "standard", timelineLabelPrefix: null },
    });
    expect(
      await prisma.project.findUnique({ where: { id: world.id } }),
    ).not.toBeNull();
  });

  it("lets the GM change template fields, add homebrew ones, and fill in a character sheet", async () => {
    const world = await createWorld("5e-campaign", "Lost Mine");
    const equipment = await call(
      "get",
      `/projects/${world.slug}/entity-types/equipment`,
    ).expect(200);
    const fields = equipment.body.fieldSchema as {
      key: string;
      options?: string[];
    }[];

    // A homebrew category and a house-rule field.
    const edited = fields.map((f) =>
      f.key === "category" ? { ...f, options: [...f.options!, "Firearm"] } : f,
    );
    const updated = await call(
      "patch",
      `/projects/${world.slug}/entity-types/equipment`,
      {
        fieldSchema: [
          ...edited,
          { key: "durability", label: "Durability", type: "number", min: 0 },
        ],
      },
    ).expect(200);
    expect((updated.body.fieldSchema as { key: string }[]).slice(-2)).toEqual([
      {
        key: "homebrew",
        label: "Homebrew",
        type: "boolean",
        description:
          "Made for this campaign rather than taken from a rulebook.",
      },
      { key: "durability", label: "Durability", type: "number", min: 0 },
    ]);

    const sword = await call("post", `/projects/${world.slug}/entities`, {
      type: "ITEM",
      name: "Clockwork Pistol",
      item: {
        itemTypeId: equipment.body.id,
        fields: { category: "Firearm", durability: 3, homebrew: true },
      },
    }).expect(201);
    expect(sword.body.item.fields).toEqual({
      category: "Firearm",
      durability: 3,
      homebrew: true,
    });

    const hero = await call("post", `/projects/${world.slug}/entities`, {
      type: "CHARACTER",
      name: "Tamsin Reed",
      kind: "Player character",
      character: {
        species: "Halfling",
        customFields: {
          class: "Rogue",
          level: 3,
          strength: 8,
          dexterity: 17,
          skill_proficiencies: ["Stealth", "Sleight of Hand"],
          gold: 40,
          player: "Sam",
        },
      },
    }).expect(201);
    expect(hero.body.character.customFields).toEqual({
      class: "Rogue",
      level: 3,
      strength: 8,
      dexterity: 17,
      skill_proficiencies: ["Stealth", "Sleight of Hand"],
      gold: 40,
      player: "Sam",
    });
  });

  it("works out a 5e character's modifiers, proficiency bonus, spell save DC, and Passive Perception from the sheet", async () => {
    const world = await createWorld("5e-campaign", "Lost Mine");

    await call("post", `/projects/${world.slug}/entities`, {
      type: "CHARACTER",
      name: "Ilse Marrow",
      kind: "Player character",
      character: {
        customFields: {
          level: 5,
          strength: 8,
          dexterity: 14,
          constitution: 12,
          intelligence: 16,
          wisdom: 14,
          charisma: 10,
          spellcasting_ability: "Intelligence",
          skill_proficiencies: ["Arcana", "Perception"],
          hit_points: { current: 22, max: 27 },
          death_save_failures: { current: 1 },
          spell_slots_1: { current: 2, max: 4 },
          attacks: [
            {
              id: "fire-bolt",
              cells: {
                name: "Fire Bolt",
                attack_bonus: 6,
                damage: "2d10",
                damage_type: "Fire",
              },
            },
          ],
        },
      },
    }).expect(201);
    const ilse = await call(
      "get",
      `/projects/${world.slug}/entities/ilse-marrow`,
    ).expect(200);

    // Level 5: ceil(5 / 4) + 1 = +3. DC: 8 + 3 + Intelligence's +3 = 14.
    // Passive Perception: 10 + Wisdom's +2 + proficiency +3 = 15.
    expect(ilse.body.calculated).toEqual({
      strength_modifier: { value: -1, display: "\u22121" },
      dexterity_modifier: { value: 2, display: "+2" },
      constitution_modifier: { value: 1, display: "+1" },
      intelligence_modifier: { value: 3, display: "+3" },
      wisdom_modifier: { value: 2, display: "+2" },
      charisma_modifier: { value: 0, display: "+0" },
      proficiency_bonus: { value: 3, display: "+3" },
      death_save_successes: { max: { value: 3, display: "3" } },
      death_save_failures: { max: { value: 3, display: "3" } },
      passive_perception: { value: 15, display: "15" },
      exhaustion: { max: { value: 6, display: "6" } },
      spell_save_dc: { value: 14, display: "14" },
    });
    expect(ilse.body.character.customFields).toMatchObject({
      hit_points: { current: 22, max: 27 },
      death_save_failures: { current: 1 },
      spell_slots_1: { current: 2, max: 4 },
      attacks: [
        {
          id: "fire-bolt",
          cells: {
            name: "Fire Bolt",
            attack_bonus: 6,
            damage: "2d10",
            damage_type: "Fire",
          },
        },
      ],
    });
  });

  it("refuses a fourth failed death save", async () => {
    const world = await createWorld("5e-campaign", "Lost Mine");

    const res = await call("post", `/projects/${world.slug}/entities`, {
      type: "CHARACTER",
      name: "Unlucky",
      character: { customFields: { death_save_failures: { current: 4 } } },
    }).expect(400);

    expect(res.body.message).toBe(
      "Invalid custom fields: Death save failures (death_save_failures) current (4) is above its maximum (3).",
    );
  });

  it("refuses a value outside a template field's range", async () => {
    const world = await createWorld("5e-campaign", "Lost Mine");

    const res = await call("post", `/projects/${world.slug}/entities`, {
      type: "CHARACTER",
      name: "Brute",
      character: { customFields: { strength: 31 } },
    }).expect(400);

    expect(res.body.message).toBe(
      "Invalid custom fields: Strength (strength) must be at most 30, got 31.",
    );
  });

  it("refuses the 0.12 ability modifier option and names its replacement", async () => {
    const world = await createWorld("fantasy-novel", "The Shattered Crown");

    const res = await call("post", `/projects/${world.slug}/entity-types`, {
      name: "Heroes",
      fieldSchema: [
        { key: "might", label: "Might", type: "number", abilityModifier: true },
      ],
    }).expect(400);

    expect(res.body.message).toBe(
      'Field "might" uses abilityModifier, which is no longer supported. Use display "box" with a boxNote naming a calculated field, such as might_modifier with the formula floor((might - 10) / 2).',
    );
  });

  it("deletes the new world when its setup fails, so nothing is left behind", async () => {
    vi.spyOn(module.get(TagsService), "create").mockRejectedValueOnce(
      new Error("database unavailable"),
    );

    await call("post", "/templates/5e-campaign/worlds", {
      name: "Lost Mine",
    }).expect(500);

    expect(await prisma.project.count()).toBe(0);
    expect(await prisma.itemType.count()).toBe(0);
  });

  it("makes a template world the template's kind unless the owner chose another", async () => {
    const campaign = await createWorld("5e-campaign", "Saltmere");
    const novel = await call("post", "/templates/5e-campaign/worlds", {
      name: "Saltmere Novel",
      kind: "STORY",
    }).expect(201);

    const kinds = await prisma.project.findMany({
      where: { id: { in: [campaign.id, novel.body.id] } },
      select: { name: true, kind: true },
      orderBy: { name: "asc" },
    });
    expect(kinds).toEqual([
      { name: "Saltmere", kind: "TABLETOP" },
      { name: "Saltmere Novel", kind: "STORY" },
    ]);
  });

  it("refuses an unknown template without creating a world", async () => {
    const res = await call("post", "/templates/space-opera/worlds", {
      name: "Nowhere",
    }).expect(404);

    expect(res.body.message).toBe(
      'There is no template "space-opera". Templates: 5e-campaign, fantasy-novel.',
    );
    expect(await prisma.project.count()).toBe(0);
  });

  it("lists the templates with their kind of world and the SRD attribution on the 5e campaign", async () => {
    const res = await call("get", "/templates").expect(200);

    expect(
      res.body.map(
        (t: { key: string; attribution: string | null; worldKind: string }) => [
          t.key,
          t.worldKind,
          t.attribution,
        ],
      ),
    ).toEqual([
      ["5e-campaign", "TABLETOP", FIFTH_EDITION_CAMPAIGN.attribution],
      ["fantasy-novel", "STORY", null],
    ]);
    expect(FIFTH_EDITION_CAMPAIGN.attribution).toBe(
      'This work includes material from the System Reference Document 5.2.1 ("SRD 5.2.1") by Wizards of the Coast LLC, available at https://www.dndbeyond.com/srd. The SRD 5.2.1 is licensed under the Creative Commons Attribution 4.0 International License, available at https://creativecommons.org/licenses/by/4.0/legalcode.',
    );
  });
});
