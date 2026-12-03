import { describe, it, expect, beforeAll, afterAll, beforeEach } from "vitest";
import { INestApplication } from "@nestjs/common";
import { TestingModule } from "@nestjs/testing";
import { PrismaService } from "../prisma/prisma.service";
import {
  createTestApp,
  createAuthenticatedUser,
  cleanDatabase,
} from "../test/helpers";
import { backfillSlugs } from "./slug-backfill";

/**
 * Fixtures are written with the slugs the old slugify produced: "" and "-1"
 * for names in other scripts, and "padm-amidala" for "Padmé Amidala".
 */
describe("backfillSlugs (integration)", () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let module: TestingModule;
  let ownerId: string;

  beforeAll(async () => {
    ({ app, prisma, module } = await createTestApp());
  });

  afterAll(async () => {
    await cleanDatabase(prisma);
    await app.close();
  });

  beforeEach(async () => {
    await cleanDatabase(prisma);
    ownerId = (await createAuthenticatedUser(prisma, module)).user.id;
  });

  const day = (n: number) => new Date(Date.UTC(2026, 10, n));

  /** Two worlds with broken slugs and one healthy world with content. */
  async function seed() {
    const fortuna = await prisma.project.create({
      data: { name: "Фортуна", slug: "", ownerId, createdAt: day(1) },
    });
    const serial = await prisma.project.create({
      data: { name: "일련번호", slug: "-1", ownerId, createdAt: day(2) },
    });
    const galaxy = await prisma.project.create({
      data: {
        name: "Star Wars",
        slug: "star-wars",
        ownerId,
        createdAt: day(3),
        graphLayout: { "": { x: 1, y: 2 }, "luke-skywalker": { x: 3, y: 4 } },
      },
    });
    const entity = (name: string, slug: string, createdAt: Date) =>
      prisma.entity.create({
        data: {
          projectId: galaxy.id,
          type: "CHARACTER",
          name,
          slug,
          createdAt,
        },
      });
    const ivan = await entity("Иван", "", day(1));
    const ivanToo = await entity("Иван", "-1", day(2));
    // A record that already has the slug a re-slugged one would take.
    await entity("Untitled", "untitled", day(3));
    const dragon = await entity("🐉", "-2", day(4));
    const padme = await entity("Padmé Amidala", "padm-amidala", day(5));
    await entity("Luke Skywalker", "luke-skywalker", day(6));
    const lore = await prisma.loreArticle.create({
      data: {
        projectId: galaxy.id,
        title: "Ахч-То",
        slug: "",
        content: "",
      },
    });
    return { fortuna, serial, galaxy, ivan, ivanToo, dragon, padme, lore };
  }

  async function slugs() {
    const [projects, entities, lore] = await Promise.all([
      prisma.project.findMany({ select: { id: true, slug: true } }),
      prisma.entity.findMany({ select: { id: true, slug: true } }),
      prisma.loreArticle.findMany({ select: { id: true, slug: true } }),
    ]);
    return Object.fromEntries(
      [...projects, ...entities, ...lore].map((r) => [r.id, r.slug]),
    );
  }

  it("reports every broken slug in a dry run and writes nothing", async () => {
    const s = await seed();
    const before = await slugs();

    const changes = await backfillSlugs(prisma, {
      apply: false,
      includeAccented: false,
    });

    expect(changes).toEqual([
      {
        table: "project",
        id: s.fortuna.id,
        projectId: null,
        name: "Фортуна",
        from: "",
        to: "фортуна",
      },
      {
        table: "project",
        id: s.serial.id,
        projectId: null,
        name: "일련번호",
        from: "-1",
        to: "일련번호",
      },
      {
        table: "entity",
        id: s.ivan.id,
        projectId: s.galaxy.id,
        name: "Иван",
        from: "",
        to: "иван",
      },
      {
        table: "entity",
        id: s.ivanToo.id,
        projectId: s.galaxy.id,
        name: "Иван",
        from: "-1",
        to: "иван-1",
      },
      {
        table: "entity",
        id: s.dragon.id,
        projectId: s.galaxy.id,
        name: "🐉",
        from: "-2",
        to: "untitled-1",
      },
      {
        table: "loreArticle",
        id: s.lore.id,
        projectId: s.galaxy.id,
        name: "Ахч-То",
        from: "",
        to: "ахч-то",
      },
    ]);
    expect(await slugs()).toEqual(before);
  });

  it("writes the new slugs and moves the saved graph position, and a second run changes nothing", async () => {
    const s = await seed();

    await backfillSlugs(prisma, { apply: true, includeAccented: false });

    const after = await slugs();
    expect(after[s.fortuna.id]).toBe("фортуна");
    expect(after[s.serial.id]).toBe("일련번호");
    expect(after[s.ivan.id]).toBe("иван");
    expect(after[s.ivanToo.id]).toBe("иван-1");
    expect(after[s.dragon.id]).toBe("untitled-1");
    expect(after[s.lore.id]).toBe("ахч-то");
    expect(after[s.padme.id]).toBe("padm-amidala");

    const galaxy = await prisma.project.findUniqueOrThrow({
      where: { id: s.galaxy.id },
      select: { graphLayout: true },
    });
    expect(galaxy.graphLayout).toEqual({
      иван: { x: 1, y: 2 },
      "luke-skywalker": { x: 3, y: 4 },
    });

    expect(
      await backfillSlugs(prisma, { apply: true, includeAccented: true }),
    ).toEqual([
      {
        table: "entity",
        id: s.padme.id,
        projectId: s.galaxy.id,
        name: "Padmé Amidala",
        from: "padm-amidala",
        to: "padme-amidala",
      },
    ]);
    expect(
      await backfillSlugs(prisma, { apply: true, includeAccented: true }),
    ).toEqual([]);
  });

  it("keeps an accented name's slug when it already matches the name", async () => {
    const galaxy = await prisma.project.create({
      data: { name: "Galaxy", slug: "galaxy", ownerId },
    });
    await prisma.entity.create({
      data: {
        projectId: galaxy.id,
        type: "CHARACTER",
        name: "Padmé Amidala",
        slug: "padme-amidala-2",
      },
    });

    expect(
      await backfillSlugs(prisma, { apply: false, includeAccented: true }),
    ).toEqual([]);
  });
});
