import { PrismaPg } from "@prisma/adapter-pg";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import request from "supertest";
import type { INestApplication } from "@nestjs/common";
import type { TestingModule } from "@nestjs/testing";
import { batchSizes } from "../prisma/batches";
import { PrismaService } from "../prisma/prisma.service";
import type { Prisma } from "../../generated/prisma/client";
import { reindexSources } from "../references/reference-index";
import {
  cleanDatabase,
  createAuthenticatedUser,
  createTestApp,
} from "../test/helpers";
import { recordsLinkingTo } from "../test/records-linking-to";
import { storedRows } from "../test/stored-rows";
import { typeWithRecords } from "../test/type-with-records";
import { lockRecord, lockRecords, type RecordRef } from "./record-snapshot";

/*
 * Changes to more records than one query can name. A query takes at most so
 * many parameters, and Prisma splits one with a single long list but refuses
 * one with several. These tests lower that limit and the batches in
 * proportion, so a few dozen records meet both.
 */
const PARAMETERS_PER_QUERY = 100;
const SMALL_BATCHES = { query: 10, rewrite: 7, lock: 5 };

describe("Changes to more records than one query names (integration)", () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let module: TestingModule;
  let slug: string;
  let projectId: string;
  let call: (method: "post" | "patch" | "delete", path: string) => request.Test;
  const sizes = { ...batchSizes };
  const connect = PrismaPg.prototype.connect;

  beforeAll(async () => {
    process.env.COLLABORATION_ENABLED = "true";
    process.env.QUESTS_ENABLED = "true";
    Object.assign(batchSizes, SMALL_BATCHES);
    PrismaPg.prototype.connect = async function (this: PrismaPg) {
      const adapter = await connect.call(this);
      const info = adapter.getConnectionInfo!();
      adapter.getConnectionInfo = () => ({
        ...info,
        maxBindValues: PARAMETERS_PER_QUERY,
      });
      return adapter;
    };
    ({ app, prisma, module } = await createTestApp());
  });

  afterAll(async () => {
    Object.assign(batchSizes, sizes);
    PrismaPg.prototype.connect = connect;
    await cleanDatabase(prisma);
    await app.close();
  });

  beforeEach(async () => {
    await cleanDatabase(prisma);
    const auth = await createAuthenticatedUser(prisma, module);
    call = (method, path) =>
      request(app.getHttpServer())
        [method](`/v1/projects${path}`)
        .set("Cookie", auth.cookie)
        .set("x-csrf-token", auth.csrfToken);
    const project = await call("post", "")
      .send({ name: "Saltmere", kind: "TABLETOP" })
      .expect(201);
    ({ id: projectId, slug } = project.body as { id: string; slug: string });
  });

  const undoFirst = async (
    targetId: string,
    operation: "UPDATE" | "DELETE",
  ) => {
    const { id } = await prisma.ledgerEntry.findFirstOrThrow({
      where: { projectId, targetId, operation },
    });
    const undone = await call("post", `/${slug}/history/${id}/undo`);
    expect([undone.status, undone.body.message]).toEqual([200, undefined]);
  };

  it("deletes a type with its records and brings every row back, also those that link two batches", async () => {
    const type = await typeWithRecords(prisma, projectId, 60);
    const ids = await prisma.item.findMany({ select: { entityId: true } });
    await reindexSources(
      prisma,
      projectId,
      "Entity",
      ids.map(({ entityId }) => entityId),
    );
    const before = await storedRows(prisma);

    await call(
      "delete",
      `/${slug}/entity-types/${type.slug}?entities=delete`,
    ).expect(204);
    expect(await prisma.item.count()).toBe(0);
    await undoFirst(type.id, "DELETE");

    expect(await storedRows(prisma)).toEqual(before);
  }, 60_000);

  it("rewrites the links to a renamed record and puts them back", async () => {
    const mira = await call("post", `/${slug}/entities`)
      .send({ type: "CHARACTER", name: "Mira" })
      .expect(201);
    await recordsLinkingTo(prisma, projectId, "Mira", 30);
    // The slugs a character had keep leading to it.
    const rows = () => storedRows(prisma, ["entity_former_slugs"]);
    const before = await rows();

    await call("patch", `/${slug}/entities/mira`)
      .send({ name: "Nera" })
      .expect(200);
    expect(
      await prisma.contentReference.count({ where: { targetKey: "mira" } }),
    ).toBe(0);
    await undoFirst(mira.body.id as string, "UPDATE");

    expect(await rows()).toEqual(before);
  }, 60_000);

  describe("locks", () => {
    const person = async (name: string) => {
      const made = await call("post", `/${slug}/entities`)
        .send({ type: "CHARACTER", name })
        .expect(201);
      return made.body.id as string;
    };
    const refs = (count: number): RecordRef[] =>
      Array.from({ length: count }, (_, i) => ({
        projectId,
        model: "Entity",
        targetId: `person${String(i).padStart(5, "0")}`,
      }));

    /** Sends a request while `hold` has its locks; it must wait for them. */
    async function sendWhileHeld(
      hold: (tx: Prisma.TransactionClient) => Promise<unknown>,
      send: () => request.Test,
    ): Promise<number> {
      let answered = false;
      let answer!: Promise<request.Response>;
      await prisma.$transaction(
        async (tx) => {
          await hold(tx);
          answer = send().then((res) => {
            answered = true;
            return res;
          });
          await expect
            .poll(
              async () => {
                const [row] = await prisma.$queryRaw<{ count: bigint }[]>`
                  SELECT count(*) FROM pg_stat_activity
                  WHERE datname = current_database()
                    AND wait_event_type = 'Lock'`;
                return Number(row!.count);
              },
              { timeout: 8_000 },
            )
            .toBe(1);
          expect(answered).toBe(false);
        },
        { timeout: 20_000 },
      );
      return (await answer).status;
    }

    it("takes one lock for many records, so it can't fill the table that all sessions share", async () => {
      const locks = await prisma.$transaction(async (tx) => {
        await lockRecords(tx, refs(1_000));
        const [row] = await tx.$queryRaw<{ count: bigint }[]>`
          SELECT count(*) FROM pg_locks
          WHERE locktype = 'advisory' AND pid = pg_backend_pid()`;
        return Number(row!.count);
      });

      expect(locks).toBe(1);
    });

    it("makes a rename that many texts link to wait for an edit in flight to one of them", async () => {
      await person("Mira");
      await recordsLinkingTo(prisma, projectId, "Mira", 6);

      const status = await sendWhileHeld(
        (tx) =>
          lockRecord(tx, {
            projectId,
            model: "LoreArticle",
            targetId: "article00003",
          }),
        () => call("patch", `/${slug}/entities/mira`).send({ name: "Nera" }),
      );

      expect(status).toBe(200);
    }, 30_000);

    it("makes an edit wait for a change to many records in its world, and not for one in another", async () => {
      await person("Mira");
      const edit = () =>
        call("patch", `/${slug}/entities/mira`).send({ summary: "A pilot" });

      const status = await sendWhileHeld(
        (tx) => lockRecords(tx, refs(20)),
        edit,
      );
      expect(status).toBe(200);

      await prisma.$transaction(async (tx) => {
        await lockRecords(
          tx,
          refs(20).map((ref) => ({ ...ref, projectId: "another" })),
        );
        await edit().expect(200);
      });
    }, 30_000);
  });
});
