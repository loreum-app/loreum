import type { INestApplication } from "@nestjs/common";
import type { TestingModule } from "@nestjs/testing";
import request from "supertest";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import type {
  FieldDefinition,
  WorldKind,
  WorldTemplateSummary,
} from "@loreum/types";
import { PrismaService } from "../prisma/prisma.service";
import {
  cleanDatabase,
  createAuthenticatedUser,
  createTestApp,
} from "../test/helpers";

/** What the 5e template sets up while quests are on; templates.spec.ts has them off. */
describe("The 5e campaign template with quests (integration)", () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let module: TestingModule;
  let auth: Awaited<ReturnType<typeof createAuthenticatedUser>>;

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
    auth = await createAuthenticatedUser(prisma, module);
  });

  /** A new world's custom types, and what its Sessions' Quest field refers to. */
  async function setupOf(kind?: WorldKind) {
    const world = await request(app.getHttpServer())
      .post("/v1/templates/5e-campaign/worlds")
      .set("Cookie", auth.cookie)
      .set("x-csrf-token", auth.csrfToken)
      .send({ name: "Lost Mine", kind })
      .expect(201);
    const types = await prisma.itemType.findMany({
      where: { projectId: world.body.id as string },
      orderBy: { name: "asc" },
    });
    const sessions = types.find((type) => type.slug === "sessions")!;
    const quest = (sessions.fieldSchema as unknown as FieldDefinition[]).find(
      (field) => field.key === "quest",
    )!;
    return {
      types: types.map((type) => type.name),
      questTarget:
        types.find((type) => type.id === quest.entityTypeId)?.name ??
        quest.entityTypeId,
    };
  }

  it("makes no Quests type, and a session's Quest field refers to a quest", async () => {
    expect(await setupOf()).toEqual({
      types: ["Creatures", "Equipment", "Sessions", "Spells"],
      questTarget: "QUEST",
    });
  });

  it("still makes the Quests type in a story, which can't have quests", async () => {
    expect(await setupOf("STORY")).toEqual({
      types: ["Creatures", "Equipment", "Quests", "Sessions", "Spells"],
      questTarget: "Quests",
    });
  });

  it("lists the template without the Quests type", async () => {
    const res = await request(app.getHttpServer())
      .get("/v1/templates")
      .set("Cookie", auth.cookie)
      .expect(200);

    const campaign = (res.body as WorldTemplateSummary[]).find(
      (template) => template.key === "5e-campaign",
    )!;
    expect(campaign.customTypes.map((type) => type.name)).toEqual([
      "Spells",
      "Equipment",
      "Creatures",
      "Sessions",
    ]);
  });
});
