import type { INestApplication } from "@nestjs/common";
import type { TestingModule } from "@nestjs/testing";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { PrismaService } from "../prisma/prisma.service";
import {
  cleanDatabase,
  createAuthenticatedUser,
  createTestApp,
} from "../test/helpers";
import { ApiKeysService, MAX_LIVE_KEYS } from "./api-keys.service";

describe("Number of API keys (integration)", () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let module: TestingModule;
  let apiKeys: ApiKeysService;
  let userId: string;
  let projectId: string;

  beforeAll(async () => {
    ({ app, prisma, module } = await createTestApp());
    apiKeys = app.get(ApiKeysService);
  });

  afterAll(async () => {
    await app.close();
  });

  beforeEach(async () => {
    await cleanDatabase(prisma);
    userId = (await createAuthenticatedUser(prisma, module)).user.id;
    projectId = (
      await prisma.project.create({
        data: { name: "Keys", slug: "keys", ownerId: userId },
      })
    ).id;
  });

  /** Gives the user `count` keys for the world. */
  async function haveKeys(count: number, expiresAt?: Date) {
    await prisma.apiKey.createMany({
      data: Array.from({ length: count }, (_, i) => ({
        projectId,
        userId,
        name: `Key ${i}`,
        keyHash: `hash-${i}`,
        expiresAt,
      })),
    });
  }

  const newKey = (user = userId) =>
    apiKeys.create(projectId, user, { name: "New" });

  it("refuses a key past 50 live ones, and makes one again once one is revoked", async () => {
    expect(MAX_LIVE_KEYS).toBe(50);
    await haveKeys(49);
    const last = await newKey();

    await expect(newKey()).rejects.toMatchObject({
      status: 409,
      message:
        "You have 50 API keys for this world. Revoke one you no longer use, then make a new one.",
    });
    await apiKeys.revoke(last.id, projectId);
    await newKey();

    expect(await apiKeys.listByProject(projectId)).toHaveLength(50);
  });

  it("makes no more than the limit when many are asked for at once", async () => {
    await haveKeys(47);

    const answers = await Promise.allSettled(
      Array.from({ length: 8 }, () => newKey()),
    );

    expect(answers.filter((a) => a.status === "fulfilled")).toHaveLength(3);
  });

  it("doesn't count expired keys or another member's", async () => {
    await haveKeys(50, new Date(Date.now() - 1000));
    const other = await createAuthenticatedUser(prisma, module, {
      email: "other@example.com",
    });

    await newKey();
    await newKey(other.user.id);

    expect(await prisma.apiKey.count({ where: { name: "New" } })).toBe(2);
  });
});
