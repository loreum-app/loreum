import {
  afterAll,
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
} from "vitest";
import { INestApplication } from "@nestjs/common";
import { TestingModule } from "@nestjs/testing";
import request from "supertest";
import { ApiKeysService } from "../api-keys/api-keys.service";
import { PrismaService } from "../prisma/prisma.service";
import {
  cleanDatabase,
  createAuthenticatedUser,
  createTestApp,
} from "../test/helpers";
import { TestMcpClient } from "../test/mcp-client";

/*
 * A player's history lists only the entries they made. A person who was an
 * Author/GM made entries about lore categories, custom types, tags, and map
 * layers, and keeps those entries when they become a player. The names of
 * such sets can describe the hidden records in them, so the history must not
 * give them to the player, however they read it.
 */

type Session = { cookie: string; csrfToken: string; userId: string };

const PNG = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAMAAAACCAIAAAASFvFNAAAAFElEQVR4nGM8ISfHAAZMEIqBgQEAEy4BCM4gtFgAAAAASUVORK5CYII=",
  "base64",
);
/** In every name the former author gave a set or a record now hidden. */
const MARK = "zqset";

describe("A former author's history as a player (integration)", () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let module: TestingModule;
  let owner: Session;
  let mira: Session;
  let slug: string;
  let projectId: string;
  let memberId: string;

  const as = (
    session: Session,
    method: "get" | "post" | "patch" | "put" | "delete",
    path: string,
  ) =>
    request(app.getHttpServer())
      [method](path)
      .set("Cookie", session.cookie)
      .set("x-csrf-token", session.csrfToken);
  const world = (path: string) => `/v1/projects/${slug}${path}`;

  beforeAll(async () => {
    ({ app, prisma, module } = await createTestApp());
  });

  afterAll(async () => {
    await app.close();
  });

  afterEach(() => {
    delete process.env.COLLABORATION_ENABLED;
  });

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
    mira = await signIn("mira@example.com");
    const created = await as(owner, "post", "/v1/projects")
      .send({ name: "Saltmere" })
      .expect(201);
    slug = created.body.slug;
    projectId = created.body.id;
    const member = await prisma.worldMember.create({
      data: {
        projectId,
        userId: mira.userId,
        role: "AUTHOR",
        canConnectAi: true,
      },
    });
    memberId = member.id;

    // What Mira writes while she is an Author/GM.
    const write = async (
      method: "post" | "patch" | "put" | "delete",
      path: string,
      body: object = {},
    ) => {
      const res = await as(mira, method, world(path)).send(body);
      if (res.status >= 300) {
        throw new Error(`${method} ${path}: ${res.status} ${res.text}`);
      }
      return res;
    };
    const kael = await write("post", "/entities", {
      type: "CHARACTER",
      name: "Kael",
    });
    // A category that holds only a secret article.
    await write("post", "/lore", {
      title: "Zqset Lore",
      content: "zqset lore words",
      secret: true,
      category: "Zqset Dossiers",
    });
    // A category made, renamed, and deleted.
    const emptied = await write("post", "/lore-categories", {
      name: "Zqset Emptied",
    });
    await write("patch", `/lore-categories/${emptied.body.id}`, {
      name: "Zqset Renamed",
    });
    await write("delete", `/lore-categories/${emptied.body.id}`);
    // A custom type that holds only a secret item, then renamed.
    const relics = await write("post", "/entity-types", {
      name: "Zqset Relics",
    });
    await write("post", "/entities", {
      type: "ITEM",
      name: "Zqset Crown",
      secret: true,
      item: { itemTypeId: relics.body.id },
    });
    await write("patch", "/entity-types/zqset-relics", {
      name: "Zqset Reliquary",
    });
    // A tag only a secret record uses.
    await write("post", "/entities", {
      type: "CHARACTER",
      name: "Zqset Spy",
      secret: true,
      tags: ["zqset-tag"],
    });
    // A record everyone saw when it was written, and its category.
    await write("post", "/entities", {
      type: "CHARACTER",
      name: "Zqset Lantern",
      summary: "zqset lantern summary",
    });
    await write("post", "/lore", {
      title: "Zqset Chronicle",
      content: "zqset chronicle words",
      category: "Zqset Annals",
    });
    // Map layers: one kept, with a secret place on it, and one deleted.
    const image = await as(mira, "post", world("/images"))
      .attach("file", PNG, { filename: "m.png", contentType: "image/png" })
      .expect(201);
    const map = await prisma.map.create({
      data: {
        projectId,
        name: "Harbor Map",
        slug: "harbor-map",
        imageId: image.body.id,
        width: 3,
        height: 2,
      },
    });
    await write("post", "/entities", {
      type: "LOCATION",
      name: "Zqset Hideout",
      secret: true,
    });
    const layers = await write("post", `/maps/${map.slug}/layers`, {
      name: "Zqset Layer",
    });
    const layerId = (layers.body as { id: string; name: string }[]).find(
      (layer) => layer.name === "Zqset Layer",
    )!.id;
    await write("put", `/maps/${map.slug}/pins/zqset-hideout`, {
      x: 0.3,
      y: 0.3,
      layerId,
    });
    const gone = await write("post", `/maps/${map.slug}/layers`, {
      name: "Zqset Gone",
    });
    await write(
      "delete",
      `/maps/${map.slug}/layers/${
        (gone.body as { id: string; name: string }[]).find(
          (layer) => layer.name === "Zqset Gone",
        )!.id
      }`,
    );

    // The owner hides what everyone saw, and Mira becomes a player.
    await as(owner, "patch", world("/entities/zqset-lantern"))
      .send({ secret: true })
      .expect(200);
    await as(owner, "patch", world("/lore/zqset-chronicle"))
      .send({ secret: true })
      .expect(200);
    await prisma.worldMember.update({
      where: { id: memberId },
      data: { role: "PLAYER" },
    });
    await prisma.characterAssignment.create({
      data: { projectId, entityId: kael.body.id, memberId },
    });
  });

  const FILTERS = [
    "",
    ...[
      "LoreCategory",
      "LoreCategoryOrder",
      "ItemType",
      "Tag",
      "MapLayer",
      "Map",
      "Entity",
      "LoreArticle",
    ].map((model) => `&targetModel=${model}`),
  ];

  /** Every history read a reader has, as the texts of the answers. */
  async function historyRead(
    who: string,
    get: (path: string) => request.Test,
    withUndoPreview: boolean,
  ): Promise<{ texts: [string, string][]; listed: string[] }> {
    const texts: [string, string][] = [];
    const listed: string[] = [];
    for (const filter of FILTERS) {
      const path = world(`/history?limit=200${filter}`);
      const res = await get(path).expect(200);
      texts.push([`${who} GET ${path}`, res.text]);
      if (filter !== "") continue;
      const entries = res.body.entries as {
        id: string;
        targetModel: string;
        operation: string;
        summary?: string;
      }[];
      for (const entry of entries) {
        listed.push(
          `${entry.targetModel} ${entry.operation}: ${entry.summary ?? ""}`,
        );
        const one = await get(world(`/history/${entry.id}`));
        texts.push([`${who} GET /history/:id (${one.status})`, one.text]);
        if (withUndoPreview) {
          const preview = await get(world(`/history/${entry.id}/undo`));
          texts.push([
            `${who} GET /history/:id/undo (${preview.status})`,
            preview.text,
          ]);
        }
      }
    }
    return { texts, listed };
  }

  const leaksIn = (texts: [string, string][]) =>
    texts.flatMap(([from, text]) => {
      const at = text.toLowerCase().indexOf(MARK);
      return at < 0
        ? []
        : [`${from}: …${text.slice(Math.max(0, at - 80), at + 60)}…`];
    });

  it("names no set of hidden records and no record hidden since, however the player reads it", async () => {
    const { key } = await module
      .get(ApiKeysService)
      .create(projectId, mira.userId, { name: "mira-rest" });
    const client = new TestMcpClient(app, `/v1/mcp/${slug}`, key);
    await client.initialize();

    const own = await historyRead(
      "player",
      (path) => as(mira, "get", path),
      true,
    );
    const viewAs = await historyRead(
      "view-as",
      (path) => as(owner, "get", path).set("Loreum-View-As", memberId),
      false,
    );
    const apiKey = await historyRead(
      "api key",
      (path) =>
        request(app.getHttpServer())
          .get(path)
          .set("Authorization", `Bearer ${key}`),
      false,
    );
    const viaMcp: [string, string][] = [];
    for (const targetModel of [
      undefined,
      "LoreCategory",
      "ItemType",
      "Tag",
      "MapLayer",
      "Entity",
      "LoreArticle",
    ]) {
      const { ok, text } = await client.call("list_history", {
        limit: 200,
        ...(targetModel && { targetModel }),
      });
      expect(ok).toBe(true);
      viaMcp.push([`MCP list_history ${targetModel ?? ""}`, text]);
    }

    // Newest first. Her entries about records hidden from her are left out,
    // and the rest say what kind of record changed without its name.
    const listed = [
      ...Array.from({ length: 4 }, () => "Map UPDATE: Updated the map"),
      "LoreCategory CREATE: Created the lore category",
      "Tag CREATE: Created the tag",
      "ItemType UPDATE: Updated the entity type",
      "ItemType CREATE: Created the entity type",
      "LoreCategory DELETE: Deleted the lore category",
      "LoreCategory UPDATE: Updated the lore category",
      "LoreCategory CREATE: Created the lore category",
      "LoreCategory CREATE: Created the lore category",
      "Entity CREATE: Created entity Kael",
    ];
    expect(own.listed).toEqual(listed);
    expect(viewAs.listed).toEqual(listed);
    expect(apiKey.listed).toEqual(listed);
    expect(
      leaksIn([...own.texts, ...viewAs.texts, ...apiKey.texts, ...viaMcp]),
    ).toEqual([]);
  }, 120_000);
});
