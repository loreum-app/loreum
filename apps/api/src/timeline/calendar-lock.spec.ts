import {
  afterAll,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  onTestFinished,
} from "vitest";
import type { INestApplication } from "@nestjs/common";
import type { TestingModule } from "@nestjs/testing";
import { ApiKeysService } from "../api-keys/api-keys.service";
import { AuditLedgerService } from "../audit/audit-ledger.service";
import { batchSizes } from "../prisma/batches";
import { PrismaService } from "../prisma/prisma.service";
import { heldTransaction, sessionsWait } from "../test/held-transaction";
import { cleanDatabase, createTestApp } from "../test/helpers";
import { TestMcpClient } from "../test/mcp-client";
import { worldMembersFixture, type Session } from "../test/world-members";
import { lockCalendar } from "./calendar-lock";

/*
 * Every change of a world locks its calendar before anything else, so a change
 * of the calendar and another change never wait for each other.
 */
describe("The order of a world's locks (integration)", () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let module: TestingModule;
  let owner: Session;
  let members: ReturnType<typeof worldMembersFixture>;
  let slug: string;
  let projectId: string;

  beforeAll(async () => {
    process.env.QUESTS_ENABLED = "true";
    ({ app, prisma, module } = await createTestApp());
  });

  afterAll(async () => {
    delete process.env.QUESTS_ENABLED;
    await cleanDatabase(prisma);
    await app.close();
  });

  beforeEach(async () => {
    await cleanDatabase(prisma);
    members = worldMembersFixture(app, prisma, module);
    owner = await members.signIn("Author");
    const project = await members
      .as(owner, "post", "/v1/projects")
      .send({ name: "Saltmere", kind: "VIDEO_GAME" })
      .expect(201);
    ({ slug, id: projectId } = project.body);
  });

  const call = async (
    method: "get" | "post" | "patch" | "put" | "delete",
    path: string,
    body?: object,
  ) => {
    const res = await members
      .as(owner, method, `/v1/projects/${slug}${path}`)
      .send(body);
    if (res.status >= 400) throw new Error(JSON.stringify(res.body));
    return res.body;
  };

  /** What the session that waits for a lock of this world holds already. */
  const heldWhileWaiting = async () =>
    (
      await prisma.$queryRaw<{ held: string }[]>`
        SELECT held.locktype || ' ' || held.mode AS held
        FROM pg_locks held
        JOIN pg_stat_activity session ON session.pid = held.pid
        WHERE held.granted
          AND held.locktype IN ('advisory', 'transactionid')
          AND session.datname = current_database()
          AND held.pid IN (SELECT pid FROM pg_locks WHERE NOT granted)`
    ).map(({ held }) => held);

  /** Starts a change while the calendar is held, and tells what it locked. */
  async function locksBeforeCalendar(
    held: "shared" | "alone",
    change: () => Promise<unknown>,
  ) {
    const other = await heldTransaction(prisma, (tx) =>
      lockCalendar(tx, projectId, held),
    );
    const changing = change();
    changing.catch(() => {});
    try {
      await sessionsWait(prisma);
      return await heldWhileWaiting();
    } finally {
      await other.commit();
      await changing;
    }
  }

  it.each<[string, () => Promise<() => Promise<unknown>>]>([
    [
      "a batch that can rename records",
      async () => {
        const ledger = module.get(AuditLedgerService);
        const audit = { type: "user" as const, id: owner.userId };
        const rename = () =>
          ledger.transact(audit, (_tx, writer) =>
            writer.capture(projectId, "Project", projectId, "update"),
          );
        return () =>
          ledger.batch(projectId, audit, rename, { lockRenames: true });
      },
    ],
    [
      "deleting a type with more records than are locked one by one",
      async () => {
        const { id } = await call("post", "/entity-types", { name: "Ship" });
        for (const name of ["Heron", "Tern"]) {
          await call("post", "/entities", {
            type: "ITEM",
            name,
            item: { itemTypeId: id },
          });
        }
        const { lock } = batchSizes;
        batchSizes.lock = 1;
        onTestFinished(() => void (batchSizes.lock = lock));
        return () => call("delete", "/entity-types/ship?entities=delete");
      },
    ],
    [
      "marking the lines of a script sheet",
      async () => {
        const { version } = await call("get", "/script-sheets");
        return () => call("post", "/script-sheets/marks", { version });
      },
    ],
    [
      "renaming a lore category",
      async () => {
        await call("post", "/lore-categories", { name: "Tides" });
        const [{ id }] = await call("get", "/lore-categories");
        return () => call("patch", `/lore-categories/${id}`, { name: "Winds" });
      },
    ],
  ])("comes first for %s", async (_change, prepare) => {
    const change = await prepare();

    expect(await locksBeforeCalendar("alone", change)).toEqual([]);
  });

  it("is held alone from the start by an MCP call that sets the calendar", async () => {
    const { key } = await module
      .get(ApiKeysService)
      .create(projectId, owner.userId, {
        name: "Notes",
        permissions: "READ_WRITE",
      });
    const mcp = new TestMcpClient(app, `/v1/mcp/${slug}`, key);

    const change = () =>
      mcp.call("world", {
        timeline_config: { mode: "custom", labelPrefix: "Year " },
      });

    expect(await locksBeforeCalendar("shared", change)).toEqual([]);
  });

  it("comes first for the undo of a change to the settings", async () => {
    await call("put", "/timeline-config", { timelineMode: "custom" });
    const { entries } = await call("get", "/history");

    const undo = () => call("post", `/history/${entries[0].id}/undo`);

    expect(await locksBeforeCalendar("shared", undo)).toEqual([]);
  });
});
