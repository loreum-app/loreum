import { describe, it, expect, beforeAll, afterAll, beforeEach } from "vitest";
import { INestApplication } from "@nestjs/common";
import { TestingModule } from "@nestjs/testing";
import { PrismaService } from "../prisma/prisma.service";
import {
  createTestApp,
  createAuthenticatedUser,
  cleanDatabase,
} from "../test/helpers";
import { backfillNameSlugs } from "./name-slug-backfill";

/** Fixtures are other names stored before their slug form was stored. */
describe("backfillNameSlugs (integration)", () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let module: TestingModule;
  let entityId: string;

  beforeAll(async () => {
    ({ app, prisma, module } = await createTestApp());
  });

  afterAll(async () => {
    await cleanDatabase(prisma);
    await app.close();
  });

  beforeEach(async () => {
    await cleanDatabase(prisma);
    const ownerId = (await createAuthenticatedUser(prisma, module)).user.id;
    const project = await prisma.project.create({
      data: { name: "Galaxy", slug: "galaxy", ownerId },
    });
    entityId = (
      await prisma.entity.create({
        data: {
          projectId: project.id,
          type: "CHARACTER",
          name: "Anakin Skywalker",
          slug: "anakin-skywalker",
        },
      })
    ).id;
    await prisma.entityName.createMany({
      data: [
        { entityId, name: "Darth Vader", position: 0 },
        { entityId, name: "Padmé's Ani", position: 1 },
        { entityId, name: "Lord Vader", slug: "lord-vader", position: 2 },
      ],
    });
  });

  async function storedSlugs() {
    return prisma.entityName.findMany({
      where: { entityId },
      orderBy: { position: "asc" },
      select: { name: true, slug: true },
    });
  }

  it("lists the slugs it would store without writing them in a dry run", async () => {
    const changes = await backfillNameSlugs(prisma, { apply: false });

    expect(changes).toEqual([
      { id: expect.any(String), name: "Darth Vader", slug: "darth-vader" },
      { id: expect.any(String), name: "Padmé's Ani", slug: "padmes-ani" },
    ]);
    expect(await storedSlugs()).toEqual([
      { name: "Darth Vader", slug: null },
      { name: "Padmé's Ani", slug: null },
      { name: "Lord Vader", slug: "lord-vader" },
    ]);
  });

  it("stores the slug form of every name without one, and finds nothing left on a second run", async () => {
    await backfillNameSlugs(prisma, { apply: true });

    expect(await storedSlugs()).toEqual([
      { name: "Darth Vader", slug: "darth-vader" },
      { name: "Padmé's Ani", slug: "padmes-ani" },
      { name: "Lord Vader", slug: "lord-vader" },
    ]);
    expect(await backfillNameSlugs(prisma, { apply: true })).toEqual([]);
  });
});
