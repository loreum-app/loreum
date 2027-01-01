import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import type { INestApplication } from "@nestjs/common";
import type { TestingModule } from "@nestjs/testing";
import request from "supertest";
import type {
  FamilyPerson,
  FamilyTie,
  FamilyTreePayload,
  Relationship,
} from "@loreum/types";
import { PrismaService } from "../prisma/prisma.service";
import {
  cleanDatabase,
  createAuthenticatedUser,
  createTestApp,
} from "../test/helpers";
import { TestMcpClient } from "../test/mcp-client";
import { ApiKeysService } from "../api-keys/api-keys.service";

type Session = { cookie: string; csrfToken: string; userId: string };
type Method = "get" | "post" | "patch" | "put" | "delete";

describe("Family tree (integration)", () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let module: TestingModule;
  let owner: Session;
  let player: Session;
  let slug: string;
  let projectId: string;

  const as = (session: Session | null, method: Method, path: string) => {
    const req = request(app.getHttpServer())[method](`/v1${path}`);
    return session
      ? req.set("Cookie", session.cookie).set("x-csrf-token", session.csrfToken)
      : req;
  };
  const write = (method: Method, path: string, body: object) =>
    as(owner, method, `/projects/${slug}${path}`).send(body);
  const post = async (path: string, body: object) =>
    (await write("post", path, body).expect(201)).body as {
      id: string;
      slug: string;
    };
  const person = (name: string, body: object = {}) =>
    post("/entities", { type: "CHARACTER", name, ...body });
  /** A status change, at an event of its own. */
  const at = async (status: string, date: string, more: object = {}) => ({
    status,
    eventId: (await post("/timeline", { name: `${status} ${date}`, date })).id,
    ...more,
  });
  const relate = (
    source: string,
    label: string,
    target: string,
    targetLabel: string,
    body: object = {},
  ) =>
    post("/relationships", {
      sourceEntitySlug: source,
      targetEntitySlug: target,
      label,
      targetLabel,
      ...body,
    });
  const treeOf = async (session: Session | null) =>
    (
      await as(
        session,
        "get",
        session
          ? `/projects/${slug}/family-tree`
          : `/worlds/${slug}/family-tree`,
      ).expect(200)
    ).body as FamilyTreePayload;
  /** The tree as "source family target" lines. */
  const lines = ({ people, ties }: FamilyTreePayload) => {
    const name = (id: string) => people.find((p) => p.id === id)!.name;
    return ties
      .map(
        (tie) =>
          `${name(tie.sourceEntityId)} ${tie.family} ${name(tie.targetEntityId)}`,
      )
      .sort();
  };

  beforeAll(async () => {
    process.env.COLLABORATION_ENABLED = "true";
    ({ app, prisma, module } = await createTestApp());
  });
  afterAll(async () => {
    delete process.env.COLLABORATION_ENABLED;
    await cleanDatabase(prisma);
    await app.close();
  });
  beforeEach(async () => {
    await cleanDatabase(prisma);
    const signIn = async (email: string): Promise<Session> => {
      const auth = await createAuthenticatedUser(prisma, module, { email });
      return {
        cookie: auth.cookie,
        csrfToken: auth.csrfToken,
        userId: auth.user.id,
      };
    };
    owner = await signIn("author@example.com");
    player = await signIn("player@example.com");
    const world = await as(owner, "post", "/projects")
      .send({ name: "Marrow Vale" })
      .expect(201);
    slug = world.body.slug;
    projectId = world.body.id;
    await prisma.project.update({
      where: { id: projectId },
      data: { visibility: "PUBLIC" },
    });
    await prisma.worldMember.create({
      data: { projectId, userId: player.userId, role: "PLAYER" },
    });
  });

  it("reads built-in labels and an author's own meaning, and leaves everything else out", async () => {
    for (const name of ["Ada", "Bram", "Cleo", "Dov", "Edda"]) {
      await person(name);
    }
    await post("/entities", { type: "ORGANIZATION", name: "House" });
    await post("/entities", { type: "ORGANIZATION", name: "Branch" });
    await relate("ada", "Mother of", "cleo", "Daughter of");
    await relate("cleo", "Child of", "bram", "Father of");
    await relate("ada", "Sworn mother of", "dov", "Sworn son of", {
      family: "other_parent",
    });
    await relate("ada", "Mother of", "edda", "Daughter of", { family: "none" });
    await relate("ada", "Mentor of", "edda", "Mentored by");
    await relate("house", "Parent of", "branch", "Child of");

    const tree = await treeOf(owner);
    expect(lines(tree)).toEqual([
      "Ada other_parent Dov",
      "Ada parent Cleo",
      "Cleo child Bram",
    ]);
    expect(tree.people.map((p) => p.name)).toEqual([
      "Ada",
      "Bram",
      "Cleo",
      "Dov",
    ]);
  });

  it("gives each person their dates and each partnership its period", async () => {
    await person("Ada", {
      statuses: [
        await at("Born", "1200-01-01"),
        await at("Died", "1262-04-09"),
      ],
    });
    await person("Bram");
    await relate("ada", "Married to", "bram", "Married to", {
      start: { date: "1220-01-01" },
      end: { date: "1230-01-01" },
    });

    const { people, ties } = await treeOf(owner);
    expect(people).toEqual([
      expect.objectContaining<Partial<FamilyPerson>>({
        name: "Ada",
        born: "1200-01-01",
        died: "1262-04-09",
        bornAt: 1200,
      }),
      expect.objectContaining<Partial<FamilyPerson>>({
        name: "Bram",
        born: null,
        died: null,
        bornAt: null,
      }),
    ]);
    expect(ties).toEqual([
      expect.objectContaining<Partial<FamilyTie>>({
        family: "partner",
        start: expect.objectContaining({ date: "1220-01-01" }),
        end: expect.objectContaining({ date: "1230-01-01" }),
        period: { start: 1220, end: 1230 },
      }),
    ]);
  });

  it("answers a player and the public as if everything hidden were deleted", async () => {
    const hidden: string[] = [];
    await person("Ada");
    await person("Bram");
    await person("Cleo");
    await person("Dov", {
      statuses: [
        await at("Born", "1210-01-01"),
        await at("Died", "1290-01-01", { secret: true }),
      ],
    });
    await relate("ada", "Mother of", "cleo", "Daughter of");
    await relate("ada", "Married to", "bram", "Married to", {
      start: { date: "1200-01-01" },
    });
    // A secret father, a secret adoption between two people everyone sees, a
    // brother born after the cutoff, a marriage after it, and a marriage from
    // a secret event.
    hidden.push((await person("Aldous", { secret: true })).slug);
    await relate("aldous", "Father of", "cleo", "Daughter of");
    const adoption = await relate(
      "bram",
      "Adoptive father of",
      "dov",
      "Adopted son of",
      { secret: true },
    );
    hidden.push(
      (
        await person("Zeno", {
          statuses: [await at("Born", "1400-01-01")],
        })
      ).slug,
    );
    await relate("zeno", "Brother of", "cleo", "Sister of");
    const later = await relate("cleo", "Married to", "dov", "Married to", {
      start: { date: "1350-01-01" },
    });
    const feast = await post("/timeline", {
      name: "Feast",
      date: "1250-01-01",
      secret: true,
    });
    const atFeast = await relate("ada", "Partner of", "dov", "Partner of", {
      start: { eventId: feast.id },
    });
    await prisma.project.update({
      where: { id: projectId },
      data: { publicUntilDate: "1300-01-01" },
    });

    const before = {
      player: await treeOf(player),
      public: await treeOf(null),
    };
    expect(lines(before.player)).toEqual([
      "Ada parent Cleo",
      "Ada partner Bram",
    ]);

    for (const entity of hidden) {
      await write("delete", `/entities/${entity}`, {});
    }
    for (const { id } of [adoption, later, atFeast]) {
      await write("delete", `/relationships/${id}`, {}).expect(204);
    }
    await write("delete", `/timeline/${feast.id}`, {});
    expect({
      player: await treeOf(player),
      public: await treeOf(null),
    }).toEqual(before);
    expect(before.public).toEqual(before.player);
  });

  it("reads a marriage that ends after the cutoff as still running, and a person by the name they go by then", async () => {
    await person("Queen Ada", {
      names: [{ name: "Ada Marrow", start: null, end: { date: "1350-01-01" } }],
    });
    await person("Bram");
    await relate("queen-ada", "Married to", "bram", "Married to", {
      start: { date: "1220-01-01" },
      end: { date: "1390-01-01" },
    });
    await prisma.project.update({
      where: { id: projectId },
      data: { publicUntilDate: "1300-01-01" },
    });

    for (const reader of [player, null]) {
      const { people, ties } = await treeOf(reader);
      expect(people.map((p) => [p.name, p.slug])).toEqual([
        ["Ada Marrow", "ada-marrow"],
        ["Bram", "bram"],
      ]);
      expect(ties.map((tie) => [tie.end, tie.period])).toEqual([
        [null, { start: 1220, end: null }],
      ]);
      expect(JSON.stringify({ people, ties })).not.toMatch(
        /1390|1350|Queen|"secret"/,
      );
    }
  });

  it("refuses a family meaning unless both are characters", async () => {
    await person("Ada");
    await post("/entities", { type: "ORGANIZATION", name: "House" });
    const refused = await write("post", "/relationships", {
      sourceEntitySlug: "ada",
      targetEntitySlug: "house",
      label: "Mother of",
      targetLabel: "Founded by",
      family: "parent",
    }).expect(400);
    expect(refused.body.message).toBe(
      "Only a relationship between two characters can be in the family tree.",
    );
  });

  it("names the history entry that takes a new relative out again", async () => {
    await person("Ada");
    await person("Bram");
    const added = await write("post", "/relationships", {
      sourceEntitySlug: "ada",
      targetEntitySlug: "bram",
      label: "Mother of",
      targetLabel: "Son of",
    }).expect(201);
    expect(lines(await treeOf(owner))).toEqual(["Ada parent Bram"]);

    const entry = added.headers["loreum-history-entry"] as string;
    await write("post", `/history/${entry}/undo`, {}).expect(200);
    expect(lines(await treeOf(owner))).toEqual([]);
  });

  it("sets several meanings as one change that one undo reverses", async () => {
    for (const name of ["Ada", "Bram", "Cleo"]) await person(name);
    const first = await relate("ada", "Sired", "bram", "Get of");
    const second = await relate("ada", "Sired", "cleo", "Get of");

    const saved = await write("patch", "/relationships/family", {
      changes: [first, second].map(({ id }) => ({ id, family: "parent" })),
    }).expect(200);
    expect((saved.body as Relationship[]).map((rel) => rel.family)).toEqual([
      "parent",
      "parent",
    ]);
    expect(lines(await treeOf(owner))).toEqual([
      "Ada parent Bram",
      "Ada parent Cleo",
    ]);

    const entry = saved.headers["loreum-history-entry"] as string;
    await write("post", `/history/${entry}/undo`, {}).expect(200);
    expect(lines(await treeOf(owner))).toEqual([]);
  });

  it("writes history only for the relationships whose meaning changes", async () => {
    for (const name of ["Ada", "Bram", "Cleo"]) await person(name);
    const first = await relate("ada", "Sired", "bram", "Get of");
    const second = await relate("ada", "Sired", "cleo", "Get of");
    const set = (ids: string[]) =>
      write("patch", "/relationships/family", {
        changes: ids.map((id) => ({ id, family: "parent" })),
      }).expect(200);
    const entries = () =>
      prisma.ledgerEntry.count({
        where: { projectId, targetModel: "Relationship", operation: "UPDATE" },
      });

    await set([first.id]);
    const again = await set([first.id]);
    expect(again.headers["loreum-history-entry"]).toBeUndefined();
    expect((again.body as Relationship[]).map((rel) => rel.family)).toEqual([
      "parent",
    ]);
    expect(await entries()).toBe(1);

    // Undoing the second change leaves the first one's.
    const both = await set([first.id, second.id]);
    expect(await entries()).toBe(2);
    const entry = both.headers["loreum-history-entry"] as string;
    await write("post", `/history/${entry}/undo`, {}).expect(200);
    expect(lines(await treeOf(owner))).toEqual(["Ada parent Bram"]);
  });

  it("tells only authors how many labels wait for a meaning", async () => {
    for (const name of ["Ada", "Bram", "Cleo"]) await person(name);
    await relate("ada", "Mother of", "bram", "Son of");
    await relate("ada", "Mentor of", "bram", "Mentored by");
    await relate("ada", "Sired", "cleo", "Get of");
    await relate("bram", "sired ", "cleo", "Get of");
    await relate("bram", "Father of", "cleo", "Adopted son of");
    await relate("ada", "Rival of", "cleo", "Rival of", { family: "none" });

    expect((await treeOf(owner)).unsettledLabels).toBe(2);
    for (const reader of [player, null]) {
      expect(await treeOf(reader)).not.toHaveProperty("unsettledLabels");
    }
  });

  it("saves none of several meanings when one can't be set", async () => {
    await person("Ada");
    await person("Bram");
    await post("/entities", { type: "ORGANIZATION", name: "House" });
    const kin = await relate("ada", "Sired", "bram", "Get of");
    const other = await relate("ada", "Founded", "house", "Founded by");
    await write("patch", "/relationships/family", {
      changes: [kin, other].map(({ id }) => ({ id, family: "parent" })),
    }).expect(400);
    expect(lines(await treeOf(owner))).toEqual([]);
  });

  it("keeps players from setting a meaning", async () => {
    await person("Ada");
    await person("Bram");
    const kin = await relate("ada", "Sired", "bram", "Get of");
    await as(player, "patch", `/projects/${slug}/relationships/family`)
      .send({ changes: [{ id: kin.id, family: "parent" }] })
      .expect(403);
  });

  it("takes a meaning from an AI client", async () => {
    await person("Ada");
    await person("Bram");
    const { key } = await module
      .get(ApiKeysService)
      .create(projectId, owner.userId, {
        name: "assistant",
        permissions: "READ_WRITE",
      });
    const client = new TestMcpClient(app, `/v1/mcp/${slug}`, key);
    await client.initialize();
    const { text } = await client.rpc("tools/call", {
      name: "relationships",
      arguments: {
        create: [
          {
            sourceEntitySlug: "ada",
            targetEntitySlug: "bram",
            label: "Template of",
            targetLabel: "Clone of",
            family: "other_parent",
          },
        ],
      },
    });
    expect(text).toContain("other_parent");
    expect(lines(await treeOf(owner))).toEqual(["Ada other_parent Bram"]);
  });
});
