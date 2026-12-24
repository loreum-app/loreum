import {
  describe,
  it,
  expect,
  beforeAll,
  afterAll,
  beforeEach,
  afterEach,
  vi,
} from "vitest";
import request from "supertest";
import { INestApplication } from "@nestjs/common";
import { TestingModule } from "@nestjs/testing";
import type { AdminMetrics } from "@loreum/types";
import { PrismaService } from "../prisma/prisma.service";
import { AppConfig } from "../config/app.config";
import {
  createTestApp,
  createAuthenticatedUser,
  cleanDatabase,
} from "../test/helpers";

// A Wednesday. Its week starts on Monday 2026-06-15; the 26 weeks shown start
// on Monday 2025-12-22. "Last 7 days" starts 2026-06-10T12:00Z, "last 30 days"
// 2026-05-18T12:00Z, and the 30 days before that start 2026-04-18T12:00Z.
const NOW = new Date("2026-06-17T12:00:00Z");

describe("Admin metrics (integration)", () => {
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
    vi.useFakeTimers({ now: NOW, toFake: ["Date"] });
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  const getMetrics = (cookie?: string) => {
    const req = request(app.getHttpServer()).get("/v1/admin/metrics");
    return cookie ? req.set("Cookie", cookie) : req;
  };

  async function signInAdmin() {
    const admin = await createAuthenticatedUser(prisma, module, {
      email: "admin@example.com",
    });
    await prisma.user.update({
      where: { id: admin.user.id },
      data: {
        username: "admin",
        roles: ["USER", "ADMIN"],
        createdAt: new Date("2026-01-05T10:00:00Z"),
        accounts: {
          create: { provider: "google", providerAccountId: "g-admin" },
        },
      },
    });
    return admin;
  }

  async function createUser(
    username: string,
    createdAt: string,
    lastActiveAt: string | null,
    providers: string[],
  ) {
    return prisma.user.create({
      data: {
        email: `${username}@example.com`,
        username,
        createdAt: new Date(createdAt),
        lastActiveAt: lastActiveAt ? new Date(lastActiveAt) : null,
        accounts: {
          create: providers.map((provider) => ({
            provider,
            providerAccountId: `${provider}-${username}`,
          })),
        },
      },
    });
  }

  async function createWorld(
    ownerId: string,
    name: string,
    slug: string,
    visibility: "PUBLIC" | "PRIVATE" | "UNLISTED",
    createdAt: string,
    entityCount: number,
  ) {
    const world = await prisma.project.create({
      data: {
        ownerId,
        name,
        slug,
        visibility,
        createdAt: new Date(createdAt),
      },
    });
    await prisma.entity.createMany({
      data: Array.from({ length: entityCount }, (_, i) => ({
        projectId: world.id,
        type: "CHARACTER" as const,
        name: `${name} character ${i + 1}`,
        slug: `${slug}-character-${i + 1}`,
      })),
    });
    return world;
  }

  async function recordChanges(
    projectId: string,
    actor: { type: "user" | "api_key" | "oauth_connection"; id: string },
    createdAt: string,
    count: number,
  ) {
    await prisma.ledgerEntry.createMany({
      data: Array.from({ length: count }, (_, i) => ({
        projectId,
        operation: "CREATE" as const,
        targetModel: "Entity",
        targetId: `target-${i}`,
        actorType: actor.type,
        actorId: actor.id,
        createdAt: new Date(createdAt),
      })),
    });
  }

  it("counts everyone who wrote in one history entry as someone who made changes", async () => {
    const admin = await signInAdmin();
    const [ada, ben] = await Promise.all(
      ["ada", "ben"].map((name) =>
        createAuthenticatedUser(prisma, module, {
          email: `${name}@example.com`,
        }),
      ),
    );
    const world = await prisma.project.create({
      data: { name: "Shared", slug: "shared", ownerId: ada!.user.id },
    });
    await prisma.ledgerEntry.create({
      data: {
        projectId: world.id,
        operation: "UPDATE",
        targetModel: "LoreArticle",
        targetId: "tides",
        actorType: "user",
        actorId: ada!.user.id,
        actorUserId: ada!.user.id,
        contributorUserIds: [ada!.user.id, ben!.user.id],
        createdAt: new Date(NOW.getTime() - 60 * 60_000),
      },
    });

    const res = await getMetrics(admin.cookie).expect(200);

    expect(res.body.usersWhoMadeChanges.last7Days.current).toBe(2);
  });

  it("refuses an anonymous request with 401", async () => {
    await getMetrics().expect(401);
  });

  it("refuses a signed-in account without the admin role with 403", async () => {
    const member = await createAuthenticatedUser(prisma, module);
    await getMetrics(member.cookie).expect(403);
  });

  describe("with a small known history", () => {
    let adminCookie: string;

    beforeEach(async () => {
      adminCookie = (await signInAdmin()).cookie;

      // Ada signed up 3 days ago; Ben 12 days ago; Cy 47 days ago; Dee in
      // February and has not been back since the app started recording it.
      // Dee signs in with Microsoft, which the server no longer offers.
      const ada = await createUser(
        "ada",
        "2026-06-14T09:00:00Z",
        "2026-06-16T09:00:00Z",
        ["google"],
      );
      const ben = await createUser(
        "ben",
        "2026-06-05T09:00:00Z",
        "2026-06-06T09:00:00Z",
        ["discord"],
      );
      const cy = await createUser(
        "cy",
        "2026-05-01T09:00:00Z",
        "2026-06-10T09:00:00Z",
        ["google"],
      );
      const dee = await createUser("dee", "2026-02-01T09:00:00Z", null, [
        "microsoft",
      ]);

      const publicWorld = await createWorld(
        ada.id,
        "Public World",
        "public-world",
        "PUBLIC",
        "2026-06-14T10:00:00Z",
        12,
      );
      const secretWorld = await createWorld(
        ben.id,
        "Secret World",
        "secret-world",
        "PRIVATE",
        "2026-06-05T10:00:00Z",
        50,
      );
      // Ada credits her world to a pen name; Dee's world credits no one.
      await prisma.project.update({
        where: { id: publicWorld.id },
        data: { creditKind: "CUSTOM", creditName: "A. Q. Lark" },
      });
      const openWorld = await createWorld(
        dee.id,
        "Open Atlas",
        "open-atlas",
        "PUBLIC",
        "2026-06-12T10:00:00Z",
        2,
      );
      const unlistedWorld = await createWorld(
        cy.id,
        "Unlisted World",
        "unlisted-world",
        "UNLISTED",
        "2026-05-02T10:00:00Z",
        3,
      );

      const client = await prisma.oAuthClient.create({
        data: { clientId: "claude-client", name: "Claude" },
      });
      const adaConnection = await prisma.mcpConnection.create({
        data: {
          clientId: client.id,
          userId: ada.id,
          projectId: publicWorld.id,
          permissions: "READ_WRITE",
          resource: "http://localhost:3021/mcp/public-world",
          createdAt: new Date("2026-06-15T09:00:00Z"),
        },
      });
      await prisma.mcpConnection.create({
        data: {
          clientId: client.id,
          userId: ben.id,
          projectId: secretWorld.id,
          permissions: "READ_WRITE",
          resource: "http://localhost:3021/mcp/secret-world",
          createdAt: new Date("2026-06-06T09:00:00Z"),
          revokedAt: new Date("2026-06-10T09:00:00Z"),
        },
      });
      const benKey = await prisma.apiKey.create({
        data: {
          projectId: secretWorld.id,
          userId: ben.id,
          name: "Script",
          keyHash: "hash-of-bens-key",
        },
      });

      await recordChanges(
        publicWorld.id,
        { type: "user", id: ada.id },
        "2026-06-16T10:00:00Z",
        3,
      );
      await recordChanges(
        publicWorld.id,
        { type: "oauth_connection", id: adaConnection.id },
        "2026-06-15T10:00:00Z",
        1,
      );
      await recordChanges(
        publicWorld.id,
        { type: "user", id: ada.id },
        "2026-05-20T10:00:00Z",
        1,
      );
      await recordChanges(
        secretWorld.id,
        { type: "api_key", id: benKey.id },
        "2026-06-08T10:00:00Z",
        4,
      );
      await recordChanges(
        secretWorld.id,
        { type: "user", id: ben.id },
        "2026-04-20T10:00:00Z",
        2,
      );
      await recordChanges(
        unlistedWorld.id,
        { type: "user", id: cy.id },
        "2026-06-10T09:00:00Z",
        1,
      );
      await recordChanges(
        openWorld.id,
        { type: "user", id: dee.id },
        "2026-06-11T10:00:00Z",
        2,
      );
      // Before the 26 weeks shown and every rolling window.
      await recordChanges(
        unlistedWorld.id,
        { type: "user", id: cy.id },
        "2025-12-01T10:00:00Z",
        1,
      );

      // A world image with two resized copies, and an older avatar.
      const image = await prisma.image.create({
        data: {
          projectId: publicWorld.id,
          storageKey: "images/map.png",
          contentType: "image/png",
          byteSize: 1000,
          width: 800,
          height: 600,
          createdAt: new Date("2026-06-16T10:00:00Z"),
        },
      });
      await prisma.imageVariant.createMany({
        data: [
          {
            imageId: image.id,
            width: 400,
            storageKey: "images/map-400.webp",
            byteSize: 200,
          },
          {
            imageId: image.id,
            width: 200,
            storageKey: "images/map-200.webp",
            byteSize: 100,
          },
        ],
      });
      await prisma.image.create({
        data: {
          accountOwnerId: dee.id,
          storageKey: "avatars/dee.png",
          contentType: "image/png",
          byteSize: 5000,
          width: 256,
          height: 256,
          createdAt: new Date("2026-02-02T10:00:00Z"),
        },
      });
    });

    it("returns every figure computed from the recorded history", async () => {
      const res = await getMetrics(adminCookie).expect(200);

      const expected: AdminMetrics = {
        generatedAt: "2026-06-17T12:00:00.000Z",
        // admin, ada, ben, cy, dee
        users: { total: 5, newLast30Days: 2 },
        signUps: {
          // ada | ben
          last7Days: { current: 1, previous: 1 },
          // ada, ben | cy
          last30Days: { current: 2, previous: 1 },
        },
        // The admin is active now, by making this request.
        activeUsers: { last7Days: 2, last30Days: 4 },
        // admin and cy; dee has not been back.
        returningUsers: 2,
        usersWhoMadeChanges: {
          // ada, dee | ben by API key, cy
          last7Days: { current: 2, previous: 2 },
          // ada, ben, cy, dee | ben
          last30Days: { current: 4, previous: 1 },
        },
        aiConnections: {
          active: 1,
          usersWithActive: 1,
          connectedLast30Days: 1,
        },
        worlds: { total: 4, public: 2, createdLast30Days: 3 },
        imageStorage: {
          totalBytes: 6300,
          originalBytes: 6000,
          resizedBytes: 300,
          addedLast30DaysBytes: 1300,
        },
        weeklySignUps: [
          { weekStart: "2025-12-22", count: 0 },
          { weekStart: "2025-12-29", count: 0 },
          { weekStart: "2026-01-05", count: 1 }, // admin
          { weekStart: "2026-01-12", count: 0 },
          { weekStart: "2026-01-19", count: 0 },
          { weekStart: "2026-01-26", count: 1 }, // dee, on a Sunday
          { weekStart: "2026-02-02", count: 0 },
          { weekStart: "2026-02-09", count: 0 },
          { weekStart: "2026-02-16", count: 0 },
          { weekStart: "2026-02-23", count: 0 },
          { weekStart: "2026-03-02", count: 0 },
          { weekStart: "2026-03-09", count: 0 },
          { weekStart: "2026-03-16", count: 0 },
          { weekStart: "2026-03-23", count: 0 },
          { weekStart: "2026-03-30", count: 0 },
          { weekStart: "2026-04-06", count: 0 },
          { weekStart: "2026-04-13", count: 0 },
          { weekStart: "2026-04-20", count: 0 },
          { weekStart: "2026-04-27", count: 1 }, // cy
          { weekStart: "2026-05-04", count: 0 },
          { weekStart: "2026-05-11", count: 0 },
          { weekStart: "2026-05-18", count: 0 },
          { weekStart: "2026-05-25", count: 0 },
          { weekStart: "2026-06-01", count: 1 }, // ben
          { weekStart: "2026-06-08", count: 1 }, // ada, on a Sunday
          { weekStart: "2026-06-15", count: 0 },
        ],
        weeklyUsersWhoMadeChanges: [
          { weekStart: "2025-12-22", count: 0 },
          { weekStart: "2025-12-29", count: 0 },
          { weekStart: "2026-01-05", count: 0 },
          { weekStart: "2026-01-12", count: 0 },
          { weekStart: "2026-01-19", count: 0 },
          { weekStart: "2026-01-26", count: 0 },
          { weekStart: "2026-02-02", count: 0 },
          { weekStart: "2026-02-09", count: 0 },
          { weekStart: "2026-02-16", count: 0 },
          { weekStart: "2026-02-23", count: 0 },
          { weekStart: "2026-03-02", count: 0 },
          { weekStart: "2026-03-09", count: 0 },
          { weekStart: "2026-03-16", count: 0 },
          { weekStart: "2026-03-23", count: 0 },
          { weekStart: "2026-03-30", count: 0 },
          { weekStart: "2026-04-06", count: 0 },
          { weekStart: "2026-04-13", count: 0 },
          { weekStart: "2026-04-20", count: 1 }, // ben
          { weekStart: "2026-04-27", count: 0 },
          { weekStart: "2026-05-04", count: 0 },
          { weekStart: "2026-05-11", count: 0 },
          { weekStart: "2026-05-18", count: 1 }, // ada
          { weekStart: "2026-05-25", count: 0 },
          { weekStart: "2026-06-01", count: 0 },
          { weekStart: "2026-06-08", count: 3 }, // ben by API key, cy, dee
          { weekStart: "2026-06-15", count: 1 }, // ada, in the app and by AI client
        ],
        funnel: {
          signedUp: 5,
          createdWorld: 4,
          worldWith10Entities: 2,
          worldWith50Entities: 1,
          // ada, and ben, whose connection is revoked
          connectedAiClient: 2,
        },
        signInProviders: [
          { provider: "google", users: 3, offered: true }, // admin, ada, cy
          { provider: "discord", users: 1, offered: true }, // ben
          { provider: "linkedin", users: 0, offered: true },
          { provider: "microsoft", users: 1, offered: false }, // dee
        ],
        topWorlds: [
          {
            visibility: "PUBLIC",
            name: "Public World",
            slug: "public-world",
            credit: { kind: "custom", name: "A. Q. Lark", url: null },
            changesLast30Days: 5,
            entities: 12,
          },
          { visibility: "PRIVATE", changesLast30Days: 4, entities: 50 },
          {
            visibility: "PUBLIC",
            name: "Open Atlas",
            slug: "open-atlas",
            credit: null,
            changesLast30Days: 2,
            entities: 2,
          },
          { visibility: "PRIVATE", changesLast30Days: 1, entities: 3 },
        ],
      };
      expect(res.body).toEqual(expected);
    });

    it("keeps listing a provider the server stops offering, with its accounts, marked as not offered", async () => {
      const config = module.get(AppConfig);
      vi.spyOn(config, "discord", "get").mockReturnValue(null);

      const res = await getMetrics(adminCookie).expect(200);

      expect(res.body.signInProviders).toEqual([
        { provider: "google", users: 3, offered: true },
        { provider: "linkedin", users: 0, offered: true },
        { provider: "discord", users: 1, offered: false },
        { provider: "microsoft", users: 1, offered: false },
      ]);
    });

    it("never names a private or unlisted world, its address, or any owner's account", async () => {
      const res = await getMetrics(adminCookie).expect(200);
      const body = JSON.stringify(res.body);

      for (const hidden of [
        "Secret World",
        "secret-world",
        "Unlisted World",
        "unlisted-world",
        // Usernames, which public pages never show.
        '"ada"',
        '"ben"',
        '"cy"',
        '"dee"',
        "@example.com",
      ]) {
        expect(body).not.toContain(hidden);
      }
    });
  });
});
