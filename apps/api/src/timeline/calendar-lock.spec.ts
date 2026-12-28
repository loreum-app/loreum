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
import pg from "pg";
import { ApiKeysService } from "../api-keys/api-keys.service";
import { AuditLedgerService } from "../audit/audit-ledger.service";
import { batchSizes } from "../prisma/batches";
import { PrismaService } from "../prisma/prisma.service";
import { heldTransaction, sessionsWait } from "../test/held-transaction";
import { setPause } from "../test/restores";
import { lockWorldForRestore } from "../audit/record-snapshot";
import { WORLD_PAUSED_MESSAGE } from "../audit/world-pause";
import { cleanDatabase, createTestApp } from "../test/helpers";
import { TestMcpClient } from "../test/mcp-client";
import { worldMembersFixture, type Session } from "../test/world-members";
import { lockCalendar } from "./calendar-lock";

type Method = "get" | "post" | "patch" | "put" | "delete";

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

  const call = async (method: Method, path: string, body?: object) => {
    const res = await members
      .as(owner, method, `/v1/projects/${slug}${path}`)
      .send(body);
    if (res.status >= 400) throw new Error(JSON.stringify(res.body));
    return res.body;
  };

  /** The first advisory lock that a change asks for. */
  async function firstLockOf(change: () => Promise<unknown>) {
    const send = pg.Client.prototype.query;
    const keys: unknown[] = [];
    pg.Client.prototype.query = function (this: pg.Client, ...args: unknown[]) {
      const [query] = args as [string | { text: string; values?: unknown[] }];
      if (typeof query === "object" && query.text.includes("_advisory_")) {
        keys.push(query.values?.[0]);
      }
      return Reflect.apply(send, this, args) as unknown;
    } as typeof send;
    try {
      await change();
    } finally {
      pg.Client.prototype.query = send;
    }
    return keys[0];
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

    expect(await firstLockOf(change)).toBe(`calendar:${projectId}`);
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

    expect(await firstLockOf(change)).toBe(`calendar-turn:${projectId}`);
  });

  it("comes first for the undo of a change to the settings", async () => {
    await call("put", "/timeline-config", { timelineMode: "custom" });
    const { entries } = await call("get", "/history");

    const undo = () => call("post", `/history/${entries[0].id}/undo`);

    expect(await firstLockOf(undo)).toBe(`calendar-turn:${projectId}`);
  });

  describe("while one change of a world takes long", () => {
    const MINUTE = 60_000;
    let otherWorld: string;

    beforeEach(async () => {
      const other = await members
        .as(owner, "post", "/v1/projects")
        .send({ name: "Glassfen" })
        .expect(201);
      otherWorld = other.body.slug;
      await call("post", "/tags", { name: "Harbour" });
    });

    /** Three times as many changes as the API has connections. */
    const manyChanges = (change: (at: number) => [Method, string, object]) =>
      Array.from({ length: 3 * prisma.connectionPoolSize }, async (_, at) => {
        const [method, path, body] = change(at);
        const res = await members
          .as(owner, method, `/v1/projects/${slug}${path}`)
          .send(body);
        return [res.status, res.body.message];
      });
    const creation = (at: number): [Method, string, object] => [
      "post",
      "/entities",
      { type: "CHARACTER", name: `Diver ${at}` },
    ];
    const newCalendar = (at: number): [Method, string, object] => [
      "put",
      "/timeline-config",
      { timelineMode: "custom", timelineLabelSuffix: ` of age ${at}` },
    ];
    /** How long a change of another world takes. */
    const timeElsewhere = async () => {
      const start = Date.now();
      await members
        .as(owner, "post", `/v1/projects/${otherWorld}/entities`)
        .send({ type: "CHARACTER", name: "Mira" })
        .expect(201);
      return Date.now() - start;
    };

    it.each([
      ["records", creation],
      ["the calendar", newCalendar],
    ])(
      "refuses many changes of %s at once during a restore, and lets other worlds go on",
      async (_what, change) => {
        await setPause(prisma, projectId, new Date(Date.now() + 5 * MINUTE));
        const restore = await heldTransaction(prisma, (tx) =>
          lockWorldForRestore(tx, projectId),
        );
        const start = Date.now();

        const changes = manyChanges(change);
        const elsewhere = await timeElsewhere();
        const answers = await Promise.all(changes);
        const took = Date.now() - start;
        await restore.commit();

        expect(new Set(answers.map(String))).toEqual(
          new Set([`409,${WORLD_PAUSED_MESSAGE}`]),
        );
        expect(elsewhere).toBeLessThan(3_000);
        expect(took).toBeLessThan(5_000);
      },
    );

    it("refuses changes as soon as a restore waits for those under way", async () => {
      const writing = await heldTransaction(prisma, (tx) =>
        lockCalendar(tx, projectId, "shared"),
      );
      await setPause(prisma, projectId, new Date(Date.now() + 5 * MINUTE));
      const restore = heldTransaction(prisma, (tx) =>
        lockWorldForRestore(tx, projectId),
      );
      await sessionsWait(prisma);

      const answers = await Promise.all(manyChanges(creation));
      await writing.commit();
      await (await restore).commit();

      expect(new Set(answers.map(String))).toEqual(
        new Set([`409,${WORLD_PAUSED_MESSAGE}`]),
      );
    });

    it.each([
      ["records", creation, 201],
      ["the calendar", newCalendar, 200],
    ])(
      "makes many changes of %s wait for a change of the calendar without holding up other worlds",
      async (_what, change, status) => {
        const calendar = await heldTransaction(prisma, (tx) =>
          lockCalendar(tx, projectId, "alone"),
        );

        const changes = manyChanges(change);
        const elsewhere = await timeElsewhere();
        await calendar.commit();

        expect(elsewhere).toBeLessThan(3_000);
        expect((await Promise.all(changes)).map(([code]) => code)).toEqual(
          changes.map(() => status),
        );
      },
      30_000,
    );
  });
});
