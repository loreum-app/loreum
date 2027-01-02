import { INestApplication } from "@nestjs/common";
import { TestingModule } from "@nestjs/testing";
import request from "supertest";
import {
  afterAll,
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
} from "vitest";
import { ApiKeysService } from "../api-keys/api-keys.service";
import { PrismaService } from "../prisma/prisma.service";
import {
  cleanDatabase,
  createAuthenticatedUser,
  createTestApp,
} from "../test/helpers";
import { TestMcpClient } from "../test/mcp-client";
import { worldLimits, worldSize } from "./world-size";

const FULL = "This world is full. Delete something before you add more.";

describe("How much a world holds (integration)", () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let module: TestingModule;
  let auth: Awaited<ReturnType<typeof createAuthenticatedUser>>;
  let world: { id: string; slug: string };
  const { bytes } = worldLimits;

  beforeAll(async () => {
    ({ app, prisma, module } = await createTestApp());
  });

  afterAll(async () => {
    await cleanDatabase(prisma);
    await app.close();
  });

  afterEach(() => {
    worldLimits.bytes = bytes;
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
    method: "get" | "post" | "patch" | "put" | "delete",
    path: string,
    body: object = {},
  ) => {
    const req = request(app.getHttpServer())
      [method](`/v1/projects/${world.slug}${path}`)
      .set("Cookie", auth.cookie)
      .set("x-csrf-token", auth.csrfToken);
    return method === "get" ? req : req.send(body);
  };
  const character = (name: string, more: object = {}) =>
    call("post", "/entities", { type: "CHARACTER", name, ...more });
  const size = () => worldSize(prisma, world.id);

  it("counts a text once for what it is long, however well it compresses", async () => {
    await character("Mira").expect(201);
    const before = await size();
    await call("patch", "/entities/mira", {
      backstory: "x".repeat(50_000),
    }).expect(200);
    expect((await size()) - before).toBe(50_000);
  });

  it("counts records without texts, custom fields, and the links in a text", async () => {
    await call("put", "/entity-schemas/CHARACTER", {
      fieldSchema: [{ key: "habits", label: "Habits", type: "textarea" }],
    }).expect(200);
    const empty = await size();
    await character("Mira").expect(201);
    const one = await size();
    expect(one - empty).toBeGreaterThan(600);

    await call("patch", "/entities/mira", {
      character: { customFields: { habits: "y".repeat(1_000) } },
    }).expect(200);
    const fields = await size();
    expect(fields - one).toBeGreaterThan(1_000);

    await call("patch", "/entities/mira", {
      notes: "[[a]]".repeat(100),
    }).expect(200);
    expect((await size()) - fields).toBeGreaterThan(100 * 300);
  });

  it("counts only the world's own records", async () => {
    await character("Mira").expect(201);
    const before = await size();
    const other = (
      await request(app.getHttpServer())
        .post("/v1/projects")
        .set("Cookie", auth.cookie)
        .set("x-csrf-token", auth.csrfToken)
        .send({ name: "Elsewhere" })
        .expect(201)
    ).body;
    await request(app.getHttpServer())
      .post(`/v1/projects/${other.slug}/entities`)
      .set("Cookie", auth.cookie)
      .set("x-csrf-token", auth.csrfToken)
      .send({ type: "CHARACTER", name: "Odo" })
      .expect(201);
    expect(await size()).toBe(before);
  });

  it("refuses to make a full world larger, and saves nothing of the change", async () => {
    await character("Mira").expect(201);
    worldLimits.bytes = await size();

    const made = await character("Odo").expect(400);
    expect(made.body.message).toBe(FULL);
    const changed = await call("patch", "/entities/mira", {
      backstory: "Ran away.",
    }).expect(400);
    expect(changed.body.message).toBe(FULL);

    expect(await prisma.entity.findMany({ select: { name: true } })).toEqual([
      { name: "Mira" },
    ]);
    expect((await call("get", "/entities/mira")).body.backstory).toBeNull();
  });

  it("lets a world that is over the limit be read, made smaller, and edited without growing", async () => {
    await character("Mira", { backstory: "A long tale." }).expect(201);
    await character("Odo").expect(201);
    worldLimits.bytes = 1_000;

    await call("get", "/entities").expect(200);
    await call("patch", "/entities/mira", {
      backstory: "A tall tale.",
    }).expect(200);
    await call("patch", "/entities/mira", { backstory: "A tale." }).expect(200);
    await call("delete", "/entities/odo").expect(204);
    expect(await prisma.entity.count()).toBe(1);
  });

  describe("history", () => {
    const { historyPageBytes } = worldLimits;
    afterEach(() => {
      worldLimits.historyPageBytes = historyPageBytes;
    });

    it("lists changes past what one page holds without their values, which each change has", async () => {
      await character("Mira").expect(201);
      for (const letter of ["a", "b", "c"]) {
        await call("patch", "/entities/mira", {
          backstory: letter.repeat(20_000),
        }).expect(200);
      }
      // Room for the newest change, whose two texts take 40,000 bytes.
      worldLimits.historyPageBytes = 50_000;

      const { body } = await call("get", "/history?limit=3").expect(200);

      expect(body.total).toBe(5);
      const [newest, earlier, oldest] = body.entries;
      expect(newest.afterData.backstory).toBe("c".repeat(20_000));
      expect(newest.changes).toHaveLength(1);
      for (const entry of [earlier, oldest]) {
        expect(entry).toMatchObject({
          afterData: { name: "Mira" },
          changes: [],
          record: { name: "Mira" },
        });
        expect(JSON.stringify(entry).length).toBeLessThan(2_000);
      }
      const one = await call("get", `/history/${earlier.id}`).expect(200);
      expect(one.body.afterData.backstory).toBe("b".repeat(20_000));
    });
  });

  describe("texts that a list would repeat", () => {
    it.each([
      ["/entities", { type: "CHARACTER" }, "name"],
      ["/timeline", { date: "1" }, "name"],
      ["/lore", { content: "" }, "title"],
      ["/storyboard/works", {}, "title"],
      ["/storyboard/plotlines", {}, "name"],
    ])("refuses a %s name above 500 characters", async (path, more, field) => {
      const { body } = await call("post", path, {
        ...more,
        [field]: "x".repeat(501),
      }).expect(400);
      expect(JSON.stringify(body.message)).toContain(
        `${field} must be shorter than or equal to`,
      );
    });

    it("takes a long value in a custom field that is called title", async () => {
      await call("put", "/entity-schemas/CHARACTER", {
        fieldSchema: [{ key: "title", label: "Title", type: "textarea" }],
      }).expect(200);
      await character("Mira", {
        character: { customFields: { title: "x".repeat(600) } },
      }).expect(201);
    });

    it("lists records of a type without the type's description and fields", async () => {
      const type = await call("post", "/entity-types", {
        name: "Weapon",
        description: "What people fight with.",
        fieldSchema: [{ key: "damage", label: "Damage", type: "text" }],
      }).expect(201);
      await call("post", "/entities", {
        type: "ITEM",
        name: "Oar",
        item: { itemTypeId: type.body.id, fields: { damage: "7" } },
      }).expect(201);

      const { body } = await call("get", "/entities").expect(200);

      expect(body[0].item.fields).toEqual({ damage: "7" });
      expect(body[0].item.itemType).toMatchObject({
        id: type.body.id,
        name: "Weapon",
        slug: "weapon",
      });
      expect(body[0].item.itemType).not.toHaveProperty("description");
      expect(body[0].item.itemType).not.toHaveProperty("fieldSchema");
    });

    it("gives the start of a linked record's summary in the public lists", async () => {
      const summary = `${"A smuggler. ".repeat(100)}The end.`;
      const mira = await character("Mira", { summary }).expect(201);
      const odo = await character("Odo", { summary: "A cook." }).expect(201);
      await call("post", "/timeline", {
        name: "Landfall",
        date: "1",
        entitySlugs: ["mira", "odo"],
      }).expect(201);
      await call("post", "/relationships", {
        sourceEntitySlug: mira.body.slug,
        targetEntitySlug: odo.body.slug,
        label: "friend",
        targetLabel: "friend",
      }).expect(201);
      await call("patch", "", { visibility: "PUBLIC" }).expect(200);
      const wiki = (path: string) =>
        request(app.getHttpServer())
          .get(`/v1/worlds/${world.slug}${path}`)
          .expect(200);

      const [event] = (await wiki("/timeline")).body;
      const [tie] = (await wiki("/relationships")).body;

      const [first, second] = event.entities.map(
        ({ entity }: { entity: { summary: string } }) => entity.summary,
      );
      for (const shown of [first, tie.sourceEntity.summary]) {
        expect(shown.startsWith("A smuggler. A smuggler.")).toBe(true);
        expect(shown.length).toBeLessThanOrEqual(301);
        expect(shown.endsWith("…")).toBe(true);
      }
      expect(second).toBe("A cook.");
      expect((await wiki("/entities/mira")).body.summary).toBe(summary);
    });
  });

  it("refuses a batch of an AI app that doesn't fit, whole", async () => {
    const { key } = await module
      .get(ApiKeysService)
      .create(world.id, auth.user.id, { name: "k", permissions: "READ_WRITE" });
    worldLimits.bytes = (await size()) + 5_000;
    const mcp = new TestMcpClient(app, `/v1/mcp/${world.slug}`, key);
    const result = await mcp.call("timeline", {
      create_events: [
        { name: "Landfall", date: "1" },
        { name: "Siege", date: "2", description: "x".repeat(6_000) },
      ],
    });
    expect(result.ok).toBe(false);
    expect(JSON.stringify(result)).toContain(FULL);
    expect(await prisma.timelineEvent.count()).toBe(0);
  });
});
