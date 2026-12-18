import { Visibility } from "../world-access/visibility";
import { execFileSync } from "child_process";
import path from "path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { INestApplication } from "@nestjs/common";
import { TestingModule } from "@nestjs/testing";
import { PrismaService } from "../prisma/prisma.service";
import { cleanDatabase, createTestApp } from "../test/helpers";
import { assertTestDatabase } from "../test/db-guard";
import { GalaxyService } from "./galaxy.service";

const apiRoot = path.resolve(__dirname, "../..");

/**
 * The seeded Star Wars world is dated in BBY/ABY values. Its calendar has to
 * place them, or the map's overview and timeline show no events at all.
 */
describe("Seeded Star Wars world on the relationship map (integration)", () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let module: TestingModule;

  beforeAll(async () => {
    ({ app, prisma, module } = await createTestApp());
    await cleanDatabase(prisma);
    assertTestDatabase();
    // The seed is a script; it runs against this suite's test database.
    execFileSync(
      process.execPath,
      [path.join(apiRoot, "node_modules/tsx/dist/cli.mjs"), "prisma/seed.ts"],
      { cwd: apiRoot, env: process.env, stdio: "pipe" },
    );
  }, 120_000);

  afterAll(async () => {
    await cleanDatabase(prisma);
    await app.close();
  });

  it("places every seeded event on the map's timeline", async () => {
    const project = await prisma.project.findUniqueOrThrow({
      where: { slug: "star-wars" },
    });
    const payload = await module
      .get(GalaxyService)
      .build(project, Visibility.all());

    expect(
      payload.events.map((event) => [event.name, event.start, event.end]),
    ).toEqual([
      ["The Jedi Purge (Order 66)", -19, -19],
      ["Destruction of Alderaan", 0, 0],
      ["Battle of Yavin", 0, 0],
      ["Battle of Hoth", 3, 3],
      ["Han Solo frozen in carbonite", 3, 3],
      ['"I am your father"', 3, 3],
      ["Battle of Endor", 4, 4],
      ["Vader's Redemption", 4, 4],
    ]);
    expect(payload.range).toEqual({ start: -19, end: 4 });
  });
});
