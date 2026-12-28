import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import request from "supertest";
import type { INestApplication } from "@nestjs/common";
import type { TestingModule } from "@nestjs/testing";
import { ApiKeysService } from "../api-keys/api-keys.service";
import { PrismaService } from "../prisma/prisma.service";
import { queriesOfWrite } from "../test/count-queries";
import {
  cleanDatabase,
  createAuthenticatedUser,
  createTestApp,
} from "../test/helpers";
import { TestMcpClient } from "../test/mcp-client";
import { recordsLinkingTo } from "../test/records-linking-to";
import { storedRows } from "../test/stored-rows";

describe("Changes that rewrite many records (integration)", () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let module: TestingModule;

  beforeAll(async () => {
    process.env.COLLABORATION_ENABLED = "true";
    process.env.QUESTS_ENABLED = "true";
    ({ app, prisma, module } = await createTestApp());
  });

  afterAll(async () => {
    await cleanDatabase(prisma);
    await app.close();
  });

  beforeEach(() => cleanDatabase(prisma));

  /** A world where `count` records of each kind link to the character Mira. */
  async function world(count: number) {
    const auth = await createAuthenticatedUser(prisma, module);
    const call = (method: "post" | "patch", path: string, body: object = {}) =>
      request(app.getHttpServer())
        [method](`/v1/projects${path}`)
        .set("Cookie", auth.cookie)
        .set("x-csrf-token", auth.csrfToken)
        .send(body);
    const project = (
      await call("post", "", { name: "Saltmere", kind: "TABLETOP" }).expect(201)
    ).body as { id: string; slug: string };
    const person = async (name: string) =>
      (
        await call("post", `/${project.slug}/entities`, {
          type: "CHARACTER",
          name,
        }).expect(201)
      ).body as { id: string };
    const mira = await person("Mira");
    await recordsLinkingTo(prisma, project.id, "Mira", count);
    const { key } = await module
      .get(ApiKeysService)
      .create(project.id, auth.user.id, {
        name: "rw",
        permissions: "READ_WRITE",
      });
    const mcp = new TestMcpClient(app, `/v1/mcp/${project.slug}`, key);

    return {
      projectId: project.id,
      miraId: mira.id,
      person,
      rename: () =>
        call("patch", `/${project.slug}/entities/mira`, {
          name: "Nera",
        }).expect(200),
      /** The rename as one of two changes that an MCP call saves together. */
      renameInBatch: () =>
        mcp.run("entities", {
          update: [
            { entitySlug: "oren", summary: "A pilot" },
            { entitySlug: "mira", name: "Nera" },
          ],
        }),
      moveEra: () =>
        call("post", `/${project.slug}/timeline/eras/dawn/shift`, {
          amount: 3,
          unit: "year",
        }).expect(200),
      /** Undoes the newest change, with everything that was part of it. */
      undoLast: async () => {
        const last = await prisma.ledgerEntry.findFirstOrThrow({
          where: { projectId: project.id },
          orderBy: { sequence: "desc" },
        });
        await call(
          "post",
          `/${project.slug}/history/${last.operationId ?? last.id}/undo`,
        ).expect(200);
      },
    };
  }

  /** Stored rows with "Nera" for "Mira", which is as long. */
  function renamed(rows: Record<string, string[]>): Record<string, string[]> {
    return Object.fromEntries(
      Object.entries(rows).map(([table, list]) => [
        table,
        list
          .map((row) =>
            row.replaceAll("Mira", "Nera").replaceAll("mira", "nera"),
          )
          .sort(),
      ]),
    );
  }

  /**
   * Stored rows in the order of `renamed`, without the sorted words that the
   * search index derives from its texts.
   */
  function comparable(
    rows: Record<string, string[]>,
  ): Record<string, string[]> {
    return Object.fromEntries(
      Object.entries(rows).map(([table, list]) => [
        table,
        list
          .map((row) => {
            const columns = JSON.parse(row) as Record<string, unknown>;
            delete columns.words;
            return JSON.stringify(columns);
          })
          .sort(),
      ]),
    );
  }

  it("puts the new name in every link to a renamed record, and changes nothing else", async () => {
    const { rename } = await world(4);
    const before = await storedRows(prisma);

    await rename();

    const { entity_former_slugs: formerSlugs, ...after } =
      await storedRows(prisma);
    expect(comparable(after)).toEqual(renamed(comparable(before)));
    expect(formerSlugs).toEqual([expect.stringContaining('"slug": "mira"')]);
  });

  it("records the rename and one history entry for each record it rewrote, as one change", async () => {
    const { projectId, miraId, rename } = await world(2);

    await rename();

    const entries = await prisma.ledgerEntry.findMany({
      where: { projectId, targetModel: { not: "Project" } },
      orderBy: { sequence: "asc" },
      omit: { sequence: false, xactId: false },
    });
    const [opener, ...rewrites] = entries.filter((e) => e.operationId !== null);
    expect(opener).toMatchObject({ targetId: miraId, operation: "UPDATE" });
    expect(
      rewrites.map(({ targetModel, targetId }) => `${targetModel} ${targetId}`),
    ).toEqual([
      "Chapter chapter00000",
      "Chapter chapter00001",
      "Conversation conversation00000",
      "Conversation conversation00001",
      "Entity person00000",
      "Entity person00001",
      "LoreArticle article00000",
      "LoreArticle article00001",
      "Plotline plotline00000",
      "Plotline plotline00001",
      "PlotPoint plotpoint00000",
      "PlotPoint plotpoint00001",
      "Quest quest00000",
      "Quest quest00001",
      "Scene scene00000",
      "Scene scene00001",
      "TimelineEvent event00000",
      "TimelineEvent event00001",
      "Work work00000",
      "Work work00001",
    ]);
    for (const entry of rewrites) {
      expect(entry).toMatchObject({
        operation: "UPDATE",
        operationId: opener!.id,
        reversible: true,
        batch: false,
        actorType: opener!.actorType,
        actorId: opener!.actorId,
        actorLabel: opener!.actorLabel,
        actorUserId: opener!.actorUserId,
        xactId: opener!.xactId,
      });
    }
    const { beforeData, afterData } = rewrites.find(
      (entry) => entry.targetId === "article00000",
    )!;
    expect(beforeData).toMatchObject({
      content: "About [[Mira]].\n\n<!-- loreum:section ofarticle00000 -->",
      sections: ["[[Mira]] did it."],
      knownBy: ["of a secret section to Oren"],
    });
    expect(afterData).toMatchObject({
      content: "About [[Nera]].\n\n<!-- loreum:section ofarticle00000 -->",
      sections: ["[[Nera]] did it."],
      knownBy: ["of a secret section to Oren"],
    });
  });

  it.each(["rename", "renameInBatch"] as const)(
    "puts every text and link back when a %s is undone",
    async (change) => {
      const linked = await world(2);
      await linked.person("Oren");
      // The slugs a character had keep leading to it.
      const rows = () => storedRows(prisma, ["entity_former_slugs"]);
      const before = await rows();

      await linked[change]();
      await linked.undoLast();

      expect(await rows()).toEqual(before);
      expect(
        await prisma.ledgerEntry.count({
          where: { projectId: linked.projectId, operation: "UNDO" },
        }),
      ).toBe(change === "rename" ? 21 : 22);
    },
    60_000,
  );

  it("refuses to undo a rename when a record it rewrote changed since", async () => {
    const { projectId, rename } = await world(2);
    await rename();
    const opener = await prisma.ledgerEntry.findFirstOrThrow({
      where: { projectId, targetModel: "Entity", operation: "UPDATE" },
      orderBy: { sequence: "asc" },
    });
    const actor = { type: "user" as const, id: "someone" };
    await prisma.ledgerEntry.create({
      data: {
        projectId,
        operation: "UPDATE",
        targetModel: "LoreArticle",
        targetId: "article00001",
        actorType: actor.type,
        actorId: actor.id,
      },
    });
    const before = await storedRows(prisma);
    const project = await prisma.project.findUniqueOrThrow({
      where: { id: projectId },
    });
    const { key } = await module
      .get(ApiKeysService)
      .create(projectId, project.ownerId, {
        name: "undo",
        permissions: "READ_WRITE",
      });

    const refused = await request(app.getHttpServer())
      .post(`/v1/projects/${project.slug}/history/${opener.id}/undo`)
      .set("Authorization", `Bearer ${key}`)
      .expect(409);

    expect(refused.body.message).toBe(
      "This rename can't be undone: \"Article 00001\" changed after the rename, so its links can't be put back safely. Undo that change first.",
    );
    expect(await storedRows(prisma)).toEqual(before);
  }, 60_000);

  it("sends as many queries for twelve records of each kind as for two", async () => {
    const changes = ["rename", "renameInBatch", "moveEra"] as const;
    const queries: Record<string, number[]> = {};
    for (const count of [2, 12]) {
      for (const change of changes) {
        await cleanDatabase(prisma);
        const linked = await world(count);
        await linked.person("Oren");
        await prisma.era.create({
          data: {
            projectId: linked.projectId,
            name: "Dawn",
            slug: "dawn",
            startDate: 50,
            endDate: 200,
            timelineEvents: {
              connect: Array.from({ length: count }, (_, i) => ({
                id: `event${String(i).padStart(5, "0")}`,
              })),
            },
          },
        });
        (queries[change] ??= []).push(await queriesOfWrite(linked[change]));
        (queries[`undo of ${change}`] ??= []).push(
          await queriesOfWrite(linked.undoLast),
        );
      }
    }

    const at = (index: number) =>
      Object.fromEntries(
        Object.entries(queries).map(([change, sent]) => [change, sent[index]]),
      );
    expect(at(1)).toEqual(at(0));
  }, 240_000);
});
