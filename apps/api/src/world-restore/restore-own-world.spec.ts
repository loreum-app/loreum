import type { INestApplication } from "@nestjs/common";
import type { TestingModule } from "@nestjs/testing";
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
import { latestChange, restoresOf } from "../test/restores";
import { clientId, questWorld, type QuestWorld } from "../test/quest-world";

const FLAGS = [
  "QUESTS_ENABLED",
  "COLLABORATION_ENABLED",
  "SECRET_SECTIONS_ENABLED",
  "WORLD_RESTORE_ENABLED",
];
const ID = clientId("shared");
const FROM = clientId("from");
const TO = clientId("to");
const marker = `<!-- loreum:section ${ID} -->`;

type Call = (
  method: "get" | "post" | "patch" | "delete",
  path: string,
  body?: object,
) => request.Test;

/** One kind of row whose id a client chooses. */
interface Kind {
  name: string;
  /** The record it is part of, as the preview names it. */
  record: string;
  /** Makes the record without the row. */
  prepare: (call: Call) => Promise<unknown>;
  add: (call: Call, words: string) => Promise<unknown>;
  remove: (call: Call) => Promise<unknown>;
}

const card = (id: string, title = id) => ({ id, kind: "CHOICE", title });
const flow = (call: Call, change: object) =>
  call("patch", "/quests/relay/flow", change).expect(200);
const lines = (call: Call, change: object) =>
  call("patch", "/conversations/parley/lines", change).expect(200);

const KINDS: Kind[] = [
  {
    name: "card",
    record: "Relay",
    prepare: async (call) => call("post", "/quests", { name: "Relay" }),
    add: (call, words) => flow(call, { nodes: [card(ID, words)] }),
    remove: (call) => flow(call, { deleteNodeIds: [ID] }),
  },
  {
    name: "path",
    record: "Relay",
    prepare: async (call) => {
      await call("post", "/quests", { name: "Relay" }).expect(201);
      // Their cards have ids of their own.
      const { body } = await call("get", "/conversations").expect(200);
      const own = (body as unknown[]).length ? "their" : "our";
      await flow(call, {
        nodes: [card(clientId(own + FROM)), card(clientId(own + TO))],
      });
    },
    add: async (call, words) => {
      const { body } = await call("get", "/quests/relay").expect(200);
      const [from, to] = (body.nodes as { id: string }[]).map(({ id }) => id);
      await flow(call, {
        paths: [{ id: ID, fromNodeId: from, toNodeId: to, label: words }],
      });
    },
    remove: (call) => flow(call, { deletePathIds: [ID] }),
  },
  {
    name: "conversation line",
    record: "Parley",
    prepare: async (call) => call("post", "/conversations", { name: "Parley" }),
    add: (call, words) =>
      lines(call, { lines: [{ id: ID, kind: "LINE", text: words }] }),
    remove: (call) => lines(call, { deleteLineIds: [ID] }),
  },
  {
    name: "secret section",
    record: "Tides",
    prepare: async (call) =>
      call("post", "/lore", { title: "Tides", content: "Open." }),
    add: (call, words) =>
      call("patch", "/lore/tides", {
        content: `Open.\n\n${marker}`,
        sections: [{ id: ID, field: "content", body: words }],
      }).expect(200),
    remove: (call) =>
      call("patch", "/lore/tides", {
        content: "Open.",
        sections: [{ id: ID, field: "content", body: "Ours" }],
      }).expect(200),
  },
];

describe("A restore changes only its own world (integration)", () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let module: TestingModule;
  let world: QuestWorld;
  let otherId: string;
  let there: Call;
  const here: Call = (method, path, body) => world.call(method, path, body);

  beforeAll(async () => {
    for (const flag of FLAGS) vi.stubEnv(flag, "true");
    ({ app, prisma, module } = await createTestApp());
  });

  afterAll(async () => {
    vi.unstubAllEnvs();
    await cleanDatabase(prisma);
    await app.close();
  });

  beforeEach(async () => {
    await cleanDatabase(prisma);
    world = await questWorld(app, prisma, module);
    const { cookie, csrfToken } = await createAuthenticatedUser(
      prisma,
      module,
      { email: "other@example.com" },
    );
    const { body } = await request(app.getHttpServer())
      .post("/v1/projects")
      .set("Cookie", cookie)
      .set("x-csrf-token", csrfToken)
      .send({ name: "Elsewhere", kind: "TABLETOP" })
      .expect(201);
    otherId = body.id as string;
    there = (method, path, sent) => {
      const call = request(app.getHttpServer())
        [method](`/v1/projects/${body.slug as string}${path}`)
        .set("Cookie", cookie)
        .set("x-csrf-token", csrfToken);
      return sent ? call.send(sent) : call;
    };
    // Tells the two worlds apart where a test needs other ids in each.
    await there("post", "/conversations", { name: "Elsewhere" }).expect(201);
  });

  const latest = () => latestChange(prisma, world.projectId);
  const { settled, previewBefore } = restoresOf(here);

  /** Everything the other world holds that these kinds are part of. */
  const theirRows = async () => {
    const where = { projectId: otherId };
    const orderBy = { id: "asc" } as const;
    return {
      cards: await prisma.questNode.findMany({ where, orderBy }),
      paths: await prisma.questPath.findMany({ where, orderBy }),
      lines: await prisma.conversationLine.findMany({ where, orderBy }),
      sections: await prisma.textSection.findMany({ where, orderBy }),
      articles: await prisma.loreArticle.findMany({ where, orderBy }),
    };
  };

  describe.each(KINDS)("with a $name", ({ record, prepare, add, remove }) => {
    it("leaves the other world alone when the moment is from before the row", async () => {
      await prepare(here);
      await prepare(there);
      await add(here, "Ours");
      const added = await latest();
      await remove(here);
      await add(there, "Theirs");
      const before = await theirRows();

      const preview = await previewBefore(added);
      expect(preview).toMatchObject({
        status: "ready",
        preview: { counts: [], taken: [], unexplained: [] },
      });
      await here("post", `/restores/${preview.id}/apply`, {
        seen: preview.preview!.seen,
      }).expect(200);

      expect((await settled(preview.id)).status).toBe("done");
      expect(await theirRows()).toEqual(before);
    });

    it("names the record that can't come back whole, and changes nothing", async () => {
      await prepare(here);
      await prepare(there);
      await add(here, "Ours");
      await remove(here);
      const removed = await latest();
      await add(there, "Theirs");
      const before = await theirRows();

      const preview = await previewBefore(removed);

      expect(preview).toMatchObject({
        status: "ready",
        preview: { taken: [{ name: record }], unexplained: [] },
      });
      const records = await here("get", `/restores/${preview.id}/records`);
      const refused = await here("post", `/restores/${preview.id}/apply`, {
        seen: preview.preview!.seen,
      }).expect(409);
      expect(JSON.stringify([preview, records.body, refused.body])).not.toMatch(
        /Theirs|Elsewhere/,
      );
      expect(await theirRows()).toEqual(before);
    });
  });

  it("asks again when another world takes an id after the preview", async () => {
    const [cards] = KINDS;
    await cards!.prepare(here);
    await cards!.prepare(there);
    await cards!.add(here, "Ours");
    await cards!.remove(here);
    const preview = await previewBefore(await latest());
    expect(preview.preview!.taken).toEqual([]);
    await cards!.add(there, "Theirs");
    const before = await theirRows();

    await here("post", `/restores/${preview.id}/apply`, {
      seen: preview.preview!.seen,
    }).expect(200);

    const again = await settled(preview.id);
    expect(again).toMatchObject({
      status: "ready",
      preview: { taken: [{ name: "Relay" }] },
    });
    expect(await theirRows()).toEqual(before);
  });
});
