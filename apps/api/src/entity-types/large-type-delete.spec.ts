import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import request from "supertest";
import type { INestApplication } from "@nestjs/common";
import type { TestingModule } from "@nestjs/testing";
import { reindexSource } from "../references/reference-index";
import { PrismaService } from "../prisma/prisma.service";
import {
  cleanDatabase,
  createAuthenticatedUser,
  createTestApp,
} from "../test/helpers";
import { queriesOfWrite } from "../test/count-queries";
import { storedRows } from "../test/stored-rows";
import { rowsBroughtBack, typeWithRecords } from "../test/type-with-records";

describe("Deleting a type together with its records (integration)", () => {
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

  /** A world with a type of `count` linked records, and its two requests. */
  async function world(count: number) {
    const auth = await createAuthenticatedUser(prisma, module);
    const call = (method: "post" | "delete", path: string) =>
      request(app.getHttpServer())
        [method](`/v1/projects${path}`)
        .set("Cookie", auth.cookie)
        .set("x-csrf-token", auth.csrfToken);
    const project = (
      await call("post", "")
        .send({ name: "Saltmere", kind: "TABLETOP" })
        .expect(201)
    ).body as { id: string; slug: string };
    const type = await typeWithRecords(prisma, project.id, count);
    const records = await prisma.item.findMany({
      where: { itemTypeId: type.id },
      select: { entityId: true },
    });
    for (const { entityId } of records) {
      await reindexSource(prisma, project.id, "Entity", entityId);
    }
    const undoEntryOf = async (targetId: string) => {
      const entry = await prisma.ledgerEntry.findFirstOrThrow({
        where: { targetId },
      });
      await call("post", `/${project.slug}/history/${entry.id}/undo`).expect(
        200,
      );
    };
    return {
      projectId: project.id,
      recordIds: records.map(({ entityId }) => entityId).sort(),
      deleteType: () =>
        call(
          "delete",
          `/${project.slug}/entity-types/${type.slug}?entities=delete`,
        ).expect(204),
      undo: () => undoEntryOf(type.id),
      /** An undo after the delete can have taken away what a grant shared. */
      undoAnotherChange: async () => {
        const passerby = await call("post", `/${project.slug}/entities`)
          .send({ type: "CHARACTER", name: "Passerby" })
          .expect(201);
        await undoEntryOf(passerby.body.id);
      },
    };
  }

  it("records one history entry, and its undo brings back every row and link", async () => {
    const { projectId, recordIds, deleteType, undo } = await world(4);
    const before = await storedRows(prisma);

    await deleteType();

    expect(
      await prisma.entity.count({ where: { id: { in: recordIds } } }),
    ).toBe(0);
    expect(
      await prisma.searchEntry.count({
        where: { recordId: { in: recordIds } },
      }),
    ).toBe(0);
    expect(
      await prisma.ledgerEntry.findMany({
        where: { projectId, targetModel: { not: "Project" } },
        select: { operation: true, targetModel: true },
      }),
    ).toEqual([{ operation: "DELETE", targetModel: "ItemType" }]);

    await undo();

    expect(await storedRows(prisma)).toEqual(rowsBroughtBack(before));
  });

  it("sends as many queries for forty records as for four, and so does its undo", async () => {
    const queries: Record<string, number[]> = { delete: [], undo: [] };
    for (const count of [4, 40]) {
      await cleanDatabase(prisma);
      const { deleteType, undoAnotherChange, undo } = await world(count);
      queries.delete!.push(await queriesOfWrite(deleteType));
      await undoAnotherChange();
      queries.undo!.push(await queriesOfWrite(undo));
    }

    const [ofDelete, ofUndo] = [queries.delete!, queries.undo!];
    expect({ delete: ofDelete[1], undo: ofUndo[1] }).toEqual({
      delete: ofDelete[0],
      undo: ofUndo[0],
    });
  });
});
