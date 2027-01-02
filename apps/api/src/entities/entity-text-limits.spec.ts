import { INestApplication } from "@nestjs/common";
import { TestingModule } from "@nestjs/testing";
import request from "supertest";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { ApiKeysService } from "../api-keys/api-keys.service";
import { PrismaService } from "../prisma/prisma.service";
import {
  cleanDatabase,
  createAuthenticatedUser,
  createTestApp,
} from "../test/helpers";
import { TestMcpClient } from "../test/mcp-client";

const TOO_LONG = "x".repeat(100_001);

describe("How much text a world's records hold (integration)", () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let module: TestingModule;
  let auth: Awaited<ReturnType<typeof createAuthenticatedUser>>;
  let world: { id: string; slug: string };

  beforeAll(async () => {
    ({ app, prisma, module } = await createTestApp());
  });

  afterAll(async () => {
    await cleanDatabase(prisma);
    await app.close();
  });

  beforeEach(async () => {
    await cleanDatabase(prisma);
    auth = await createAuthenticatedUser(prisma, module);
    world = (
      await request(app.getHttpServer())
        .post("/v1/projects")
        .set("Cookie", auth.cookie)
        .set("x-csrf-token", auth.csrfToken)
        .send({ name: "Reach" })
    ).body;
  });

  const call = (
    method: "get" | "post" | "patch" | "put",
    path: string,
    body: object = {},
  ) => {
    const req = request(app.getHttpServer())
      [method](`/v1/projects/${world.slug}${path}`)
      .set("Cookie", auth.cookie)
      .set("x-csrf-token", auth.csrfToken);
    return method === "get" ? req : req.send(body);
  };
  const mira = { type: "CHARACTER", name: "Mira" };

  it.each(["description", "backstory", "secrets", "notes"])(
    "refuses a character's %s above 100,000 characters, when it is made and when it is changed",
    async (field) => {
      await call("post", "/entities", { ...mira, [field]: TOO_LONG }).expect(
        400,
      );
      await call("post", "/entities", mira).expect(201);
      await call("patch", "/entities/mira", { [field]: TOO_LONG }).expect(400);
      await call("patch", "/entities/mira", {
        [field]: "x".repeat(100_000),
      }).expect(200);
    },
  );

  it("refuses a text above 100,000 characters in a field without a limit of its own", async () => {
    const { body } = await call("post", "/timeline", {
      name: "Landfall",
      date: "1",
      description: TOO_LONG,
    }).expect(400);
    expect(body.message).toEqual([
      "description must be shorter than or equal to 100000 characters",
    ]);
  });

  it("refuses a null character, which can't be saved, in a text, a custom field, an address, and a search", async () => {
    const refused = {
      statusCode: 400,
      message: "A text has a character that can't be saved (U+0000).",
    };
    await call("put", "/entity-schemas/CHARACTER", {
      fieldSchema: [{ key: "habits", label: "Habits", type: "textarea" }],
    }).expect(200);

    for (const response of [
      await call("post", "/entities", { ...mira, summary: "salt\0" }),
      await call("post", "/entities", {
        ...mira,
        character: { customFields: { habits: "salt\0" } },
      }),
      await call("get", "/entities/mira%00"),
      await request(app.getHttpServer()).get("/v1/worlds?q=salt%00"),
    ]) {
      expect(response.body).toEqual(refused);
      expect(response.status).toBe(400);
    }
    expect((await call("get", "/entities")).body).toEqual([]);
  });

  it("refuses custom fields that hold more than 100,000 characters together", async () => {
    await call("put", "/entity-schemas/CHARACTER", {
      fieldSchema: [
        { key: "habits", label: "Habits", type: "textarea" },
        { key: "fears", label: "Fears", type: "textarea" },
      ],
    }).expect(200);
    const half = "x".repeat(60_000);
    const { body } = await call("post", "/entities", {
      ...mira,
      character: { customFields: { habits: half, fears: half } },
    }).expect(400);
    expect(body.message).toBe(
      "The fields of one record can hold at most 100000 characters together.",
    );
  });

  it("lists records without their long texts, and says which have a description", async () => {
    await call("post", "/entities", {
      ...mira,
      summary: "A smuggler.",
      description: "Grew up on the docks.",
      backstory: "Ran away.",
      secrets: "Is the heir.",
      notes: "Rework.",
    }).expect(201);
    await call("post", "/entities", { ...mira, name: "Odo" }).expect(201);

    const { body } = await call("get", "/entities").expect(200);
    expect(
      body.map((row: { name: string; summary: string | null }) => [
        row.name,
        row.summary,
        (row as { hasDescription?: boolean }).hasDescription,
      ]),
    ).toEqual([
      ["Mira", "A smuggler.", true],
      ["Odo", null, false],
    ]);
    for (const text of [
      "description",
      "backstory",
      "secrets",
      "notes",
      "sections",
    ]) {
      expect(body[0]).not.toHaveProperty(text);
    }
    const one = await call("get", "/entities/mira").expect(200);
    expect(one.body.description).toBe("Grew up on the docks.");
  });

  it("refuses a text that is too long from an AI app", async () => {
    const { key } = await module
      .get(ApiKeysService)
      .create(world.id, auth.user.id, { name: "k", permissions: "READ_WRITE" });
    const mcp = new TestMcpClient(app, `/v1/mcp/${world.slug}`, key);
    const result = await mcp.call("timeline", {
      create_events: [{ name: "Landfall", description: TOO_LONG }],
    });
    expect(result.ok).toBe(false);
    expect(await prisma.timelineEvent.count()).toBe(0);
  });
});
