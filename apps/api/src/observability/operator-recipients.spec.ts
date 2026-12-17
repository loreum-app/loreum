import { INestApplication } from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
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
  vi,
} from "vitest";
import { AppConfig } from "../config/app.config";
import { PrismaService } from "../prisma/prisma.service";
import {
  cleanDatabase,
  createAuthenticatedUser,
  createTestApp,
} from "../test/helpers";
import { OperatorRecipients } from "./operator-recipients";

describe("Operator alert recipients (integration)", () => {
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
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  const recipientsWith = (env: Record<string, string>) =>
    new OperatorRecipients(prisma, new AppConfig(new ConfigService(env)));

  const FALLBACK = { ALERT_EMAIL_TO: "ops@example.test, oncall@example.test" };

  async function createUser(
    username: string,
    data: {
      admin: boolean;
      alerts: boolean;
      alertEmail?: string;
    },
  ) {
    return prisma.user.create({
      data: {
        email: `${username}@example.test`,
        emailVerified: true,
        username,
        roles: data.admin ? ["USER", "ADMIN"] : ["USER"],
        operatorAlertsEnabled: data.alerts,
        operatorAlertEmail: data.alertEmail ?? null,
      },
    });
  }

  describe("who receives alerts", () => {
    it("sends to every admin who turned alerts on, at the chosen address or the sign-in email", async () => {
      await createUser("ada", { admin: true, alerts: true });
      await createUser("grace", {
        admin: true,
        alerts: true,
        alertEmail: "pager@example.test",
      });
      await createUser("linus", { admin: true, alerts: false });

      expect(await recipientsWith(FALLBACK).list()).toEqual([
        "ada@example.test",
        "pager@example.test",
      ]);
    });

    it("ignores an account without the ADMIN role even when its alerts are on", async () => {
      await createUser("mallory", { admin: false, alerts: true });
      await createUser("ada", { admin: true, alerts: true });

      expect(await recipientsWith(FALLBACK).list()).toEqual([
        "ada@example.test",
      ]);
    });

    it("falls back to ALERT_EMAIL_TO while no admin has turned alerts on", async () => {
      await createUser("mallory", { admin: false, alerts: true });
      await createUser("linus", { admin: true, alerts: false });

      expect(await recipientsWith(FALLBACK).list()).toEqual([
        "ops@example.test",
        "oncall@example.test",
      ]);
    });

    it("leaves out an admin whose address is not verified", async () => {
      await createUser("ada", { admin: true, alerts: true });
      await prisma.user.update({
        where: { username: "ada" },
        data: { emailVerified: false },
      });

      expect(await recipientsWith(FALLBACK).list()).toEqual([
        "ops@example.test",
        "oncall@example.test",
      ]);
    });

    it("has no recipients when no admin has opted in and ALERT_EMAIL_TO is unset", async () => {
      expect(await recipientsWith({}).list()).toEqual([]);
    });

    it("lists an address chosen by two admins once", async () => {
      await createUser("ada", {
        admin: true,
        alerts: true,
        alertEmail: "Ops@example.test",
      });
      await createUser("grace", {
        admin: true,
        alerts: true,
        alertEmail: "ops@example.test",
      });

      expect(await recipientsWith(FALLBACK).list()).toEqual([
        "Ops@example.test",
      ]);
    });

    it("keeps using the last list read while the database cannot be read", async () => {
      await createUser("ada", { admin: true, alerts: true });
      const recipients = recipientsWith(FALLBACK);
      await recipients.list();
      vi.spyOn(prisma.user, "findMany").mockRejectedValue(
        new Error("connect ECONNREFUSED"),
      );

      expect(await recipients.list()).toEqual(["ada@example.test"]);
    });

    it("uses ALERT_EMAIL_TO when the database cannot be read before any list was", async () => {
      vi.spyOn(prisma.user, "findMany").mockRejectedValue(
        new Error("connect ECONNREFUSED"),
      );

      expect(await recipientsWith(FALLBACK).list()).toEqual([
        "ops@example.test",
        "oncall@example.test",
      ]);
    });
  });

  describe("the admin setting", () => {
    async function signIn(admin: boolean) {
      const auth = await createAuthenticatedUser(prisma, module, {
        email: "ada@example.test",
      });
      if (admin) {
        await prisma.user.update({
          where: { id: auth.user.id },
          data: { roles: ["USER", "ADMIN"] },
        });
      }
      return auth;
    }

    const put = (
      auth: { cookie: string; csrfToken: string },
      body: Record<string, unknown>,
    ) =>
      request(app.getHttpServer())
        .put("/v1/admin/operator-alerts")
        .set("Cookie", auth.cookie)
        .set("x-csrf-token", auth.csrfToken)
        .send(body);

    it("starts off, sending to the sign-in email", async () => {
      const auth = await signIn(true);

      const res = await request(app.getHttpServer())
        .get("/v1/admin/operator-alerts")
        .set("Cookie", auth.cookie)
        .expect(200);

      expect(res.body).toEqual({
        enabled: false,
        email: null,
        signInEmail: "ada@example.test",
      });
    });

    it("turns alerts on at a chosen address, which then receives them", async () => {
      const auth = await signIn(true);

      const res = await put(auth, {
        enabled: true,
        email: "  pager@example.test ",
      }).expect(200);

      expect(res.body).toEqual({
        enabled: true,
        email: "pager@example.test",
        signInEmail: "ada@example.test",
      });
      expect(await recipientsWith(FALLBACK).list()).toEqual([
        "pager@example.test",
      ]);
    });

    it("treats a blank address as the sign-in email", async () => {
      const auth = await signIn(true);

      const res = await put(auth, { enabled: true, email: "" }).expect(200);

      expect(res.body).toEqual({
        enabled: true,
        email: null,
        signInEmail: "ada@example.test",
      });
    });

    it("refuses an address that is not an email", async () => {
      const auth = await signIn(true);

      const res = await put(auth, {
        enabled: true,
        email: "not an address",
      }).expect(400);

      expect(res.body.message).toEqual(["Enter an email address"]);
    });

    it("is refused to an account without the ADMIN role", async () => {
      const auth = await signIn(false);

      await request(app.getHttpServer())
        .get("/v1/admin/operator-alerts")
        .set("Cookie", auth.cookie)
        .expect(403);
      await put(auth, { enabled: true, email: null }).expect(403);

      expect(
        await prisma.user.findUniqueOrThrow({
          where: { id: auth.user.id },
          select: { operatorAlertsEnabled: true },
        }),
      ).toEqual({ operatorAlertsEnabled: false });
    });
  });
});
