import { describe, it, expect, beforeAll, afterAll, beforeEach } from "vitest";
import { readFileSync } from "fs";
import path from "path";
import pg from "pg";
import { INestApplication } from "@nestjs/common";
import { createTestApp, cleanDatabase } from "../test/helpers";
import { PrismaService } from "../prisma/prisma.service";

const MIGRATION = path.resolve(
  __dirname,
  "../../prisma/migrations/20261202000000_entity_ref_target_ids/migration.sql",
);

/**
 * Migration 20261202000000 rewrites entity_ref targets stored by slug into
 * ids. The test database already has it applied, so legacy rows are written
 * afterwards and the migration's SQL is run again over them.
 */
describe("entity_ref target migration (integration)", () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let projectId: string;
  let otherProjectId: string;

  async function runMigration() {
    const client = new pg.Client({
      connectionString: process.env.DATABASE_URL,
    });
    await client.connect();
    try {
      await client.query(readFileSync(MIGRATION, "utf8"));
    } finally {
      await client.end();
    }
  }

  beforeAll(async () => {
    ({ app, prisma } = await createTestApp());
  });

  afterAll(async () => {
    await cleanDatabase(prisma);
    await app.close();
  });

  beforeEach(async () => {
    await cleanDatabase(prisma);
    const owner = await prisma.user.create({
      data: { email: "owner@example.com", name: "Owner", username: "owner" },
    });
    const create = (name: string, slug: string) =>
      prisma.project.create({ data: { name, slug, ownerId: owner.id } });
    projectId = (await create("Stat World", "stat-world")).id;
    otherProjectId = (await create("Other World", "other-world")).id;
  });

  it("turns built-in slugs into type names and custom type slugs into that project's type id", async () => {
    const weapons = await prisma.itemType.create({
      data: { projectId, name: "Weapons", slug: "weapons" },
    });
    // Same slug in another project: must not be picked up.
    await prisma.itemType.create({
      data: { projectId: otherProjectId, name: "Weapons", slug: "weapons" },
    });
    const ships = await prisma.itemType.create({
      data: {
        projectId,
        name: "Starships",
        slug: "starships",
        fieldSchema: [
          { key: "hull", label: "Hull", type: "text" },
          {
            key: "captain",
            label: "Captain",
            type: "entity_ref",
            entityTypeSlug: "characters",
          },
          {
            key: "main_gun",
            label: "Main gun",
            type: "entity_ref",
            entityTypeSlug: "weapons",
          },
          {
            key: "mascot",
            label: "Mascot",
            type: "entity_ref",
            entityTypeSlug: "pets",
          },
        ],
      },
    });
    await prisma.entityFieldSchema.create({
      data: {
        projectId,
        entityType: "CHARACTER",
        fieldSchema: [
          {
            key: "home",
            label: "Home",
            type: "entity_ref",
            entityTypeSlug: "locations",
          },
        ],
      },
    });

    await runMigration();

    const migratedShips = await prisma.itemType.findUniqueOrThrow({
      where: { id: ships.id },
    });
    expect(migratedShips.fieldSchema).toEqual([
      { key: "hull", label: "Hull", type: "text" },
      {
        key: "captain",
        label: "Captain",
        type: "entity_ref",
        entityTypeId: "CHARACTER",
      },
      {
        key: "main_gun",
        label: "Main gun",
        type: "entity_ref",
        entityTypeId: weapons.id,
      },
      { key: "mascot", label: "Mascot", type: "entity_ref" },
    ]);
    const characterSchema = await prisma.entityFieldSchema.findUniqueOrThrow({
      where: { projectId_entityType: { projectId, entityType: "CHARACTER" } },
    });
    expect(characterSchema.fieldSchema).toEqual([
      {
        key: "home",
        label: "Home",
        type: "entity_ref",
        entityTypeId: "LOCATION",
      },
    ]);
  });
});
