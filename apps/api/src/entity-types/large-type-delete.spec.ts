import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import pg from "pg";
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
import { typeWithRecords } from "../test/type-with-records";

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

  /**
   * The rows of every table of the world but the history, without what a restored row gets
   * anew: when it was saved, and the ids in the index of links.
   */
  async function storedRows(): Promise<Record<string, string[]>> {
    const tables = await prisma.$queryRaw<{ name: string }[]>`
      SELECT tablename AS name FROM pg_tables
      WHERE schemaname = 'public'
        AND tablename NOT IN ('_prisma_migrations', 'ledger_entries',
          'notifications', 'users', 'sessions')
      ORDER BY 1`;
    const stored: Record<string, string[]> = {};
    for (const { name } of tables) {
      const anew =
        name === "content_references" ? "{id,createdAt}" : "{updatedAt}";
      const rows = await prisma.$queryRawUnsafe<{ row: string }[]>(
        `SELECT (to_jsonb(t) - $1::text[])::text AS row FROM "${name}" t
         ORDER BY 1`,
        anew,
      );
      if (rows.length) stored[name] = rows.map(({ row }) => row);
    }
    return stored;
  }

  it("records one history entry, and its undo brings back every row and link", async () => {
    const { projectId, recordIds, deleteType, undo } = await world(4);
    const before = await storedRows();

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

    expect(await storedRows()).toEqual(before);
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

/** How many queries the transaction that writes a history entry sends. */
async function queriesOfWrite(write: () => Promise<unknown>): Promise<number> {
  const send = pg.Client.prototype.query;
  const open = new Map<pg.Client, string[]>();
  let found: string[] = [];
  pg.Client.prototype.query = function (this: pg.Client, ...args: unknown[]) {
    const [query] = args as [string | { text: string }];
    const text = typeof query === "string" ? query : query.text;
    if (/^BEGIN/i.test(text)) open.set(this, []);
    open.get(this)?.push(text);
    if (/^COMMIT/i.test(text)) {
      const sent = open.get(this) ?? [];
      if (
        sent.some((sql) => /^INSERT INTO "public"."ledger_entries"/.test(sql))
      ) {
        found = sent;
      }
      open.delete(this);
    }
    return Reflect.apply(send, this, args) as unknown;
  } as typeof send;
  try {
    await write();
  } finally {
    pg.Client.prototype.query = send;
  }
  expect(found.length).toBeGreaterThan(0);
  return found.length;
}
