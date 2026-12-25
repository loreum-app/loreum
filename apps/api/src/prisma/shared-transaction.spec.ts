import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { cleanDatabase } from "../test/helpers";
import { PrismaService } from "./prisma.service";

const OPTIONS = { maxWait: 5_000, timeout: 10_000 };

describe("Shared transaction (integration)", () => {
  const prisma = new PrismaService();

  const createUser = () =>
    prisma.user.create({
      data: { email: "odalys@example.com", username: "odalys" },
    });

  beforeEach(() => cleanDatabase(prisma));

  afterAll(async () => {
    await cleanDatabase(prisma);
    await prisma.onModuleDestroy();
  });

  it("shows a raw query what the transaction has written so far", async () => {
    const found = await prisma.runInSharedTransaction(async () => {
      await createUser();
      return prisma.$queryRaw<{ username: string }[]>`
        SELECT "username" FROM "users"`;
    }, OPTIONS);
    expect(found).toEqual([{ username: "odalys" }]);
  });

  it("takes a raw write back with the transaction", async () => {
    await createUser();
    await expect(
      prisma.runInSharedTransaction(async () => {
        await prisma.$executeRaw`UPDATE "users" SET "username" = 'changed'`;
        throw new Error("stop");
      }, OPTIONS),
    ).rejects.toThrow("stop");
    expect(await prisma.user.findMany({ select: { username: true } })).toEqual([
      { username: "odalys" },
    ]);
  });
});
