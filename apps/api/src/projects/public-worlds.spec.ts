import { describe, it, expect, beforeAll, afterAll, beforeEach } from "vitest";
import request from "supertest";
import { INestApplication } from "@nestjs/common";
import { TestingModule } from "@nestjs/testing";
import { PrismaService } from "../prisma/prisma.service";
import {
  createTestApp,
  createAuthenticatedUser,
  cleanDatabase,
} from "../test/helpers";

describe("Public worlds listing (integration)", () => {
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

  beforeEach(async () => {
    await cleanDatabase(prisma);
    const auth = await createAuthenticatedUser(prisma, module);
    for (const [name, visibility] of [
      ["Open Realm", "PUBLIC"],
      ["Hidden Realm", "UNLISTED"],
      ["Secret Realm", "PRIVATE"],
    ] as const) {
      await request(app.getHttpServer())
        .post("/v1/projects")
        .set("Cookie", auth.cookie)
        .set("x-csrf-token", auth.csrfToken)
        .send({ name, visibility, description: `${name} lore` })
        .expect(201);
    }
  });

  it("lists only public worlds; unlisted and private worlds stay out of the directory", async () => {
    const res = await request(app.getHttpServer())
      .get("/v1/worlds")
      .expect(200);

    expect(res.body).toEqual([
      {
        id: expect.any(String),
        name: "Open Realm",
        slug: "open-realm",
        description: "Open Realm lore",
        credit: null,
      },
    ]);
  });

  it("keeps unlisted worlds out of directory search results", async () => {
    const res = await request(app.getHttpServer())
      .get("/v1/worlds?q=realm")
      .expect(200);

    expect(res.body.map((w: { slug: string }) => w.slug)).toEqual([
      "open-realm",
    ]);
  });
});
