import type { INestApplication } from "@nestjs/common";
import type { TestingModule } from "@nestjs/testing";
import type { HistoryListResponse } from "@loreum/types";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { PrismaService } from "../prisma/prisma.service";
import { heldTransaction, sessionsWait } from "../test/held-transaction";
import { cleanDatabase, createTestApp } from "../test/helpers";
import { questWorld } from "../test/quest-world";

describe("An undo that takes a while (integration)", () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let module: TestingModule;
  let world: Awaited<ReturnType<typeof questWorld>>;

  beforeAll(async () => {
    ({ app, prisma, module } = await createTestApp());
  });

  afterAll(async () => {
    await cleanDatabase(prisma);
    await app.close();
  });

  beforeEach(async () => {
    await cleanDatabase(prisma);
    world = await questWorld(app, prisma, module);
  });

  const history = async (query = "") =>
    ((await world.call("get", `/history${query}`)).body as HistoryListResponse)
      .entries;
  const shown = async (query?: string) =>
    (await history(query)).map(({ operation, undoing, undoneByEntryId }) => ({
      operation,
      undoing,
      undone: undoneByEntryId !== null,
    }));

  /** Mira renamed, which also changed the link to her in Kael's summary. */
  async function renamed() {
    const mira = await world.entity("CHARACTER", "Mira");
    const kael = await world.entity("CHARACTER", "Kael");
    await world.call("patch", "/entities/kael", {
      description: "Trusts [[Mira]].",
    });
    await world.call("patch", "/entities/mira", { name: "Mirabel" });
    const { id: opener } = await prisma.ledgerEntry.findFirstOrThrow({
      where: { targetId: mira.id },
      orderBy: { sequence: "desc" },
    });
    /** Keeps an undo from going on until it is committed. */
    const hold = () =>
      heldTransaction(
        prisma,
        (tx) =>
          tx.$queryRaw`SELECT "id" FROM "entities" WHERE "id" = ${mira.id} FOR UPDATE`,
      );
    return { mira, kael, opener, hold };
  }

  it("is shown on every entry that it takes back, until it is done", async () => {
    const { kael, opener, hold } = await renamed();
    const edit = await hold();
    const undo = world
      .call("post", `/history/${opener}/undo`)
      .then((response) => response);
    await sessionsWait(prisma);

    const ofKael = `?targetModel=Entity&targetId=${kael.id}`;
    expect((await history()).filter(({ undoing }) => undoing)).toEqual(
      (await history()).filter(({ operationId }) => operationId === opener),
    );
    expect(await shown(ofKael)).toEqual([
      { operation: "UPDATE", undoing: true, undone: false },
      { operation: "UPDATE", undoing: false, undone: false },
      { operation: "CREATE", undoing: false, undone: false },
    ]);

    await edit.commit();
    expect((await undo).status).toBe(200);
    expect(await shown(ofKael)).toEqual([
      { operation: "UNDO", undoing: false, undone: false },
      { operation: "UPDATE", undoing: false, undone: true },
      { operation: "UPDATE", undoing: false, undone: false },
      { operation: "CREATE", undoing: false, undone: false },
    ]);
  });

  it("isn't done a second time when it is asked for again meanwhile", async () => {
    const { mira, opener, hold } = await renamed();
    const edit = await hold();
    const undos = [1, 2].map(() =>
      world
        .call("post", `/history/${opener}/undo`)
        .then(({ status }: { status: number }) => status),
    );
    await sessionsWait(prisma);
    await edit.commit();

    expect((await Promise.all(undos)).sort()).toEqual([200, 409]);
    expect(await shown(`?targetModel=Entity&targetId=${mira.id}`)).toEqual([
      { operation: "UNDO", undoing: false, undone: false },
      { operation: "UPDATE", undoing: false, undone: true },
      { operation: "CREATE", undoing: false, undone: false },
    ]);
  });

  it("is no longer shown after it was refused", async () => {
    const { mira, opener } = await renamed();
    await world.call("patch", "/entities/mirabel", { summary: "A pilot" });

    const refused = await world.call("post", `/history/${opener}/undo`);

    expect(refused.status).toBe(409);
    expect(
      (await shown(`?targetModel=Entity&targetId=${mira.id}`)).some(
        ({ undoing }) => undoing,
      ),
    ).toBe(false);
  });
});
