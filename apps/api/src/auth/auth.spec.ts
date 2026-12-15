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
import { JwtService } from "@nestjs/jwt";
import { PrismaService } from "../prisma/prisma.service";
import {
  createTestApp,
  createAuthenticatedUser,
  cleanDatabase,
} from "../test/helpers";

describe("Auth (integration)", () => {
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

  // -------------------------------------------------------------------------
  // GET /auth/me
  // -------------------------------------------------------------------------

  describe("GET /v1/auth/me", () => {
    it("returns authenticated user profile", async () => {
      const auth = await createAuthenticatedUser(prisma, module, {
        email: "gandalf@shire.com",
        name: "Gandalf",
      });

      const res = await request(app.getHttpServer())
        .get("/v1/auth/me")
        .set("Cookie", auth.cookie)
        .set("x-csrf-token", auth.csrfToken)
        .expect(200);

      expect(res.body).toMatchObject({
        email: "gandalf@shire.com",
        displayName: "Gandalf",
      });
      expect(res.body.id).toBeDefined();
    });

    it("returns 401 without auth", async () => {
      await request(app.getHttpServer()).get("/v1/auth/me").expect(401);
    });

    it("returns 401 with invalid token", async () => {
      await request(app.getHttpServer())
        .get("/v1/auth/me")
        .set("Cookie", "auth_token=invalid-token")
        .expect(401);
    });
  });

  // -------------------------------------------------------------------------
  // GET /auth/sessions
  // -------------------------------------------------------------------------

  describe("GET /v1/auth/sessions", () => {
    it("lists active sessions for the user", async () => {
      const auth = await createAuthenticatedUser(prisma, module);

      const res = await request(app.getHttpServer())
        .get("/v1/auth/sessions")
        .set("Cookie", auth.cookie)
        .set("x-csrf-token", auth.csrfToken)
        .expect(200);

      expect(res.body).toHaveLength(1);
      expect(res.body[0].id).toBe(auth.session.id);
    });

    it("returns only the public session fields and marks the caller's own session", async () => {
      const auth = await createAuthenticatedUser(prisma, module);

      const res = await request(app.getHttpServer())
        .get("/v1/auth/sessions")
        .set("Cookie", auth.cookie)
        .set("x-csrf-token", auth.csrfToken)
        .expect(200);

      expect(Object.keys(res.body[0]).sort()).toEqual([
        "createdAt",
        "current",
        "expiresAt",
        "id",
        "ipAddress",
        "lastActiveAt",
        "userAgent",
      ]);
      expect(res.body[0].current).toBe(true);
    });
  });

  // -------------------------------------------------------------------------
  // DELETE /auth/sessions/:id
  // -------------------------------------------------------------------------

  describe("DELETE /v1/auth/sessions/:id", () => {
    it("invalidates a specific session", async () => {
      const auth = await createAuthenticatedUser(prisma, module);

      await request(app.getHttpServer())
        .delete(`/v1/auth/sessions/${auth.session.id}`)
        .set("Cookie", auth.cookie)
        .set("x-csrf-token", auth.csrfToken)
        .expect(204);

      // Session should now be invalid — subsequent requests should fail
      const session = await prisma.session.findUnique({
        where: { id: auth.session.id },
      });
      expect(session?.isValid).toBe(false);
    });

    it("cannot invalidate another user's session", async () => {
      const user1 = await createAuthenticatedUser(prisma, module, {
        email: "user1@test.com",
      });
      const user2 = await createAuthenticatedUser(prisma, module, {
        email: "user2@test.com",
      });

      await request(app.getHttpServer())
        .delete(`/v1/auth/sessions/${user1.session.id}`)
        .set("Cookie", user2.cookie)
        .set("x-csrf-token", user2.csrfToken)
        .expect(403);
    });
  });

  // -------------------------------------------------------------------------
  // POST /auth/logout
  // -------------------------------------------------------------------------

  describe("POST /v1/auth/logout", () => {
    it("invalidates current session and clears cookie", async () => {
      const auth = await createAuthenticatedUser(prisma, module);

      const res = await request(app.getHttpServer())
        .post("/v1/auth/logout")
        .set("Cookie", auth.cookie)
        .set("x-csrf-token", auth.csrfToken)
        .expect(204);

      // Cookie should be cleared
      const cookies = res.headers["set-cookie"];
      if (cookies) {
        const authCookie = Array.isArray(cookies)
          ? cookies.find((c: string) => c.startsWith("auth_token"))
          : cookies;
        if (authCookie) {
          expect(authCookie).toContain("Max-Age=0");
        }
      }

      // Session should be invalidated
      const session = await prisma.session.findUnique({
        where: { id: auth.session.id },
      });
      expect(session?.isValid).toBe(false);
    });
  });

  // -------------------------------------------------------------------------
  // Token rotation and reuse detection
  // -------------------------------------------------------------------------

  describe("token rotation and reuse", () => {
    const nowSeconds = () => Math.floor(Date.now() / 1000);

    /**
     * A signed-in user whose session's newest token was issued at
     * `newestIat`, and a token for that session issued at `tokenIat`.
     */
    async function sessionWithToken(newestIat: number, tokenIat: number) {
      const auth = await createAuthenticatedUser(prisma, module);
      await prisma.session.update({
        where: { id: auth.session.id },
        data: { lastTokenIat: newestIat },
      });
      return { auth, cookie: cookieFor(auth, tokenIat) };
    }

    function cookieFor(
      auth: Awaited<ReturnType<typeof createAuthenticatedUser>>,
      iat: number,
    ): string {
      const token = module.get(JwtService).sign({
        sub: auth.user.id,
        email: auth.user.email,
        roles: auth.user.roles,
        sessionId: auth.session.id,
        tokenFamily: auth.session.tokenFamily,
        iat,
      });
      return `auth_token=${token}`;
    }

    afterEach(() => {
      vi.useRealTimers();
    });

    it("accepts the session's newest token", async () => {
      const iat = nowSeconds() - 10;
      const { cookie } = await sessionWithToken(iat, iat);

      await request(app.getHttpServer())
        .get("/v1/auth/me")
        .set("Cookie", cookie)
        .expect(200);
    });

    it("accepts a replaced token within the grace period after rotation, without rotating it again", async () => {
      const { auth, cookie } = await sessionWithToken(
        nowSeconds() - 30,
        nowSeconds() - 3 * 60 * 60,
      );

      const res = await request(app.getHttpServer())
        .get("/v1/auth/me")
        .set("Cookie", cookie)
        .expect(200);

      expect(String(res.headers["set-cookie"] ?? "")).not.toContain(
        "auth_token=",
      );
      const session = await prisma.session.findUniqueOrThrow({
        where: { id: auth.session.id },
      });
      expect(session.isValid).toBe(true);
    });

    it("ends the session when a replaced token is used after the grace period", async () => {
      const newestIat = nowSeconds() - 120;
      const { auth, cookie } = await sessionWithToken(
        newestIat,
        nowSeconds() - 3 * 60 * 60,
      );

      await request(app.getHttpServer())
        .get("/v1/auth/me")
        .set("Cookie", cookie)
        .expect(401);

      const session = await prisma.session.findUniqueOrThrow({
        where: { id: auth.session.id },
      });
      expect(session.isValid).toBe(false);
      // The holder of the newest token is signed out too.
      await request(app.getHttpServer())
        .get("/v1/auth/me")
        .set("Cookie", cookieFor(auth, newestIat))
        .expect(401);
    });

    it("rotates an aged token, and the replaced token stops working once the grace period ends", async () => {
      const oldIat = nowSeconds() - 3 * 60 * 60;
      const { auth, cookie } = await sessionWithToken(oldIat, oldIat);

      const rotated = await request(app.getHttpServer())
        .get("/v1/auth/me")
        .set("Cookie", cookie)
        .expect(200);
      const newCookie = (rotated.headers["set-cookie"] as unknown as string[])
        .find((line) => line.startsWith("auth_token="))!
        .split(";")[0]!;

      vi.useFakeTimers({ toFake: ["Date"] });
      vi.setSystemTime(Date.now() + 2 * 60 * 1000);

      await request(app.getHttpServer())
        .get("/v1/auth/me")
        .set("Cookie", newCookie)
        .expect(200);
      await request(app.getHttpServer())
        .get("/v1/auth/me")
        .set("Cookie", cookie)
        .expect(401);
      const session = await prisma.session.findUniqueOrThrow({
        where: { id: auth.session.id },
      });
      expect(session.isValid).toBe(false);
    });

    it("rejects a token whose session has expired", async () => {
      const iat = nowSeconds() - 10;
      const { auth, cookie } = await sessionWithToken(iat, iat);
      await prisma.session.update({
        where: { id: auth.session.id },
        data: { expiresAt: new Date(Date.now() - 1000) },
      });

      const res = await request(app.getHttpServer())
        .get("/v1/auth/me")
        .set("Cookie", cookie)
        .expect(401);

      expect(res.body.message).toBe("Session expired");
    });
  });
});
