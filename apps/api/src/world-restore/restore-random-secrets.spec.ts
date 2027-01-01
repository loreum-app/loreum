import type { INestApplication } from "@nestjs/common";
import type { TestingModule } from "@nestjs/testing";
import type { WorldRestore } from "@loreum/types";
import request from "supertest";
import {
  afterAll,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest";
import { PrismaService } from "../prisma/prisma.service";
import {
  cleanDatabase,
  createAuthenticatedUser,
  createTestApp,
} from "../test/helpers";
import { differences, type StoredWorld } from "../test/history-coverage";
import { InMemoryImageStorage } from "../test/in-memory-image-storage";
import { clientId, questWorld, type QuestWorld } from "../test/quest-world";
import {
  agentOf,
  randomChanges,
  randomFrom,
  storedWorlds,
} from "../test/random-changes";
import { restoresOf } from "../test/restores";
import type { Member } from "../test/world-members";

/** Each seed is a world of its own. */
const SEEDS = [1, 2, 3];
const STEPS = 105;
/** How many restores each world has, each of them undone or not. */
const RESTORES = 6;

const FLAGS = [
  "QUESTS_ENABLED",
  "COLLABORATION_ENABLED",
  "SECRET_SECTIONS_ENABLED",
  "MAP_LAYERS_ENABLED",
  "WORLD_RESTORE_ENABLED",
];

/** A moment between two changes. */
interface Moment {
  step: string;
  rows: StoredWorld;
  /** The first change after it. */
  before: string;
}

const tableOf = (place: string) => place.split(" ")[0]!;

/*
 * Random changes with secrets, people who know them, and a second world that
 * takes ids this one gave up. The restores go through the routes and the queue.
 */
describe("A world with secrets restored to random moments (integration)", () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let module: TestingModule;
  let world: QuestWorld;
  const { settled, confirm } = restoresOf((...args) => world.call(...args));

  beforeAll(async () => {
    for (const flag of FLAGS) vi.stubEnv(flag, "true");
    ({ app, prisma, module } = await createTestApp({
      imageStorage: new InMemoryImageStorage(),
    }));
  });

  afterAll(async () => {
    vi.unstubAllEnvs();
    await cleanDatabase(prisma);
    await app.close();
  });

  beforeEach(async () => {
    await cleanDatabase(prisma);
    lastSecret.clear();
    world = await questWorld(app, prisma, module);
  });

  /** The changes of the other random worlds, and those that need secrets. */
  async function secretChanges(random: () => number) {
    const agent = await agentOf(app, module, world);
    const setting = { app, prisma, module, world, agent };
    const base = randomChanges(setting, random);
    const { pick, fresh, save, entity, article } = base;
    const players = [
      await world.join("PLAYER", "Vela"),
      await world.join("PLAYER", "Tess"),
    ];
    const where = { projectId: world.projectId };
    const orderBy = { id: "asc" } as const;
    let sections = 0;
    const share = async (kind: string, id: string) => {
      const who = [
        { audience: "ALL_PLAYERS" },
        { audience: "MEMBER", member: { id: pick(players)!.memberId } },
      ];
      const character = await entity("CHARACTER");
      return save("patch", `/knowledge/${kind}/${id}`, {
        set: [
          character && random() < 0.4
            ? { audience: "CHARACTER", character: { id: character.id } }
            : pick(who),
        ],
      });
    };
    const own: Record<string, () => Promise<boolean>> = {
      "a secret character": () =>
        save("post", "/entities", {
          type: "CHARACTER",
          name: fresh("Hidden"),
          summary: `${fresh("Hush")}.`,
          secret: true,
        }),
      "a secret article": () =>
        save("post", "/lore", {
          title: fresh("Plan"),
          content: `${fresh("Hush")}.`,
          secret: true,
        }),
      "an article with a secret section": () => {
        const id = clientId(`section${++sections}x`);
        return save("post", "/lore", {
          title: fresh("Tides"),
          content: `Open.\n\n<!-- loreum:section ${id} -->\n\nLater.`,
          sections: [{ id, field: "content", body: `${fresh("Hush")}.` }],
        });
      },
      "a shared record": async () => {
        const one = await entity();
        return !!one && share("entity", one.id);
      },
      "a shared article": async () => {
        const one = await article();
        return !!one && share("lore", one.id);
      },
      "a shared section": async () => {
        const one = pick(await prisma.textSection.findMany({ where, orderBy }));
        return !!one && share("section", one.id);
      },
      "other words in a section": async () => {
        const one = pick(await prisma.textSection.findMany({ where, orderBy }));
        const owner = one?.loreArticleId
          ? await prisma.loreArticle.findUnique({
              where: { id: one.loreArticleId },
            })
          : null;
        return (
          !!owner &&
          save("patch", `/lore/${owner.slug}`, {
            content: owner.content,
            sections: [
              { id: one!.id, field: "content", body: `${fresh("Hush")}.` },
            ],
          })
        );
      },
      "a removed section": async () => {
        const one = pick(await prisma.textSection.findMany({ where, orderBy }));
        const owner = one?.loreArticleId
          ? await prisma.loreArticle.findUnique({
              where: { id: one.loreArticleId },
            })
          : null;
        return (
          !!owner && save("patch", `/lore/${owner.slug}`, { content: "Open." })
        );
      },
      "a record made secret": async () => {
        const one = await entity();
        return (
          !!one &&
          save("patch", `/knowledge/entity/${one.id}`, { secret: true })
        );
      },
      "a secret in the open": async () => {
        const one = pick(
          await prisma.entity.findMany({
            where: { ...where, secret: true },
            orderBy,
          }),
        );
        return (
          !!one &&
          save("patch", `/knowledge/entity/${one.id}`, { secret: false })
        );
      },
      "a secret other name": async () => {
        const one = await entity("CHARACTER");
        return (
          !!one &&
          save("patch", `/entities/${one.slug}`, {
            names: [{ name: fresh("Hush"), secret: true }],
          })
        );
      },
      "a player's character": async () => {
        const one = await entity("CHARACTER");
        return (
          !!one &&
          save("put", `/members/${pick(players)!.memberId}/characters`, {
            entityIds: [one.id],
          })
        );
      },
      "a new player for one who left": async () => {
        const place = Math.floor(random() * players.length);
        await save("delete", `/members/${players[place]!.memberId}`);
        players[place] = await world.join(
          "PLAYER",
          fresh("Player").replace(" ", ""),
        );
        return true;
      },
    };
    return { kinds: { ...base.kinds, ...own }, own, pick, players };
  }

  /** Every word made for a secret that somebody can read. */
  async function readableTo(player: Member): Promise<Set<string>> {
    const found = new Set<string>();
    const read = async (path: string) => {
      const { status, text, body } = await world.as(player, "get", path);
      if (status !== 200) return [];
      for (const [word] of text.matchAll(/Hush \d+|Hidden \d+|Plan \d+/g)) {
        found.add(word);
      }
      return (Array.isArray(body) ? body : (body.items ?? [])) as {
        slug: string;
      }[];
    };
    for (const kind of ["entities", "lore"]) {
      for (const { slug } of await read(`/${kind}?limit=100`)) {
        await read(`/${kind}/${slug}`);
      }
    }
    return found;
  }

  /**
   * The words made for secrets that are in the open, those that are not, and
   * the names that open texts link to. An author can link to a secret record
   * in an open text, and readers then read its name there.
   */
  function wordsOf(rows: StoredWorld) {
    const open = new Set<string>();
    const secret = new Set<string>();
    const linked = new Set<string>();
    const secretIds = new Set(
      [...rows.values()].filter((row) => row?.secret).map((row) => row?.id),
    );
    for (const [place, row] of rows) {
      if (tableOf(place) === "projects") continue;
      const isSecret =
        row?.secret === true ||
        tableOf(place) === "text_sections" ||
        secretIds.has(row?.entityId);
      const text = JSON.stringify(row);
      for (const [word] of text.matchAll(/Hush \d+|Hidden \d+|Plan \d+/g)) {
        (isSecret ? secret : open).add(word);
        if (!isSecret && text.includes(`[[${word}]]`)) linked.add(word);
      }
    }
    return { open, secret, linked };
  }

  /** For each row, whether it was secret when it was last there. */
  const lastSecret = new Map<string, boolean>();
  async function storedNow(): Promise<StoredWorld> {
    const rows = await storedWorlds(prisma);
    for (const [place, row] of rows)
      lastSecret.set(place, row?.secret === true);
    return rows;
  }

  const without = (rows: StoredWorld, table: string): StoredWorld =>
    new Map([...rows].filter(([place]) => tableOf(place) !== table));

  /** What a restore must leave: the rows of the moment, as secret as last. */
  function expected(then: StoredWorld): StoredWorld {
    return new Map(
      [...without(then, "knowledge_grants")].map(([place, row]) => [
        place,
        lastSecret.get(place) ? { ...row, secret: true } : row,
      ]),
    );
  }

  const grantsIn = (rows: StoredWorld) =>
    [...rows].filter(([place]) => tableOf(place) === "knowledge_grants");

  async function preview(beforeEntryId: string): Promise<WorldRestore> {
    // The daily limits have tests of their own.
    await prisma.worldRestore.updateMany({
      data: { createdAt: new Date("2020-01-01") },
    });
    const { status, body } = await world.call("post", "/restores", {
      beforeEntryId,
    });
    expect({ status, message: body.message }).toMatchObject({
      status: 201,
      message: null,
    });
    const ready = await settled(body.id as string);
    expect(ready).toMatchObject({ status: "ready", message: null });
    expect(ready.preview!.unexplained).toEqual([]);
    return ready;
  }

  /** Restores the world, with the earlier text wherever the author is asked. */
  async function restore(ready: WorldRestore): Promise<string[]> {
    const { exposures } = ready.preview!;
    let chosen = ready;
    if (exposures.length) {
      await world
        .call("patch", `/restores/${ready.id}`, {
          texts: Object.fromEntries(
            exposures.map(({ key }) => [key, "restore"]),
          ),
        })
        .expect(200);
      chosen = await settled(ready.id);
    }
    const done = await confirm(chosen);
    expect(done).toMatchObject({ status: "done", message: null });
    return exposures.flatMap(({ passages }) => passages);
  }

  /** Restores the world to a moment and compares everything there is. */
  async function check(
    moment: { rows: StoredWorld; before: string },
    players: Member[],
    label: string,
  ) {
    const now = await storedNow();
    const read = await Promise.all(players.map(readableTo));
    const shown = await restore(await preview(moment.before));
    const wanted = expected(moment.rows);
    const after = await storedNow();

    expect(
      differences(wanted, without(after, "knowledge_grants")),
      label,
    ).toEqual([]);

    // Nothing is shared by a restore, except with a character who returns.
    const returned = new Set(
      [...after.keys()].filter(
        (place) => tableOf(place) === "entities" && !now.has(place),
      ),
    );
    const isReturned = (id: unknown) =>
      [...returned].some((place) => place.endsWith(String(id)));
    expect(
      grantsIn(after).filter(
        ([place, grant]) =>
          !now.has(place) &&
          !(grant?.characterId && isReturned(grant.characterId)),
      ),
      label,
    ).toEqual([]);

    // Players can read words that they couldn't only when these were in the
    // open then and are no secret now, when an open text linked to them then,
    // or when the author was asked.
    const were = wordsOf(moment.rows);
    const are = wordsOf(now);
    for (const [index, player] of players.entries()) {
      const learned = [...(await readableTo(player))].filter(
        (word) =>
          !read[index]!.has(word) &&
          !(were.open.has(word) && !are.secret.has(word)) &&
          !were.linked.has(word) &&
          !shown.some((passage) => passage.includes(word)),
      );
      expect(learned, `${label}, player ${index}`).toEqual([]);
    }
    return { now, after };
  }

  /** A world of somebody else, which takes ids that this one gave up. */
  async function otherWorld() {
    const { cookie, csrfToken } = await createAuthenticatedUser(
      prisma,
      module,
      { email: "other@example.com" },
    );
    const send = (method: "post" | "patch", path: string, body: object) =>
      request(app.getHttpServer())
        [method](`/v1/projects${path}`)
        .set("Cookie", cookie)
        .set("x-csrf-token", csrfToken)
        .send(body);
    const { body } = await send("post", "", {
      name: "Elsewhere",
      kind: "TABLETOP",
    }).expect(201);
    const { id, slug } = body as { id: string; slug: string };
    await send("post", `/${slug}/conversations`, { name: "Theirs" }).expect(
      201,
    );
    const lines = (change: object) =>
      send("patch", `/${slug}/conversations/theirs/lines`, change).expect(200);
    return {
      id,
      take: (lineId: string) =>
        lines({ lines: [{ id: lineId, kind: "LINE", text: "Theirs." }] }),
      giveUp: (lineId: string) => lines({ deleteLineIds: [lineId] }),
    };
  }

  const everMade = new Set<string>();
  const met = { taken: 0, undone: 0 };

  it.each(SEEDS)(
    "has every row it had then, and shares nothing, for seed %i",
    async (seed) => {
      const random = randomFrom(seed);
      const other = await otherWorld();
      const { kinds, pick, players } = await secretChanges(random);
      const names = Object.keys(kinds);
      const moments: Moment[] = [];
      const where = { projectId: world.projectId };
      const newest = async () =>
        (
          await prisma.ledgerEntry.findFirstOrThrow({
            where,
            orderBy: { sequence: "desc" },
            omit: { sequence: false },
          })
        ).sequence;

      for (let step = 0; step < STEPS; step++) {
        // The first steps make something of each kind that others need.
        const kind = step < names.length ? names[step]! : pick(names)!;
        const rows = await storedNow();
        const last = await newest();
        if (await kinds[kind]!()) everMade.add(kind);
        const first = await prisma.ledgerEntry.findFirst({
          where: { ...where, sequence: { gt: last } },
          orderBy: { sequence: "asc" },
        });
        if (first) {
          moments.push({ step: `${step} (${kind})`, rows, before: first.id });
        }
      }

      for (let round = 0; round < RESTORES; round++) {
        const now = await storedNow();
        const goneSince = ({ rows }: Moment) =>
          [...rows]
            .filter(
              ([place]) =>
                tableOf(place) === "conversation_lines" && !now.has(place),
            )
            .map(([, row]) => String(row?.id));
        // The first one brings lines back, when any were deleted.
        const withGone = moments.filter((each) => goneSince(each).length);
        const moment = (round === 0 && pick(withGone)) || pick(moments)!;
        const label = `seed ${seed}, before step ${moment.step}`;
        const gone = goneSince(moment);
        if (gone.length) {
          met.taken++;
          const id = pick(gone)!;
          await other.take(id);
          const both = await storedNow();
          const refused = await preview(moment.before);
          expect(refused.preview!.taken, label).toHaveLength(1);
          await world
            .call("post", `/restores/${refused.id}/apply`, {
              seen: refused.preview!.seen,
            })
            .expect((res) => expect([400, 409]).toContain(res.status));
          await world.call("delete", `/restores/${refused.id}`);
          expect(differences(both, await storedNow())).toEqual([]);
          await other.giveUp(id);
        }

        const { now: before } = await check(moment, players, label);
        if (round % 3 === 2) continue;

        met.undone++;
        const { restoreId } = await prisma.ledgerEntry.findFirstOrThrow({
          where: { ...where, restoreId: { not: null } },
          orderBy: { sequence: "desc" },
          select: { restoreId: true },
        });
        const start = await prisma.ledgerEntry.findFirstOrThrow({
          where: { restoreId },
          orderBy: { sequence: "asc" },
        });
        await check(
          { rows: before, before: start.id },
          players,
          `${label}, undone`,
        );
      }
    },
    280_000,
  );

  it("had every change to a secret, taken ids, and undone restores", async () => {
    const { own } = await secretChanges(randomFrom(0));
    expect([...everMade]).toEqual(expect.arrayContaining(Object.keys(own)));
    expect(met.taken).toBeGreaterThan(0);
    expect(met.undone).toBeGreaterThan(0);
  });
});
