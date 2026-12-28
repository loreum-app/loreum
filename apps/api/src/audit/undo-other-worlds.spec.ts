import type { INestApplication } from "@nestjs/common";
import type { TestingModule } from "@nestjs/testing";
import request from "supertest";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { PrismaService } from "../prisma/prisma.service";
import {
  cleanDatabase,
  createAuthenticatedUser,
  createTestApp,
} from "../test/helpers";
import { clientId, questWorld, type QuestWorld } from "../test/quest-world";

const CARD = clientId("card");
const END = clientId("end");
const PATH = clientId("path");
const LINE = clientId("line");
const SECTION = clientId("section");
const marker = `<!-- loreum:section ${SECTION} -->`;

describe("Undo changes only its own world (integration)", () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let module: TestingModule;
  let world: QuestWorld;
  /** A request by the owner of the other world. */
  let otherId: string;
  let there: (
    method: "get" | "post" | "patch",
    path: string,
    body?: object,
  ) => request.Test;
  const settings = [
    "QUESTS_ENABLED",
    "COLLABORATION_ENABLED",
    "SECRET_SECTIONS_ENABLED",
  ];

  beforeAll(async () => {
    for (const name of settings) process.env[name] = "true";
    ({ app, prisma, module } = await createTestApp());
  });

  afterAll(async () => {
    for (const name of settings) delete process.env[name];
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
    const created = await request(app.getHttpServer())
      .post("/v1/projects")
      .set("Cookie", cookie)
      .set("x-csrf-token", csrfToken)
      .send({ name: "Elsewhere", kind: "TABLETOP" })
      .expect(201);
    otherId = created.body.id as string;
    there = (method, path, body) => {
      const sent = request(app.getHttpServer())
        [method](`/v1/projects/${created.body.slug as string}${path}`)
        .set("Cookie", cookie)
        .set("x-csrf-token", csrfToken);
      return body ? sent.send(body) : sent;
    };
  });

  const card = (extra: object = {}) => ({ id: CARD, kind: "STEP", ...extra });

  const quest = async (
    call: typeof there,
    nodes: object[],
    paths: object[] = [],
  ) => {
    await call("post", "/quests", { name: "Relay" }).expect(201);
    await call("patch", "/quests/relay/flow", { nodes, paths }).expect(200);
  };
  const here: typeof there = (method, path, body) =>
    world.call(method, path, body);

  const otherCard = () =>
    prisma.questNode.findUniqueOrThrow({ where: { id: CARD } });

  const newest = async (operation: "DELETE" | "UPDATE") => {
    const { id } = await prisma.ledgerEntry.findFirstOrThrow({
      where: { projectId: world.projectId, operation },
      orderBy: { sequence: "desc" },
      select: { id: true },
    });
    return id;
  };
  /** The history entry of a delete, once it was answered. */
  const deletedBy = async (path: string) => {
    const deleted = await world.call("delete", path);
    expect(deleted.status).toBeLessThan(300);
    return newest("DELETE");
  };
  const undo = (entryId: string) =>
    world.call("post", `/history/${entryId}/undo`);

  it.each(["location", "event"] as const)(
    "leaves the other world's card alone when a %s comes back",
    async (kind) => {
      let column: string;
      let id: string;
      let path: string;
      if (kind === "location") {
        const harbor = await world.entity("LOCATION", "Harbor");
        [column, id, path] = [
          "locationId",
          harbor.id,
          `/entities/${harbor.slug}`,
        ];
      } else {
        const landing = await world
          .call("post", "/timeline", { name: "Landing", date: "1200" })
          .expect(201);
        id = landing.body.id as string;
        [column, path] = ["timelineEventId", `/timeline/${id}`];
      }
      await quest(here, [card({ [column]: id })]);
      const deleted = await deletedBy(path);
      await world
        .call("patch", "/quests/relay/flow", { deleteNodeIds: [CARD] })
        .expect(200);
      await quest(there, [card({ title: "Theirs" })]);
      const before = await otherCard();

      const undone = await undo(deleted);

      expect({ status: undone.status, card: await otherCard() }).toEqual({
        status: 200,
        card: before,
      });
    },
  );

  it("leaves the other world's conversation line alone when a character comes back", async () => {
    const mira = await world.entity("CHARACTER", "Mira");
    const talk = async (call: typeof there, extra: object = {}) => {
      await call("post", "/conversations", { name: "Parley" }).expect(201);
      await call("patch", "/conversations/parley/lines", {
        lines: [{ id: LINE, kind: "LINE", text: "Hello.", ...extra }],
      }).expect(200);
    };
    await talk(here, { speakerId: mira.id });
    const deleted = await deletedBy(`/entities/${mira.slug}`);
    await world
      .call("patch", "/conversations/parley/lines", { deleteLineIds: [LINE] })
      .expect(200);
    await talk(there);
    const line = () =>
      prisma.conversationLine.findUniqueOrThrow({ where: { id: LINE } });
    const before = await line();

    const undone = await undo(deleted);

    expect({ status: undone.status, line: await line() }).toEqual({
      status: 200,
      line: before,
    });
  });

  it("brings back a character that knew a secret section", async () => {
    const kael = await world.entity("CHARACTER", "Kael");
    const article = (call: typeof there, title: string) =>
      call("post", "/lore", {
        title,
        content: `Open.\n\n${marker}`,
        sections: [
          { id: SECTION, field: "content", body: `The secret of ${title}` },
        ],
      }).expect(201);
    await article(here, "Tides");
    await world
      .call("patch", `/knowledge/section/${SECTION}`, {
        set: [{ audience: "CHARACTER", character: { id: kael.id } }],
      })
      .expect(200);
    const deleted = await deletedBy(`/entities/${kael.slug}`);
    await world.call("delete", "/lore/tides");
    await article(there, "The Hidden Heir");

    const undone = await undo(deleted);

    expect(JSON.stringify(undone.body)).not.toContain("Hidden Heir");
    expect({
      status: undone.status,
      back: await prisma.entity.count({ where: { id: kael.id } }),
      grants: await prisma.knowledgeGrant.count(),
    }).toEqual({ status: 200, back: 1, grants: 0 });
  });

  it("keeps what the other world knows of its removed sections", async () => {
    const vela = await world.join("PLAYER", "Vela");
    const content = `Open.\n\n${marker}`;
    const sections = [{ id: SECTION, field: "content", body: "Ours" }];
    await world
      .call("post", "/lore", { title: "Tides", content, sections })
      .expect(201);
    await world
      .call("patch", `/knowledge/section/${SECTION}`, {
        set: [{ audience: "MEMBER", member: { id: vela.memberId } }],
      })
      .expect(200);
    const kept = await prisma.removedSection.create({
      data: {
        id: SECTION,
        projectId: otherId,
        model: "LoreArticle",
        recordId: "theirs",
        body: "Theirs",
        grants: [],
      },
    });
    const removed = (projectId: string) =>
      prisma.removedSection.findMany({ where: { id: SECTION, projectId } });

    await world
      .call("patch", "/lore/tides", { content: "Open.", sections })
      .expect(200);
    expect(await prisma.textSection.count()).toBe(0);
    expect(await removed(otherId)).toEqual([kept]);
    expect(await removed(world.projectId)).toMatchObject([
      { model: "LoreArticle", body: "" },
    ]);
    expect((await undo(await newest("UPDATE"))).status).toBe(200);

    expect(await prisma.textSection.count()).toBe(1);
    expect(await removed(otherId)).toEqual([kept]);
  });

  it("shows no other world's record on a card or a line", async () => {
    const harbor = await world.entity("LOCATION", "Harbor");
    const mira = await world.entity("CHARACTER", "Mira");
    const landing = await world
      .call("post", "/timeline", { name: "Landing", date: "1200" })
      .expect(201);
    await quest(there, [card({ title: "Theirs" })]);
    await there("post", "/conversations", { name: "Parley" }).expect(201);
    await there("patch", "/conversations/parley/lines", {
      lines: [{ id: LINE, kind: "LINE", text: "Hello." }],
    }).expect(200);
    await prisma.questNode.update({
      where: { id: CARD },
      data: {
        locationId: harbor.id,
        timelineEventId: landing.body.id as string,
      },
    });
    await prisma.conversationLine.update({
      where: { id: LINE },
      data: { speakerId: mira.id },
    });

    const shown = await there("get", "/quests/relay").expect(200);
    const talk = await there("get", "/conversations/parley").expect(200);
    const list = await there("get", "/conversations").expect(200);

    expect(shown.body.nodes).toMatchObject([
      { title: "Theirs", location: null, timelineEvent: null },
    ]);
    expect(talk.body).toMatchObject({
      speakers: [],
      lines: [{ text: "Hello.", speaker: null }],
    });
    expect(list.body).toMatchObject([{ speakers: [], lineCount: 1 }]);
    expect(JSON.stringify([shown.body, talk.body, list.body])).not.toContain(
      "projectId",
    );
  });

  it.each([
    [
      "card",
      { deleteNodeIds: [CARD, END], deletePathIds: [PATH] },
      { nodes: [card({ title: "Theirs" })] },
    ],
    [
      "path",
      { deletePathIds: [PATH] },
      {
        nodes: [
          { id: clientId("othera"), kind: "CHOICE" },
          { id: clientId("otherb"), kind: "STEP" },
        ],
        paths: [
          {
            id: PATH,
            fromNodeId: clientId("othera"),
            toNodeId: clientId("otherb"),
            label: "Theirs",
          },
        ],
      },
    ],
  ])(
    "leaves the other world's rows alone when a %s can't come back",
    async (_what, removal, theirs) => {
      await quest(
        here,
        [card({ kind: "CHOICE", title: "Ours" }), { id: END, kind: "ENDING" }],
        [{ id: PATH, fromNodeId: CARD, toNodeId: END, label: "Ours" }],
      );
      const removed = await world
        .call("patch", "/quests/relay/flow", removal)
        .expect(200);
      await quest(there, theirs.nodes, "paths" in theirs ? theirs.paths : []);
      const rows = async () => ({
        nodes: await prisma.questNode.findMany({ orderBy: { id: "asc" } }),
        paths: await prisma.questPath.findMany({ orderBy: { id: "asc" } }),
      });
      const before = await rows();

      const undone = await world.undo(removed);

      expect({ status: undone.status, rows: await rows() }).toEqual({
        status: 409,
        rows: before,
      });
      expect(JSON.stringify(undone.body)).not.toMatch(/Theirs|Elsewhere/);
    },
  );
});
