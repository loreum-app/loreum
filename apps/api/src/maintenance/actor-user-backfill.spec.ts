import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { INestApplication } from "@nestjs/common";
import { TestingModule } from "@nestjs/testing";
import { PrismaService } from "../prisma/prisma.service";
import {
  cleanDatabase,
  createAuthenticatedUser,
  createTestApp,
} from "../test/helpers";
import { backfillActorUsers } from "./actor-user-backfill";

/** Fixtures are history entries written before entries named their person. */
describe("backfillActorUsers (integration)", () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let module: TestingModule;
  let danaId: string;
  let raviId: string;

  beforeAll(async () => {
    ({ app, prisma, module } = await createTestApp());
  });

  afterAll(async () => {
    await cleanDatabase(prisma);
    await app.close();
  });

  beforeEach(async () => {
    await cleanDatabase(prisma);
    danaId = (
      await createAuthenticatedUser(prisma, module, {
        email: "dana@example.test",
      })
    ).user.id;
    raviId = (
      await createAuthenticatedUser(prisma, module, {
        email: "ravi@example.test",
      })
    ).user.id;
    const project = await prisma.project.create({
      data: { name: "Saltmere", slug: "saltmere", ownerId: danaId },
    });
    const key = await prisma.apiKey.create({
      data: {
        id: "key-ravi",
        projectId: project.id,
        userId: raviId,
        name: "Ravi's script",
        keyHash: "hash-ravi",
      },
    });
    const client = await prisma.oAuthClient.create({
      data: { clientId: "claude", name: "Claude" },
    });
    const connection = await prisma.mcpConnection.create({
      data: {
        id: "connection-dana",
        clientId: client.id,
        userId: danaId,
        projectId: project.id,
        permissions: "READ_WRITE",
        resource: "http://localhost:3021/v1/mcp/saltmere",
      },
    });
    const entry = (
      id: string,
      actorType: string,
      actorId: string,
      actorUserId: string | null = null,
    ) => ({
      id,
      projectId: project.id,
      operation: "CREATE" as const,
      targetModel: "Entity",
      targetId: "kael",
      actorType,
      actorId,
      actorUserId,
    });
    await prisma.ledgerEntry.createMany({
      data: [
        entry("e1-app", "user", danaId),
        entry("e2-key", "api_key", key.id),
        entry("e3-connection", "oauth_connection", connection.id),
        entry("e4-deleted-key", "api_key", "key-deleted"),
        entry("e5-deleted-user", "user", "user-deleted"),
        entry("e6-already-set", "user", danaId, raviId),
        entry("e7-app", "user", raviId),
      ],
    });
  });

  async function people() {
    const rows = await prisma.ledgerEntry.findMany({
      select: { id: true, actorUserId: true },
      orderBy: { id: "asc" },
    });
    return Object.fromEntries(rows.map((row) => [row.id, row.actorUserId]));
  }

  it("sets the person from the user, the API key's creator, or the connection's user, in batches", async () => {
    const batches: { scanned: number; updated: number }[] = [];

    const result = await backfillActorUsers(prisma, {
      batchSize: 2,
      onBatch: (progress) => batches.push(progress),
    });

    expect(await people()).toEqual({
      "e1-app": danaId,
      "e2-key": raviId,
      "e3-connection": danaId,
      "e4-deleted-key": null,
      "e5-deleted-user": null,
      "e6-already-set": raviId,
      "e7-app": raviId,
    });
    expect(result).toEqual({ scanned: 6, updated: 4 });
    expect(batches).toEqual([
      { scanned: 2, updated: 2 },
      { scanned: 4, updated: 3 },
      { scanned: 6, updated: 4 },
    ]);
  });

  it("changes nothing when it runs again", async () => {
    await backfillActorUsers(prisma, { batchSize: 2 });
    const before = await people();

    const again = await backfillActorUsers(prisma, { batchSize: 2 });

    expect(again).toEqual({ scanned: 2, updated: 0 });
    expect(await people()).toEqual(before);
  });
});
