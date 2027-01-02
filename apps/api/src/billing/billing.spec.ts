import { describe, it, expect, beforeAll, afterAll, beforeEach } from "vitest";
import request from "supertest";
import { INestApplication } from "@nestjs/common";
import { TestingModule } from "@nestjs/testing";
import { PrismaService } from "../prisma/prisma.service";
import {
  createTestApp,
  createAuthenticatedUser,
  cleanDatabase,
  giveSubscription,
} from "../test/helpers";

const MB = 1024 ** 2;
const GB = 1024 ** 3;
const proLimits = {
  historyRetentionDays: 30,
  minHistoryEntries: 1_000,
  maxHistoryEntries: 25_000,
  maxProjects: null,
  maxImageStorageBytes: 10 * GB,
  addonBlockBytes: 10 * GB,
  playersPerWorldPerSeat: 10,
  includesAuthors: false,
};

describe("Billing (integration)", () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let module: TestingModule;
  let authCookie: string;
  let csrfToken: string;
  let userId: string;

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
    authCookie = auth.cookie;
    csrfToken = auth.csrfToken;
    userId = auth.user.id;
  });

  describe("GET /v1/billing/me", () => {
    it("reports the top plan as effective while billing is disabled, alongside the subscribed plan's own limits", async () => {
      const res = await request(app.getHttpServer())
        .get("/v1/billing/me")
        .set("Cookie", authCookie)
        .set("x-csrf-token", csrfToken)
        .expect(200);

      expect(res.body).toEqual({
        billingEnabled: false,
        plan: "FREE",
        planSource: "free",
        complimentary: null,
        effectivePlan: "TEAM",
        features: { mcp: true, api_keys: true, public_wiki: true },
        limits: {
          maxProjects: null,
          historyRetentionDays: 60,
          minHistoryEntries: 5_000,
          maxHistoryEntries: 100_000,
          maxImageStorageBytes: 25 * GB,
          addonBlockBytes: 10 * GB,
          playersPerWorldPerSeat: 10,
          // Seats need a Team plan even while billing is off.
          includesAuthors: false,
        },
        planLimits: {
          maxProjects: 1,
          historyRetentionDays: 7,
          minHistoryEntries: 100,
          maxHistoryEntries: 2_000,
          maxImageStorageBytes: 250 * MB,
          addonBlockBytes: null,
          playersPerWorldPerSeat: 3,
          includesAuthors: false,
        },
        // Storage is enforced with billing off: the Free allowance applies.
        imageStorage: { usedBytes: 0, limitBytes: 250 * MB, source: "plan" },
        subscription: null,
        teamSeats: null,
        teamAvailable: false,
        canManageBilling: false,
        overLimit: null,
        membersOverLimit: null,
        historyCut: null,
        // No world allowance while billing is off.
        worldAllowance: null,
      });
    });

    it("reports a subscriber's plan as both subscribed and effective once billing is enabled", async () => {
      await giveSubscription(prisma, userId, "PRO");
      process.env.BILLING_ENABLED = "true";
      try {
        const res = await request(app.getHttpServer())
          .get("/v1/billing/me")
          .set("Cookie", authCookie)
          .set("x-csrf-token", csrfToken)
          .expect(200);

        expect(res.body).toEqual({
          billingEnabled: true,
          plan: "PRO",
          planSource: "paid",
          complimentary: null,
          effectivePlan: "PRO",
          features: { mcp: true, api_keys: true, public_wiki: true },
          limits: proLimits,
          planLimits: proLimits,
          imageStorage: { usedBytes: 0, limitBytes: 10 * GB, source: "plan" },
          // Given by an admin, not bought through Stripe.
          subscription: null,
          teamSeats: null,
          teamAvailable: false,
          canManageBilling: false,
          overLimit: null,
          membersOverLimit: null,
          historyCut: null,
          // Pro has no world limit.
          worldAllowance: null,
        });
      } finally {
        delete process.env.BILLING_ENABLED;
      }
    });
  });
});
