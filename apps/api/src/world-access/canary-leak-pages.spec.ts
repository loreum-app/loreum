import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import type { INestApplication } from "@nestjs/common";
import type { TestingModule } from "@nestjs/testing";
import request from "supertest";
import type { FieldDefinition, SpeciesCharacters } from "@loreum/types";
import { ApiKeysService } from "../api-keys/api-keys.service";
import type { PrismaService } from "../prisma/prisma.service";
import {
  CANARY,
  HIDDEN_WORD,
  MARKER,
  PREP,
  REVEALED,
  SECRET_DAMAGE,
  SECTION_WORD,
  createCanaryWorld,
  type CanaryWorld,
  type Session,
} from "../test/canary-world";
import { TestMcpClient } from "../test/mcp-client";

/*
 * What single pages, the world bible, and AI connections show of the world of
 * test/canary-world.ts.
 */

/** A picture only secret entities' galleries show (a map picture is shown). */
function onlySecretGalleries(image: {
  galleries: { entity: { secret: boolean } }[];
}): boolean {
  return (
    image.galleries.length > 0 && image.galleries.every((g) => g.entity.secret)
  );
}

describe("Canary leak test: pages and AI connections (integration)", () => {
  let world: CanaryWorld;
  let app: INestApplication;
  let prisma: PrismaService;
  let module: TestingModule;
  let owner: Session;
  let player: Session;
  let otherPlayer: Session;
  let slug: string;
  let projectId: string;
  let memberId: string;
  let harvestId: string;
  let sectionImageId: string;
  let notesImageId: string;
  let velaId: string;
  let addresses: string[];
  let grantedAddresses: string[];
  let leaks: string[];
  let as: CanaryWorld["as"];
  let record: CanaryWorld["record"];
  let workspaceRoutes: CanaryWorld["workspaceRoutes"];
  let sweep: CanaryWorld["sweep"];

  beforeAll(async () => {
    world = await createCanaryWorld();
    ({
      app,
      prisma,
      module,
      owner,
      player,
      otherPlayer,
      slug,
      projectId,
      memberId,
      harvestId,
      sectionImageId,
      notesImageId,
      velaId,
      addresses,
      grantedAddresses,
      leaks,
      as,
      record,
      workspaceRoutes,
      sweep,
    } = world);
  }, 120_000);

  afterAll(() => world.close());

  beforeEach(() => {
    leaks.length = 0;
  });

  it("shows each player what was revealed to them, in lists, pages, and search", async () => {
    const world = `/v1/projects/${slug}`;
    const seenBy = async (session: Session) => {
      const [list, search, quests] = await Promise.all([
        as(session, "get", `${world}/entities`).expect(200),
        as(session, "get", `${world}/search?q=envoy`).expect(200),
        as(session, "get", `${world}/quests`).expect(200),
      ]);
      const pages = await Promise.all(
        Object.values(REVEALED).map((word) =>
          as(session, "get", `${world}/entities/${word}-envoy`),
        ),
      );
      const words = (text: string) =>
        Object.values(REVEALED).filter((word) => text.includes(word));
      return {
        list: words(list.text),
        search: words(search.text),
        quests: words(quests.text),
        pages: pages.map((page) => page.status),
      };
    };
    const { character, member, everyone, now } = REVEALED;

    expect(await seenBy(player)).toEqual({
      list: [character, member, everyone, now],
      search: [character, member, everyone, now],
      quests: [everyone],
      pages: [200, 200, 200, 200],
    });
    expect(await seenBy(otherPlayer)).toEqual({
      list: [everyone],
      search: [everyone],
      quests: [everyone],
      pages: [404, 404, 200, 404],
    });
  });

  it("draws the family of a player and of the public from what they may see", async () => {
    const tree = async (session: Session | null, path: string) => {
      const { body } = await as(session, "get", path).expect(200);
      return {
        people: body.people.map((person: { name: string }) => person.name),
        ties: body.ties.map((tie: { label: string }) => tie.label),
      };
    };
    const seen = { people: ["Early Name", "Kael Storm"], ties: ["Brother of"] };

    expect(await tree(player, `/v1/projects/${slug}/family-tree`)).toEqual(
      seen,
    );
    expect(await tree(null, `/v1/worlds/${slug}/family-tree`)).toEqual(seen);
  });

  it("shows a section revealed to a character to its player alone, however they connect", async () => {
    const page = `/v1/projects/${slug}/entities/vela`;
    const search = `/v1/projects/${slug}/search?q=${SECTION_WORD}`;
    const { key } = await module
      .get(ApiKeysService)
      .create(projectId, player.userId, { name: "mira-section" });
    const client = new TestMcpClient(app, `/v1/mcp/${slug}`, key);
    await client.initialize();
    const viewAs = (path: string) =>
      as(owner, "get", path).set("Loreum-View-As", memberId);
    const readers: Record<string, (path: string) => request.Test> = {
      player: (path) => as(player, "get", path),
      apiKey: (path) =>
        request(app.getHttpServer())
          .get(path)
          .set("Authorization", `Bearer ${key}`),
      viewAs,
      viewAsEarlier: (path) =>
        viewAs(path).set("x-loreum-view-as-at", harvestId),
      otherPlayer: (path) => as(otherPlayer, "get", path),
    };

    const seen: Record<string, boolean[]> = {};
    for (const [who, get] of Object.entries(readers)) {
      const entity = await get(page).expect(200);
      const found = await get(search).expect(200);
      seen[who] = [
        entity.body.description.includes(SECTION_WORD),
        found.body.results.length > 0,
      ];
    }
    const tool = await client.rpc("tools/call", {
      name: "get_entity",
      arguments: { entitySlug: "vela" },
    });

    expect(seen).toEqual({
      player: [true, true],
      apiKey: [true, true],
      viewAs: [true, true],
      viewAsEarlier: [false, false],
      otherPlayer: [false, false],
    });
    expect(tool.text).toContain(SECTION_WORD);
  });

  it("answers a player's restore of any history entry alike, changing nothing", async () => {
    const entries = await prisma.ledgerEntry.findMany({
      where: { projectId },
      select: { id: true },
    });
    const restore = (entryId: string) =>
      as(player, "post", `/v1/projects/${slug}/history/${entryId}/restore`);
    const missing = await restore("no-such-entry").expect(403);
    for (const { id } of entries) {
      const res = await restore(id).expect(403);
      expect(res.body).toEqual(missing.body);
    }
    expect(await prisma.ledgerEntry.count({ where: { projectId } })).toBe(
      entries.length,
    );
  });

  it("makes an author's world bible for players or the public without the canary, and the authors' own with it", async () => {
    // A tabletop game's bible has quests as well.
    const setKind = (kind: "TABLETOP" | "STORY") =>
      prisma.project.update({ where: { id: projectId }, data: { kind } });
    const bible = (query: string) =>
      as(
        owner,
        "get",
        `/v1/projects/${slug}/world-bible?pictures=all&${query}`,
      ).expect(200);
    const toOne = [
      REVEALED.character,
      REVEALED.member,
      REVEALED.now,
      SECTION_WORD,
    ];

    await setKind("TABLETOP");
    const [unasked, players, wiki, authors] = await Promise.all([
      bible(""),
      bible("audience=players"),
      bible("audience=public"),
      bible("audience=authors"),
    ]).finally(() => setKind("STORY"));

    for (const [who, res] of [
      ["unasked", unasked],
      ["players", players],
    ] as const) {
      const words = [CANARY, PREP, MARKER, ...toOne];
      record(`bible for ${who}`, res.text, [], words);
      expect(res.text).toContain(REVEALED.everyone);
      expect(res.text).not.toContain(String(SECRET_DAMAGE));
    }
    record(
      "bible for the public",
      wiki.text,
      [],
      [CANARY, MARKER, SECTION_WORD, ...Object.values(REVEALED)],
    );
    expect(wiki.text).not.toContain(String(SECRET_DAMAGE));
    expect(leaks).toEqual([]);
    expect(authors.text).toContain(CANARY);
  });

  type Tool = Awaited<ReturnType<TestMcpClient["listToolsFull"]>>[number];

  /** Calls each tool with every value and records what it answers. */
  async function callTools(
    client: TestMcpClient,
    tools: Tool[],
    values: string[],
    words?: string[],
  ) {
    for (const tool of tools) {
      const schema = tool.inputSchema as {
        properties?: Record<string, { type?: string }>;
        required?: string[];
      };
      const required = schema.required ?? [];
      const textArgs = Object.keys(schema.properties ?? {}).filter((name) =>
        /^(q|query|search)$/.test(name),
      );
      const base = Object.fromEntries(
        textArgs.map((name) => [name, HIDDEN_WORD]),
      );
      const variants: Record<string, unknown>[] =
        required.length === 0 ? [base, {}] : [];
      if (required.length > 0) {
        for (const value of values) {
          variants.push({
            ...base,
            ...Object.fromEntries(
              required.map((name) => [
                name,
                /^(q|query|search)$/.test(name)
                  ? HIDDEN_WORD
                  : name === "id" && tool.name === "fetch"
                    ? `entity:${value}`
                    : value,
              ]),
            ),
          });
        }
      }
      for (const args of variants) {
        const { text } = await client.rpc("tools/call", {
          name: tool.name,
          arguments: args,
        });
        record(
          `MCP ${tool.name} ${JSON.stringify(args)}`,
          text,
          Object.values(args).map(String),
          words,
        );
      }
    }
  }

  it("shows the player's AI connection no canary through any read tool", async () => {
    const { key } = await module
      .get(ApiKeysService)
      .create(projectId, player.userId, {
        name: "mira",
        permissions: "READ_WRITE",
      });
    const client = new TestMcpClient(app, `/v1/mcp/${slug}`, key);
    await client.initialize();
    const tools = await client.listToolsFull();
    const readTools = tools.filter(
      (tool) => tool.annotations?.readOnlyHint === true,
    );
    expect(readTools.length).toBeGreaterThan(10);

    await callTools(client, readTools, addresses);
    // ChatGPT's fetch takes kinds of documents besides entities.
    for (const value of addresses) {
      for (const kind of [
        "lore",
        "timeline",
        "scene",
        "quest",
        "conversation",
      ]) {
        const { text } = await client.rpc("tools/call", {
          name: "fetch",
          arguments: { id: `${kind}:${value}` },
        });
        record(`MCP fetch ${kind}:${value}`, text, [`${kind}:${value}`, value]);
      }
    }
    expect(leaks).toEqual([]);
  }, 600_000);

  it("doesn't let the player show a secret entity's picture by naming it in their character's text", async () => {
    const world = `/v1/projects/${slug}`;
    const [image] = await prisma.entityImage.findMany({
      where: { entity: { projectId, secret: true } },
      select: { imageId: true },
    });

    for (const backstory of [
      `![x](image:${image!.imageId})`,
      `xx${image!.imageId}yy`,
    ]) {
      await as(player, "patch", `${world}/entities/kael`)
        .send({ backstory })
        .expect(403);
    }
    await as(player, "get", `/v1/images/${image!.imageId}`).expect(404);
  });

  it("doesn't confirm a name the player sees only after the cutoff", async () => {
    const world = `/v1/projects/${slug}`;
    const search = await as(
      player,
      "get",
      `${world}/search?q=Zqxcanary%20Later`,
    ).expect(200);
    const list = await as(
      player,
      "get",
      `${world}/entities?q=Zqxcanary%20Later`,
    ).expect(200);
    const bySlug = await as(player, "get", `${world}/entities/zqxcanary-later`);
    const shown = await as(
      player,
      "get",
      `${world}/entities/early-name`,
    ).expect(200);

    const byElderName = await as(player, "get", `${world}/entities/elder-name`);
    const elderEvents = await as(
      player,
      "get",
      `${world}/timeline?entity=elder-name`,
    ).expect(200);

    const laterLinks = await as(
      player,
      "get",
      `${world}/relationships?entity=zqxcanary-later`,
    ).expect(200);
    const earlyLinks = await as(
      player,
      "get",
      `${world}/relationships?entity=early-name`,
    ).expect(200);

    expect(laterLinks.body).toEqual([]);
    expect(earlyLinks.body.map((r: { label: string }) => r.label)).toEqual([
      "Brother of",
      "Trusts",
    ]);
    expect(byElderName.status).toBe(404);
    expect(elderEvents.body).toEqual([]);
    expect(search.body.results).toEqual([]);
    expect(list.body).toEqual([]);
    expect(bySlug.status).toBe(404);
    expect(shown.body.name).toBe("Early Name");
  });

  it("shows the player's AI connection no canary in the world overview resource", async () => {
    const { key } = await module
      .get(ApiKeysService)
      .create(projectId, player.userId, { name: "mira-resource" });
    const client = new TestMcpClient(app, `/v1/mcp/${slug}`, key);
    await client.initialize();

    const { status, text } = await client.rpc("resources/read", {
      uri: "loreum://project/overview",
    });

    expect(status).toBe(200);
    record("MCP resource project_overview", text);
    expect(leaks).toEqual([]);
  });

  it("opens to the player and the public only the pictures a record they see uses", async () => {
    const images = await prisma.image.findMany({
      where: { projectId },
      select: {
        id: true,
        galleries: { select: { entity: { select: { secret: true } } } },
      },
    });
    const isHidden = (image: (typeof images)[number]) =>
      image.id === sectionImageId ||
      image.id === notesImageId ||
      onlySecretGalleries(image);
    const statuses = [];
    for (const image of images) {
      const hidden = isHidden(image);
      for (const [who, session] of [
        ["player", player],
        ["public", null],
      ] as const) {
        const res = await as(session, "get", `/v1/images/${image.id}`);
        statuses.push([who, hidden ? "hidden" : "shown", res.status]);
      }
    }

    expect(statuses).toEqual(
      images.flatMap((image) => {
        const hidden = isHidden(image);
        const status = hidden ? 404 : 200;
        return [
          ["player", hidden ? "hidden" : "shown", status],
          ["public", hidden ? "hidden" : "shown", status],
        ];
      }),
    );
  });

  it("gives an entity's notes, and the links in them, to authors alone", async () => {
    const world = `/v1/projects/${slug}`;
    const { key } = await module
      .get(ApiKeysService)
      .create(projectId, player.userId, {
        name: "mira-notes",
        permissions: "READ_WRITE",
      });
    const client = new TestMcpClient(app, `/v1/mcp/${slug}`, key);
    await client.initialize();
    const withKey = (path: string) =>
      request(app.getHttpServer())
        .get(path)
        .set("Authorization", `Bearer ${key}`);
    const readers: Record<string, (path: string) => request.Test> = {
      owner: (path) => as(owner, "get", `${world}${path}`),
      player: (path) => as(player, "get", `${world}${path}`),
      apiKey: (path) => withKey(`${world}${path}`),
      viewAs: (path) =>
        as(owner, "get", `${world}${path}`).set("Loreum-View-As", memberId),
      public: (path) => as(null, "get", `/v1/worlds/${slug}${path}`),
    };
    const backlinks = `/references/backlinks?targetModel=Entity&targetId=${velaId}`;

    const read: Record<string, unknown> = {};
    for (const [who, get] of Object.entries(readers)) {
      const own = await get("/entities/mate").expect(200);
      const other = await get("/entities/clerk").expect(200);
      const linked = await get(backlinks).expect(200);
      read[who] = {
        own: own.body.notes,
        other: other.body.notes,
        // Vela as the Clerk's text links to her; sections link to her too.
        linkedFromClerk: (
          linked.body as {
            source: { title: string };
            mentions: { field: string }[];
          }[]
        )
          .filter(({ source }) => source.title === "Clerk")
          .flatMap(({ mentions }) => mentions.map(({ field }) => field)),
      };
    }
    const tool = await client.rpc("tools/call", {
      name: "get_entity",
      arguments: { entitySlug: "mate" },
    });
    const refusals = [];
    for (const notes of ["Mine now.", null]) {
      const refused = await as(player, "patch", `${world}/entities/mate`).send({
        notes,
      });
      refusals.push([refused.status, refused.body.message]);
    }
    const stored = await prisma.entity.findFirstOrThrow({
      where: { projectId, slug: "mate" },
      select: { notes: true },
    });

    const nothing = { own: undefined, other: undefined, linkedFromClerk: [] };
    expect(read).toEqual({
      owner: {
        own: `${CANARY} obsidian own notes`,
        other: [
          `${CANARY} obsidian notes about [[Vela]]`,
          `![](image:${notesImageId})`,
          `<!-- ${MARKER} ${"clerknotes".padEnd(24, "0")} -->`,
        ].join("\n\n"),
        linkedFromClerk: ["notes"],
      },
      player: nothing,
      apiKey: nothing,
      viewAs: nothing,
      public: nothing,
    });
    expect(tool.text).not.toContain('"notes"');
    expect(refusals).toEqual([
      [403, "Players can't change notes; ask a GM in a comment"],
      [403, "Players can't change notes; ask a GM in a comment"],
    ]);
    expect(stored.notes).toBe(`${CANARY} obsidian own notes`);
  });

  it("counts on every map list only the pins the reader may see", async () => {
    const pinCounts = async (session: Session | null, path: string) => {
      const res = await as(session, "get", path).expect(200);
      return (res.body as { slug: string; pinCount: number }[]).map(
        ({ slug, pinCount }) => [slug, pinCount],
      );
    };

    expect({
      owner: await pinCounts(owner, `/v1/projects/${slug}/maps`),
      player: await pinCounts(player, `/v1/projects/${slug}/maps`),
      public: await pinCounts(null, `/v1/worlds/${slug}/maps`),
    }).toEqual({
      owner: [
        ["harbor-map", 4],
        ["zqxcanary-colony-map", 2],
        ["zqxcanary-hideout-map", 2],
      ],
      player: [["harbor-map", 2]],
      public: [["harbor-map", 2]],
    });
  });

  it("lists for the player and the public only the categories, custom types, and kinds a record they see uses", async () => {
    const names = async (session: Session | null, path: string) => {
      const res = await as(session, "get", path).expect(200);
      return (res.body as { name: string }[]).map(({ name }) => name);
    };
    const overview = await as(null, "get", `/v1/worlds/${slug}`).expect(200);
    const summary = await as(
      player,
      "get",
      `/v1/projects/${slug}/summary`,
    ).expect(200);

    expect({
      ownerCategories: await names(
        owner,
        `/v1/projects/${slug}/lore-categories`,
      ),
      playerCategories: await names(
        player,
        `/v1/projects/${slug}/lore-categories`,
      ),
      publicCategories: await names(null, `/v1/worlds/${slug}/lore-categories`),
      ownerTypes: await names(owner, `/v1/projects/${slug}/entity-types`),
      // Weapons has only a secret item, and the character sheet's Weapon
      // field links to it.
      playerTypes: await names(player, `/v1/projects/${slug}/entity-types`),
      publicTypes: (
        overview.body.types as { label: string; itemTypeSlug: string | null }[]
      )
        .filter((type) => type.itemTypeSlug !== null)
        .map((type) => type.label),
      playerTagCount: summary.body.counts.tags,
      ownerKinds: (
        await as(
          owner,
          "get",
          `/v1/projects/${slug}/entity-schemas/CHARACTER/kinds`,
        ).expect(200)
      ).body,
      playerKinds: (
        await as(
          player,
          "get",
          `/v1/projects/${slug}/entity-schemas/CHARACTER/kinds`,
        ).expect(200)
      ).body,
    }).toEqual({
      ownerKinds: ["Zqxcanary Traitor", "Sailor"],
      playerKinds: ["Sailor"],
      ownerCategories: ["Legends", "Zqxcanary Dossiers"],
      playerCategories: ["Legends"],
      publicCategories: ["Legends"],
      ownerTypes: ["Creatures", "Species", "Weapons", "Zqxcanary Relics"],
      // Species has a record that everyone may see, besides the secret one.
      playerTypes: ["Creatures", "Species", "Weapons"],
      publicTypes: ["Creatures", "Species"],
      playerTagCount: 0,
    });
  });

  it("answers the player for a custom type they don't see as for one that doesn't exist", async () => {
    const read = async (typeSlug: string) => {
      const res = await as(
        player,
        "get",
        `/v1/projects/${slug}/entity-types/${typeSlug}`,
      );
      return [res.status, res.body.message];
    };

    expect(await read("zqxcanary-relics")).toEqual(await read("no-such-type"));
    expect(await read("zqxcanary-relics")).toEqual([404, "Not found"]);
  });

  it("shows the player the open part of a shown quest without its secret giver", async () => {
    const quest = await as(
      player,
      "get",
      `/v1/projects/${slug}/quests/light-the-harbor`,
    ).expect(200);

    expect(quest.body).toEqual({
      id: expect.any(String),
      name: "Light the Harbor",
      slug: "light-the-harbor",
      summary: "Bring oil to [[Kael Storm]].",
      status: "PLANNED",
      giver: null,
      reward: "A lamp",
    });
  });

  it("names a species in lists only where the character's page does, and never a secret one", async () => {
    const schemaPath = `/v1/projects/${slug}/entity-schemas/CHARACTER`;
    const saved = (await as(owner, "get", schemaPath).expect(200))
      .body as FieldDefinition[];
    const readers: [string, Session | null, string][] = [
      ["public", null, `/v1/worlds/${slug}/entities`],
      ["player", player, `/v1/projects/${slug}/entities`],
    ];
    const seen = async () => {
      const found: string[] = [];
      for (const [who, session, path] of readers) {
        const list = (await as(session, "get", path).expect(200)).body as {
          slug: string;
          character: { species: string | null } | null;
        }[];
        for (const name of ["kael", "orlan"]) {
          const page = await as(session, "get", `${path}/${name}`).expect(200);
          const row = list.find((entity) => entity.slug === name)!;
          found.push(
            `${who} ${name}: ${row.character!.species}, ${page.body.character.species}`,
          );
        }
      }
      return found;
    };

    expect(await seen()).toEqual([
      "public kael: null, null",
      "public orlan: Marshfolk, Marshfolk",
      "player kael: null, null",
      "player orlan: Marshfolk, Marshfolk",
    ]);
    await as(owner, "put", schemaPath)
      .send({
        fieldSchema: saved.map((field) =>
          field.key === "species" ? { ...field, placement: "sheet" } : field,
        ),
        showSheetOnWiki: false,
      })
      .expect(200);
    try {
      expect(await seen()).toEqual([
        "public kael: null, null",
        "public orlan: null, null",
        "player kael: null, null",
        "player orlan: null, null",
      ]);
    } finally {
      await as(owner, "put", schemaPath)
        .send({ fieldSchema: saved, showSheetOnWiki: true })
        .expect(200);
    }
  });

  it("lists and counts on a species' page only the characters whose species the reader sees", async () => {
    const schemaPath = `/v1/projects/${slug}/entity-schemas/CHARACTER`;
    const saved = (await as(owner, "get", schemaPath).expect(200))
      .body as FieldDefinition[];
    const seen = async (session: Session | null, path: string) => {
      const list = (await as(session, "get", `${path}/species-characters`))
        .body as SpeciesCharacters;
      const page = await as(session, "get", path).expect(200);
      // The page has the first characters, or null for none.
      expect(page.body.speciesCharacters).toEqual(list.total ? list : null);
      return [list.total, ...list.characters.map(({ name }) => name)];
    };
    const everyone = async () => ({
      owner: await seen(owner, `/v1/projects/${slug}/entities/marshfolk`),
      player: await seen(player, `/v1/projects/${slug}/entities/marshfolk`),
      public: await seen(null, `/v1/worlds/${slug}/entities/marshfolk`),
    });
    const forOwner = [3, "Orlan", "Zqxcanary Later", "Zqxcanary Marsh Spy"];

    expect(await everyone()).toEqual({
      owner: forOwner,
      player: [2, "Early Name", "Orlan"],
      public: [2, "Early Name", "Orlan"],
    });
    // A secret species has no page to list them on.
    await as(
      player,
      "get",
      `/v1/projects/${slug}/entities/zqxcanary-kin/species-characters`,
    ).expect(404);
    await as(
      null,
      "get",
      `/v1/worlds/${slug}/entities/zqxcanary-kin/species-characters`,
    ).expect(404);

    await as(owner, "put", schemaPath)
      .send({
        fieldSchema: saved.map((field) =>
          field.key === "species" ? { ...field, placement: "sheet" } : field,
        ),
        showSheetOnWiki: false,
      })
      .expect(200);
    try {
      expect(await everyone()).toEqual({
        owner: forOwner,
        player: [0],
        public: [0],
      });
    } finally {
      await as(owner, "put", schemaPath)
        .send({ fieldSchema: saved, showSheetOnWiki: true })
        .expect(200);
    }
  });

  it("doesn't pass a secret linked record's values to the player's calculated sheet", async () => {
    const res = await as(player, "get", `/v1/projects/${slug}/entities/vela`);

    expect(res.status).toBe(200);
    expect(JSON.stringify(res.body)).not.toContain(String(SECRET_DAMAGE));
  });

  describe("answers a hidden record exactly as a missing one", () => {
    const pairs: [string, string, string][] = [
      ["entity", "/entities/zqxcanary-secret-one", "/entities/no-one-here"],
      ["lore article", "/lore/zqxcanary-lore", "/lore/no-lore-here"],
      ["quest", "/quests/zqxcanary-betrayal", "/quests/no-quest-here"],
      ["future other name", "/entities/zqxcanary-vader", "/entities/no-vader"],
      [
        "secret former name",
        "/entities/zqxcanary-shadow",
        "/entities/no-shadow",
      ],
      [
        "gallery",
        "/entities/zqxcanary-secret-one/images",
        "/entities/no-one-here/images",
      ],
    ];
    it.each(pairs)("for a %s", async (_kind, hiddenPath, missingPath) => {
      const world = `/v1/projects/${slug}`;
      const hidden = await as(player, "get", `${world}${hiddenPath}`);
      const missing = await as(player, "get", `${world}${missingPath}`);

      expect([hidden.status, hidden.body]).toEqual([
        missing.status,
        missing.body,
      ]);
      expect(hidden.status).toBe(404);
    });

    it("for a timeline event and a relationship by id", async () => {
      const world = `/v1/projects/${slug}`;
      const feast = await prisma.timelineEvent.findFirstOrThrow({
        where: { projectId, name: "Zqxcanary Feast" },
      });
      const bond = await prisma.relationship.findFirstOrThrow({
        where: { projectId, secret: true },
      });
      const answers = [];
      for (const path of [
        `/timeline/${feast.id}`,
        "/timeline/cmissingeventid0000000000",
        `/relationships/${bond.id}`,
        "/relationships/cmissingrelationship00000",
      ]) {
        const res = await as(player, "get", `${world}${path}`);
        answers.push([res.status, res.body]);
      }

      expect(answers).toEqual([
        [404, answers[1]![1]],
        [404, answers[1]![1]],
        [404, answers[1]![1]],
        [404, answers[1]![1]],
      ]);
    });

    it("for MCP get_entity", async () => {
      const { key } = await module
        .get(ApiKeysService)
        .create(projectId, player.userId, { name: "mira-oracle" });
      const client = new TestMcpClient(app, `/v1/mcp/${slug}`, key);
      await client.initialize();
      const call = async (entitySlug: string) =>
        (
          await client.rpc("tools/call", {
            name: "get_entity",
            arguments: { entitySlug },
          })
        ).message?.result;

      expect(await call("zqxcanary-secret-one")).toEqual(
        await call("no-one-here"),
      );
    });

    it("for a link the player writes", async () => {
      const send = (weapon: string) =>
        as(player, "patch", `/v1/projects/${slug}/entities/kael`).send({
          character: { customFields: { weapon } },
        });

      const hidden = await send("zqxcanary-blade");
      const missing = await send("no-blade-here");

      expect([
        hidden.status,
        hidden.body.message.replace("zqxcanary-blade", "X"),
      ]).toEqual([
        missing.status,
        missing.body.message.replace("no-blade-here", "X"),
      ]);
    });

    it("for a name the player gives their character", async () => {
      const rename = async (name: string) => {
        const res = await as(
          player,
          "patch",
          `/v1/projects/${slug}/entities/kael`,
        ).send({ name });
        return [res.status, res.body.message];
      };

      // A name a hidden record has is refused exactly as one a visible
      // record has; which record, or whether it is hidden, never shows.
      const hidden = await rename("Zqxcanary Secret One");
      const shown = await rename("Vela");

      expect(hidden).toEqual(shown);
      expect(hidden[0]).toBe(400);
    });
  });

  describe("while the world lets its players see the storyboard", () => {
    const setStoryboard = (playersSeeStoryboard: boolean) =>
      prisma.project.update({
        where: { id: projectId },
        data: { playersSeeStoryboard },
      });
    // The story's open text is for players now; its notes, drafts, secret
    // cast, and later scenes are not.
    const WORDS = [CANARY, MARKER];

    beforeAll(() => setStoryboard(true));
    afterAll(() => setStoryboard(false));

    it("shows a player the story without the canary through any workspace route", async () => {
      const readers: Record<string, (path: string) => request.Test> = {
        player: (path) => as(player, "get", path),
        "view-as": (path) =>
          as(owner, "get", path).set("Loreum-View-As", memberId),
      };
      for (const [who, get] of Object.entries(readers)) {
        for (const path of [
          "",
          "/works/zqxprep-saga",
          "/plotlines/zqxprep-arc",
        ]) {
          const res = await get(
            `/v1/projects/${slug}/storyboard/reader${path}`,
          ).expect(200);
          expect(res.text).toContain(PREP);
        }
        await sweep(who, workspaceRoutes(), get, WORDS, grantedAddresses);
      }

      expect(leaks).toEqual([]);
    }, 600_000);

    it("shows the player's AI connection the story without the canary through any read tool", async () => {
      const { key } = await module
        .get(ApiKeysService)
        .create(projectId, player.userId, { name: "mira-story" });
      const client = new TestMcpClient(app, `/v1/mcp/${slug}`, key);
      await client.initialize();
      const tools = (await client.listToolsFull()).filter(
        (tool) => tool.annotations?.readOnlyHint === true,
      );
      const scenes = await prisma.scene.findMany({
        where: { projectId },
        select: { id: true },
      });
      const sceneIds = scenes.map((scene) => scene.id);

      expect(tools.map((tool) => tool.name)).toEqual(
        expect.arrayContaining([
          "get_storyboard",
          "get_plotline",
          "get_work",
          "get_scene_manuscript",
        ]),
      );
      await callTools(client, tools, [...grantedAddresses, ...sceneIds], WORDS);
      for (const id of sceneIds) {
        const { text } = await client.rpc("tools/call", {
          name: "fetch",
          arguments: { id: `scene:${id}` },
        });
        record(`MCP fetch scene:${id}`, text, [id], WORDS);
      }

      expect(leaks).toEqual([]);
    }, 600_000);
  });
});
