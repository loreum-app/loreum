import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { INestApplication } from "@nestjs/common";
import type { TestingModule } from "@nestjs/testing";
import request from "supertest";
import { SEARCH_KINDS, type SearchKind } from "@loreum/types";
import { ApiKeysService } from "../api-keys/api-keys.service";
import type { PrismaService } from "../prisma/prisma.service";
import { SearchService } from "../search/search.service";
import {
  CANARY,
  HIDDEN_WORD,
  PREP,
  PRIVATE_WORD,
  REVEALED,
  createCanaryWorld,
  type CanaryWorld,
  type Session,
} from "../test/canary-world";
import { createAuthenticatedUser } from "../test/helpers";
import { PUBLIC_READER, Visibility } from "./visibility";

/* What search shows of the world of test/canary-world.ts. */

describe("Canary leak test: search (integration)", () => {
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
  let as: CanaryWorld["as"];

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
      as,
    } = world);
  }, 120_000);

  afterAll(() => world.close());

  interface Found {
    results: { name: string; excerpt: string | null }[];
    total: number;
    counts: Record<string, number>;
  }
  const NOTHING = { results: [], total: 0, counts: {} };
  type Search = (query: string, types?: SearchKind[]) => Promise<Found>;

  /** How each person who isn't an author searches the world. */
  async function readers(): Promise<Record<string, Search>> {
    const { key } = await module
      .get(ApiKeysService)
      .create(projectId, player.userId, { name: "mira-search" });
    const url = (query: string, types: SearchKind[] = []) =>
      `/v1/projects/${slug}/search?q=${encodeURIComponent(query)}&limit=100&types=${types.join()}`;
    const answer = async (req: request.Test) => {
      const { results, total, counts } = (await req.expect(200)).body as Found;
      return { results, total, counts };
    };
    const publicReader = await Visibility.load(
      prisma,
      projectId,
      PUBLIC_READER,
    );
    return {
      player: (q, types) => answer(as(player, "get", url(q, types))),
      otherPlayer: (q, types) => answer(as(otherPlayer, "get", url(q, types))),
      apiKey: (q, types) =>
        answer(
          request(app.getHttpServer())
            .get(url(q, types))
            .set("Authorization", `Bearer ${key}`),
        ),
      viewAs: (q, types) =>
        answer(as(owner, "get", url(q, types)).set("Loreum-View-As", memberId)),
      viewAsEarlier: (q, types) =>
        answer(
          as(owner, "get", url(q, types))
            .set("Loreum-View-As", memberId)
            .set("x-loreum-view-as-at", harvestId),
        ),
      public: (q, types) =>
        module.get(SearchService).search(projectId, { q, types }, publicReader),
    };
  }
  const asOwner: Search = async (q) =>
    (
      await as(
        owner,
        "get",
        `/v1/projects/${slug}/search?q=${encodeURIComponent(q)}&limit=100`,
      ).expect(200)
    ).body as Found;

  it("finds a hidden record of every kind for the author", async () => {
    const { counts } = await asOwner(CANARY);

    expect(Object.keys(counts).sort()).toEqual([
      "chapter",
      "character",
      "conversation",
      "era",
      "item",
      "location",
      "lore",
      "map",
      "note",
      "organization",
      "plot_point",
      "plot_structure",
      "quest",
      "relationship",
      "scene",
      "style_guide",
      "tag",
      "timeline",
    ]);
  });

  it("gives nobody else a result, a count, or a suggestion for a word that is only in hidden text", async () => {
    for (const [who, search] of Object.entries(await readers())) {
      for (const query of [
        CANARY,
        CANARY.slice(0, 7),
        "zqxcanery",
        `${CANARY} ${HIDDEN_WORD}`,
        "zqxcanary secret one",
        PRIVATE_WORD,
        ...(who === "public" ? [] : [PREP]),
      ]) {
        if (who === "otherPlayer" && query === PRIVATE_WORD) continue;
        expect(await search(query), `${who}: ${query}`).toEqual(NOTHING);
      }
    }
  });

  it("doesn't find a record by one open and one hidden word", async () => {
    // "harbor" is in Vela's summary and "betray" in her secrets field.
    const owners = await asOwner("harbor betray");
    const found: Record<string, number> = {};
    for (const [who, search] of Object.entries(await readers())) {
      found[who] = (await search("harbor betray")).total;
    }

    expect(owners.results.map((hit) => hit.name)).toEqual(["Vela"]);
    expect(found).toEqual({
      player: 0,
      otherPlayer: 0,
      apiKey: 0,
      viewAs: 0,
      viewAsEarlier: 0,
      public: 0,
    });
  });

  it("finds for each person exactly the revealed records they were told of", async () => {
    const found: Record<string, string[]> = {};
    for (const [who, search] of Object.entries(await readers())) {
      const { results, total } = await search(HIDDEN_WORD);
      expect(total, who).toBe(results.length);
      found[who] = results.map((hit) => hit.name).sort();
    }

    const { character, member, everyone, now } = REVEALED;
    const envoy = (word: string) => `${word} Envoy`;
    const told = [
      "Vela",
      "Zqxeveryone Errand",
      ...[character, everyone, member, now].map(envoy),
    ];
    expect(found).toEqual({
      player: told,
      otherPlayer: ["My own", "Zqxeveryone Errand", envoy(everyone)],
      apiKey: told,
      viewAs: told,
      viewAsEarlier: [
        "Zqxeveryone Errand",
        ...[character, everyone, member].map(envoy),
      ],
      // Not the scene, whose work does not publish its manuscript.
      public: ["Zqxprep Saga"],
    });
  });

  it("finds the secrets field of a character for its own player alone", async () => {
    const found: Record<string, number> = {};
    for (const [who, search] of Object.entries(await readers())) {
      found[who] = (await search("fears the sea")).total;
    }

    expect(found).toEqual({
      player: 1,
      otherPlayer: 0,
      apiKey: 1,
      viewAs: 1,
      viewAsEarlier: 1,
      public: 0,
    });
  });

  it("finds a private note for its writer alone, and a party note for every member", async () => {
    const own = await as(
      otherPlayer,
      "get",
      `/v1/projects/${slug}/search?q=${PRIVATE_WORD}`,
    ).expect(200);
    const party: Record<string, number> = { owner: 0 };
    party.owner = (await asOwner("lighthouse")).total;
    for (const [who, search] of Object.entries(await readers())) {
      party[who] = (await search("lighthouse")).total;
    }

    expect(own.body.total).toBe(1);
    expect((await asOwner(PRIVATE_WORD)).total).toBe(0);
    expect(party).toEqual({
      owner: 1,
      player: 1,
      otherPlayer: 1,
      apiKey: 1,
      viewAs: 1,
      viewAsEarlier: 1,
      public: 0,
    });
  });

  it("finds a record by the name it has at the story cutoff, and not by its later one", async () => {
    const search = (await readers()).player!;

    expect((await search("early name")).results[0]?.name).toBe("Early Name");
    expect(await search("zqxcanary later")).toEqual(NOTHING);
  });

  it("stops finding a record the moment it becomes secret", async () => {
    const search = (await readers()).player!;
    const dock = await prisma.entity.findFirstOrThrow({
      where: { projectId, name: "Saltmere Dock" },
    });
    const before = await search("saltmere dock");

    await as(owner, "patch", `/v1/projects/${slug}/entities/${dock.slug}`)
      .send({ secret: true })
      .expect(200);
    const after = await search("saltmere dock");
    await as(owner, "patch", `/v1/projects/${slug}/entities/${dock.slug}`)
      .send({ secret: false })
      .expect(200);

    expect(before.results[0]?.name).toBe("Saltmere Dock");
    expect(after).toEqual(NOTHING);
  });

  it("stops finding a record by its other name before other processes learn that it became secret", async () => {
    const search = (await readers()).player!;
    const { id } = await prisma.entity.findFirstOrThrow({
      where: { projectId, name: "Cove" },
    });
    await prisma.entityName.create({
      data: { entityId: id, name: "Whistling Bay", position: 0 },
    });
    const before = await search("whistling bay");

    // Written past the service, so the cached visibility isn't refreshed.
    await prisma.entity.update({ where: { id }, data: { secret: true } });
    const after = await search("whistling bay");
    await prisma.entity.update({ where: { id }, data: { secret: false } });
    await prisma.entityName.deleteMany({ where: { name: "Whistling Bay" } });

    expect(before.total).toBe(1);
    expect(after).toEqual(NOTHING);
  });

  it("never finds the storyboard for a player, even while it is newer than the cached visibility", async () => {
    const everyone = await readers();
    const players = Object.entries(everyone).filter(
      ([who]) => who !== "public",
    );
    // Loads and caches what each of them may see.
    for (const [, search] of players) await search("harbor");
    const word = "quicksilver";
    const work = await prisma.work.create({
      data: {
        projectId,
        title: `${word} work`,
        slug: word,
        synopsis: word,
        chronologicalOrder: 5,
        releaseOrder: 5,
      },
    });
    const chapter = await prisma.chapter.create({
      data: {
        projectId,
        workId: work.id,
        title: `${word} chapter`,
        sequenceNumber: 1,
      },
    });
    await prisma.scene.create({
      data: {
        projectId,
        chapterId: chapter.id,
        sequenceNumber: 1,
        title: `${word} scene`,
        content: word,
      },
    });
    const plotline = await prisma.plotline.create({
      data: { projectId, name: `${word} arc`, slug: word, description: word },
    });
    await prisma.plotPoint.create({
      data: {
        projectId,
        plotlineId: plotline.id,
        sequenceNumber: 1,
        title: `${word} beat`,
        description: word,
      },
    });

    const found: Record<string, Found> = {};
    for (const [who, search] of players) found[who] = await search(word);
    const owners = await asOwner(word);
    await prisma.work.delete({ where: { id: work.id } });
    await prisma.plotline.delete({ where: { id: plotline.id } });

    expect(owners.total).toBe(5);
    expect(found).toEqual(
      Object.fromEntries(players.map(([who]) => [who, NOTHING])),
    );
  });

  it("lists and counts no hidden record when nothing is typed, even one hidden since the visibility was cached", async () => {
    const everyone = await readers();
    const lists = async (search: Search) =>
      Object.fromEntries(
        await Promise.all(
          [[], ...SEARCH_KINDS.map((kind) => [kind])].map(
            async (types: SearchKind[]) =>
              [types.join() || "every kind", await search("", types)] as const,
          ),
        ),
      );
    // Loads and caches what each of them may see.
    const before: Record<string, Awaited<ReturnType<typeof lists>>> = {};
    for (const [who, search] of Object.entries(everyone)) {
      before[who] = await lists(search);
    }

    // Written past the services, so the cached visibility isn't refreshed.
    const word = "Quicksilver";
    const [entity, lore, event, quest] = await Promise.all([
      prisma.entity.create({
        data: {
          projectId,
          type: "LOCATION",
          name: `${word} place`,
          slug: "quicksilver-place",
          secret: true,
        },
      }),
      prisma.loreArticle.create({
        data: {
          projectId,
          title: `${word} article`,
          slug: "quicksilver-article",
          content: word,
          secret: true,
        },
      }),
      prisma.timelineEvent.create({
        data: {
          projectId,
          name: `${word} event`,
          date: "0001-01-01",
          sortOrder: 0,
          secret: true,
        },
      }),
      prisma.quest.create({
        data: { projectId, name: `${word} quest`, slug: "quicksilver-quest" },
      }),
    ]);
    const conversation = await prisma.conversation.create({
      data: { projectId, name: `${word} talk`, slug: "quicksilver-talk" },
    });
    const work = await prisma.work.create({
      data: {
        projectId,
        title: `${word} work`,
        slug: "quicksilver-work",
        chronologicalOrder: 6,
        releaseOrder: 6,
      },
    });
    const chapter = await prisma.chapter.create({
      data: {
        projectId,
        workId: work.id,
        title: `${word} chapter`,
        sequenceNumber: 1,
      },
    });
    // The public reads the storyboard, so its reader isn't given this one.
    const players = Object.entries(everyone).filter(
      ([who]) => who !== "public",
    );
    const forPublic = await lists(everyone.public!);
    await prisma.scene.create({
      data: {
        projectId,
        chapterId: chapter.id,
        sequenceNumber: 1,
        title: `${word} scene`,
        content: word,
      },
    });
    const after: typeof before = { public: forPublic };
    for (const [who, search] of players) after[who] = await lists(search);
    const { results } = await asOwner("");

    await prisma.work.delete({ where: { id: work.id } });
    await prisma.conversation.delete({ where: { id: conversation.id } });
    await prisma.quest.delete({ where: { id: quest.id } });
    await prisma.timelineEvent.delete({ where: { id: event.id } });
    await prisma.loreArticle.delete({ where: { id: lore.id } });
    await prisma.entity.delete({ where: { id: entity.id } });

    expect(
      results.map(({ name }) => name).filter((name) => name.includes(word)),
    ).toHaveLength(6);
    expect(after).toEqual(before);
    for (const [who, found] of Object.entries(before)) {
      expect(JSON.stringify(found), who).not.toContain(CANARY);
    }
  });

  it("answers someone outside the world as if it didn't exist", async () => {
    const stranger = await createAuthenticatedUser(prisma, module, {
      email: "stranger@example.com",
    });

    const res = await request(app.getHttpServer())
      .get(`/v1/projects/${slug}/search?q=vela`)
      .set("Cookie", stranger.cookie);

    expect(res.status).toBe(404);
  });
});
