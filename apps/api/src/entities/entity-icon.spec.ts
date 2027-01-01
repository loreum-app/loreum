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

describe("A record's own icon (integration)", () => {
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

  function call(
    method: "get" | "post" | "patch",
    path: string,
    body: object = {},
  ) {
    const req = request(app.getHttpServer())
      [method](`/v1/projects/${world.slug}${path}`)
      .set("Cookie", auth.cookie)
      .set("x-csrf-token", auth.csrfToken);
    return method === "get" ? req : req.send(body);
  }

  const createFireball = (icon?: string) =>
    call("post", "/entities", { type: "ITEM", name: "Fireball", icon }).expect(
      201,
    );
  const icon = async () =>
    (await call("get", "/entities/fireball").expect(200)).body.icon;

  it("is saved with a new record and shown in the list of records", async () => {
    await createFireball("flame");
    await call("post", "/entities", { type: "ITEM", name: "Frost" }).expect(
      201,
    );

    const list = await call("get", "/entities").expect(200);
    expect(
      list.body.map((record: { name: string; icon: string | null }) => [
        record.name,
        record.icon,
      ]),
    ).toEqual([
      ["Fireball", "flame"],
      ["Frost", null],
    ]);
  });

  it("changes, clears, and comes back with an undo", async () => {
    await createFireball("flame");
    await call("patch", "/entities/fireball", { icon: "sword" }).expect(200);
    expect(await icon()).toBe("sword");

    const cleared = await call("patch", "/entities/fireball", {
      icon: null,
    }).expect(200);
    expect(cleared.body.icon).toBeNull();

    await call(
      "post",
      `/history/${cleared.headers["loreum-history-entry"]}/undo`,
    ).expect(200);
    expect(await icon()).toBe("sword");
  });

  it("keeps the icon when another field is saved", async () => {
    await createFireball("flame");
    await call("patch", "/entities/fireball", { summary: "Burns" }).expect(200);
    expect(await icon()).toBe("flame");
  });

  it("refuses a name longer than an icon's can be", async () => {
    await call("post", "/entities", {
      type: "ITEM",
      name: "Fireball",
      icon: "x".repeat(65),
    }).expect(400);
  });

  it("is in the project's export", async () => {
    await createFireball("flame");
    const res = await call("get", "/export").expect(200);
    const text = JSON.stringify(res.body);
    expect(text).toContain('"icon":"flame"');
  });

  it("is set and cleared through MCP", async () => {
    const key = await module
      .get(ApiKeysService)
      .create(world.id, auth.user.id, {
        name: "rw",
        permissions: "READ_WRITE",
      });
    const mcp = new TestMcpClient(app, `/v1/mcp/${world.slug}`, key.key);
    await mcp.run("create_entity", {
      type: "ITEM",
      name: "Fireball",
      icon: "flame",
    });
    const read = async () =>
      (
        await mcp.run<{ icon: string | null }>("get_entity", {
          entitySlug: "fireball",
        })
      ).data.icon;
    expect(await read()).toBe("flame");

    await mcp.run("update_entity", { entitySlug: "fireball", icon: null });
    // Tool answers leave empty fields out.
    expect(await read()).toBeUndefined();
  });
});
