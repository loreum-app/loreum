import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { INestApplication } from "@nestjs/common";
import type { TestingModule } from "@nestjs/testing";
import request from "supertest";
import { ApiKeysService } from "../../api-keys/api-keys.service";
import { PrismaService } from "../../prisma/prisma.service";
import { ProjectsService } from "../../projects/projects.service";
import {
  cleanDatabase,
  createAuthenticatedUser,
  createTestApp,
} from "../../test/helpers";
import { TestMcpClient } from "../../test/mcp-client";

describe("Era and tag colors (integration)", () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let module: TestingModule;
  let owner: Awaited<ReturnType<typeof createAuthenticatedUser>>;
  let root: string;
  let mcp: TestMcpClient;

  beforeAll(async () => {
    ({ app, prisma, module } = await createTestApp());
    await cleanDatabase(prisma);
    owner = await createAuthenticatedUser(prisma, module);
    const world = await module
      .get(ProjectsService)
      .create(owner.user.id, { name: "Saltmere" });
    root = `/v1/projects/${world.slug}`;
    const { key } = await module
      .get(ApiKeysService)
      .create(world.id, owner.user.id, { name: "key" });
    mcp = new TestMcpClient(app, `/v1/mcp/${world.slug}`, key);
    await send("post", "/tags", { name: "Sea", color: "#3366cc" }).expect(201);
    await send("post", "/timeline/eras", {
      name: "Dawn",
      startDate: 1,
      endDate: 2,
      color: "#3366CC",
    }).expect(201);
  });

  afterAll(async () => {
    await cleanDatabase(prisma);
    await app.close();
  });

  const send = (method: "post" | "patch", path: string, body: object) =>
    request(app.getHttpServer())
      [method](root + path)
      .set("Cookie", owner.cookie)
      .set("x-csrf-token", owner.csrfToken)
      .send(body);

  const stored = async () => ({
    tags: await prisma.tag.findMany({ select: { name: true, color: true } }),
    eras: await prisma.era.findMany({ select: { name: true, color: true } }),
  });

  it.each(["red", "#36c", "#3366cc;color:red", ""])(
    "refuses %j, which isn't a six-digit hex color",
    async (color) => {
      const before = await stored();
      const era = { name: "Dusk", startDate: 3, endDate: 4, color };

      const statuses = [
        await send("post", "/tags", { name: "Land", color }),
        await send("patch", "/tags/Sea", { color }),
        await send("post", "/timeline/eras", era),
        await send("patch", "/timeline/eras/dawn", { color }),
      ].map(({ status }) => status);
      const saved = [
        await mcp.run("create_tag", { name: "Land", color }),
        await mcp.run("update_tag", { tag: "Sea", color }),
        await mcp.run("create_era", era),
        await mcp.run("update_era", { eraSlug: "dawn", color }),
      ].map(({ ok }) => ok);

      expect(statuses).toEqual([400, 400, 400, 400]);
      expect(saved).toEqual([false, false, false, false]);
      expect(await stored()).toEqual(before);
    },
  );

  it("takes a new hex color, and a change that leaves the color out", async () => {
    await send("patch", "/tags/Sea", { color: "#00ff00" }).expect(200);
    await send("patch", "/timeline/eras/dawn", { name: "Dawn" }).expect(200);

    expect(await stored()).toEqual({
      tags: [{ name: "Sea", color: "#00ff00" }],
      eras: [{ name: "Dawn", color: "#3366CC" }],
    });
  });
});
