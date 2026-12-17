import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { execFileSync } from "child_process";
import { readFileSync } from "fs";
import path from "path";
import { INestApplication } from "@nestjs/common";
import { TestingModule } from "@nestjs/testing";
import { PrismaService } from "../prisma/prisma.service";
import { ProjectsService } from "../projects/projects.service";
import {
  createTestApp,
  createAuthenticatedUser,
  cleanDatabase,
} from "../test/helpers";
import { assertTestDatabase } from "../test/db-guard";

/*
 * The backfill that sets an event's location from its location participant.
 * It only fills empty locations, so it runs here against the migrated test
 * database, twice, to check that a second run changes nothing.
 */

const apiRoot = path.resolve(__dirname, "../..");

const BACKFILL = readFileSync(
  path.resolve(
    __dirname,
    "../../prisma/migrations/20261230000200_event_locations_backfill/migration.sql",
  ),
  "utf8",
);

describe("event locations backfill", () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let module: TestingModule;

  beforeAll(async () => {
    ({ app, prisma, module } = await createTestApp());
  });

  afterAll(async () => {
    await cleanDatabase(prisma);
    await app.close();
  });

  it("sets the location of events with exactly one location participant, and leaves the rest", async () => {
    await cleanDatabase(prisma);
    const { user } = await createAuthenticatedUser(prisma, module);
    const project = await module
      .get(ProjectsService)
      .create(user.id, { name: "Backfill World" });
    const entity = (name: string, type: "LOCATION" | "CHARACTER") =>
      prisma.entity.create({
        data: { projectId: project.id, name, slug: name.toLowerCase(), type },
      });
    const naboo = await entity("Naboo", "LOCATION");
    const scarif = await entity("Scarif", "LOCATION");
    const jedha = await entity("Jedha", "LOCATION");
    const endor = await entity("Endor", "LOCATION");
    const luke = await entity("Luke", "CHARACTER");
    let sortOrder = 0;
    const event = (name: string, entityIds: string[], locationId?: string) =>
      prisma.timelineEvent.create({
        data: {
          projectId: project.id,
          name,
          date: "0",
          sortOrder: sortOrder++,
          locationId,
          entities: { create: entityIds.map((entityId) => ({ entityId })) },
        },
      });
    const battleOfNaboo = await event("Battle of Naboo", [luke.id, naboo.id]);
    const twoPlanets = await event("Scarif and Jedha", [scarif.id, jedha.id]);
    const noPlace = await event("A speech", [luke.id]);
    const alreadySet = await event("Endor", [naboo.id], endor.id);

    await prisma.$executeRawUnsafe(BACKFILL);
    await prisma.$executeRawUnsafe(BACKFILL);

    const locations = await prisma.timelineEvent.findMany({
      orderBy: { sortOrder: "asc" },
      select: { id: true, locationId: true },
    });
    expect(locations).toEqual([
      { id: battleOfNaboo.id, locationId: naboo.id },
      { id: twoPlanets.id, locationId: null },
      { id: noPlace.id, locationId: null },
      { id: alreadySet.id, locationId: endor.id },
    ]);
  });

  it("sets the location of an event the old release saved after the migration, when the backfill script runs", async () => {
    await cleanDatabase(prisma);
    assertTestDatabase();
    const { user } = await createAuthenticatedUser(prisma, module);
    const project = await module
      .get(ProjectsService)
      .create(user.id, { name: "Rerun World" });
    const hoth = await prisma.entity.create({
      data: {
        projectId: project.id,
        name: "Hoth",
        slug: "hoth",
        type: "LOCATION",
      },
    });
    // As 0.11 saves it: the place is a participant and the event has no location.
    const battle = await prisma.timelineEvent.create({
      data: {
        projectId: project.id,
        name: "Battle of Hoth",
        date: "3",
        sortOrder: 1,
        entities: { create: [{ entityId: hoth.id }] },
      },
    });

    execFileSync(
      process.execPath,
      [
        path.join(apiRoot, "node_modules/tsx/dist/cli.mjs"),
        "prisma/backfill-event-locations.ts",
      ],
      { cwd: apiRoot, env: process.env, stdio: "pipe" },
    );

    const saved = await prisma.timelineEvent.findUniqueOrThrow({
      where: { id: battle.id },
      select: { locationId: true },
    });
    expect(saved.locationId).toBe(hoth.id);
  }, 60_000);
});
