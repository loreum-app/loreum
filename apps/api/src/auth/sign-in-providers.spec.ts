import {
  describe,
  it,
  expect,
  beforeAll,
  afterAll,
  beforeEach,
  afterEach,
} from "vitest";
import request from "supertest";
import nock from "nock";
import { INestApplication } from "@nestjs/common";
import { TestingModule } from "@nestjs/testing";
import { PrismaService } from "../prisma/prisma.service";
import {
  createTestApp,
  createAuthenticatedUser,
  cleanDatabase,
} from "../test/helpers";

// Discord and LinkedIn are mocked at their HTTP endpoints only: the token
// exchange and the profile request. Everything between the browser and those
// endpoints runs for real.

const WEB_URL = "http://localhost:3020";

interface DiscordUser {
  id: string;
  username: string;
  global_name?: string | null;
  avatar?: string | null;
  email?: string | null;
  verified?: boolean;
}

interface LinkedInClaims {
  sub: string;
  name?: string;
  picture?: string;
  email?: string;
  email_verified?: boolean;
}

function mockDiscord(user: DiscordUser) {
  nock("https://discord.com")
    .post("/api/oauth2/token")
    .reply(200, { access_token: "discord-access", token_type: "Bearer" });
  nock("https://discord.com")
    .get("/api/v10/users/@me")
    .matchHeader("authorization", "Bearer discord-access")
    .reply(200, user);
}

function mockLinkedIn(claims: LinkedInClaims) {
  nock("https://www.linkedin.com")
    .post("/oauth/v2/accessToken")
    .reply(200, { access_token: "linkedin-access", expires_in: 3600 });
  nock("https://api.linkedin.com")
    .get("/v2/userinfo")
    .matchHeader("authorization", "Bearer linkedin-access")
    .reply(200, claims);
}

/** The `name=value` part of each Set-Cookie header. */
function cookiesFrom(res: request.Response): Record<string, string> {
  const header = res.headers["set-cookie"] as unknown as string[] | undefined;
  return Object.fromEntries(
    (header ?? []).map((line) => {
      const pair = line.split(";")[0]!;
      const at = pair.indexOf("=");
      return [pair.slice(0, at), pair.slice(at + 1)];
    }),
  );
}

describe("Sign-in providers (integration)", () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let module: TestingModule;

  beforeAll(async () => {
    ({ app, prisma, module } = await createTestApp());
    nock.disableNetConnect();
    nock.enableNetConnect(/127\.0\.0\.1|localhost/);
  });

  afterAll(async () => {
    nock.enableNetConnect();
    await cleanDatabase(prisma);
    await app.close();
  });

  beforeEach(async () => {
    await cleanDatabase(prisma);
  });

  afterEach(() => {
    const unused = nock.pendingMocks();
    nock.cleanAll();
    expect(unused).toEqual([]);
  });

  /**
   * Runs a provider flow as a browser would: start (sign-in, or link when
   * `authCookie` is given), follow the redirect to the provider, and come
   * back to the callback with the provider's code and the state it was sent.
   */
  async function runFlow(
    provider: "discord" | "linkedin",
    authCookie?: string,
  ): Promise<request.Response> {
    const startPath = authCookie
      ? `/v1/auth/${provider}/link`
      : `/v1/auth/${provider}`;
    const startRequest = request(app.getHttpServer()).get(startPath);
    if (authCookie) startRequest.set("Cookie", authCookie);
    const start = await startRequest.expect(302);

    const state = new URL(start.headers.location!).searchParams.get("state");
    expect(state).toBeTruthy();
    const stateCookieName = `oauth_state_${provider}`;
    const stateCookie = cookiesFrom(start)[stateCookieName];
    expect(stateCookie).toBeTruthy();

    const cookies = [`${stateCookieName}=${stateCookie}`];
    if (authCookie) cookies.push(authCookie);
    return request(app.getHttpServer())
      .get(`/v1/auth/${provider}/callback`)
      .query({ code: "provider-code", state: state! })
      .set("Cookie", cookies.join("; "))
      .expect(302);
  }

  async function identitiesOf(userId: string) {
    const accounts = await prisma.account.findMany({
      where: { userId },
      orderBy: { provider: "asc" },
      select: { provider: true, providerAccountId: true },
    });
    return accounts;
  }

  describe("signing in", () => {
    it("creates an account from a Discord profile with a verified email", async () => {
      mockDiscord({
        id: "discord-1",
        username: "frodo",
        global_name: "Frodo Baggins",
        avatar: "abc123",
        email: "frodo@shire.example",
        verified: true,
      });

      const res = await runFlow("discord");

      expect(res.headers.location).toBe(`${WEB_URL}/projects`);
      expect(cookiesFrom(res)["auth_token"]).toBeTruthy();
      const users = await prisma.user.findMany({
        select: {
          id: true,
          email: true,
          name: true,
          avatarUrl: true,
        },
      });
      expect(users).toEqual([
        {
          id: expect.any(String),
          email: "frodo@shire.example",
          name: "Frodo Baggins",
          avatarUrl: "https://cdn.discordapp.com/avatars/discord-1/abc123.png",
        },
      ]);
      expect(await identitiesOf(users[0]!.id)).toEqual([
        { provider: "discord", providerAccountId: "discord-1" },
      ]);
    });

    it("creates an account from a LinkedIn OpenID profile with a verified email", async () => {
      mockLinkedIn({
        sub: "linkedin-1",
        name: "Samwise Gamgee",
        picture: "https://media.licdn.example/sam.jpg",
        email: "sam@shire.example",
        email_verified: true,
      });

      const res = await runFlow("linkedin");

      expect(res.headers.location).toBe(`${WEB_URL}/projects`);
      expect(cookiesFrom(res)["auth_token"]).toBeTruthy();
      const users = await prisma.user.findMany({
        select: { id: true, email: true, name: true, avatarUrl: true },
      });
      expect(users).toEqual([
        {
          id: expect.any(String),
          email: "sam@shire.example",
          name: "Samwise Gamgee",
          avatarUrl: "https://media.licdn.example/sam.jpg",
        },
      ]);
      expect(await identitiesOf(users[0]!.id)).toEqual([
        { provider: "linkedin", providerAccountId: "linkedin-1" },
      ]);
    });

    it("signs in to the existing Google account when Discord verified the same email", async () => {
      const existing = await createAuthenticatedUser(prisma, module, {
        email: "gandalf@shire.example",
      });
      await prisma.account.create({
        data: {
          userId: existing.user.id,
          provider: "google",
          providerAccountId: "google-1",
        },
      });
      mockDiscord({
        id: "discord-2",
        username: "mithrandir",
        email: "Gandalf@Shire.example",
        verified: true,
      });

      const res = await runFlow("discord");

      expect(res.headers.location).toBe(`${WEB_URL}/projects`);
      expect(await prisma.user.count()).toBe(1);
      expect(await identitiesOf(existing.user.id)).toEqual([
        { provider: "discord", providerAccountId: "discord-2" },
        { provider: "google", providerAccountId: "google-1" },
      ]);
      const me = await request(app.getHttpServer())
        .get("/v1/auth/me")
        .set("Cookie", `auth_token=${cookiesFrom(res)["auth_token"]}`)
        .expect(200);
      expect(me.body.id).toBe(existing.user.id);
    });

    it("refuses an unverified Discord email that matches an existing account and links nothing", async () => {
      const existing = await createAuthenticatedUser(prisma, module, {
        email: "gandalf@shire.example",
      });
      await prisma.account.create({
        data: {
          userId: existing.user.id,
          provider: "google",
          providerAccountId: "google-1",
        },
      });
      mockDiscord({
        id: "discord-intruder",
        username: "saruman",
        email: "gandalf@shire.example",
        verified: false,
      });

      const res = await runFlow("discord");

      expect(res.headers.location).toBe(
        `${WEB_URL}/auth/signin?error=email_unverified&provider=discord`,
      );
      expect(cookiesFrom(res)["auth_token"]).toBeUndefined();
      expect(await prisma.user.count()).toBe(1);
      expect(await identitiesOf(existing.user.id)).toEqual([
        { provider: "google", providerAccountId: "google-1" },
      ]);
    });

    it("refuses to create an account from an unverified LinkedIn email", async () => {
      mockLinkedIn({
        sub: "linkedin-2",
        name: "Pippin",
        email: "pippin@shire.example",
        email_verified: false,
      });

      const res = await runFlow("linkedin");

      expect(res.headers.location).toBe(
        `${WEB_URL}/auth/signin?error=email_unverified&provider=linkedin`,
      );
      expect(await prisma.user.count()).toBe(0);
    });

    it("signs a linked Discord account in even after its email stops matching", async () => {
      const existing = await createAuthenticatedUser(prisma, module, {
        email: "merry@shire.example",
      });
      await prisma.account.create({
        data: {
          userId: existing.user.id,
          provider: "discord",
          providerAccountId: "discord-3",
        },
      });
      mockDiscord({
        id: "discord-3",
        username: "merry",
        email: null,
        verified: false,
      });

      const res = await runFlow("discord");

      expect(res.headers.location).toBe(`${WEB_URL}/projects`);
      const me = await request(app.getHttpServer())
        .get("/v1/auth/me")
        .set("Cookie", `auth_token=${cookiesFrom(res)["auth_token"]}`)
        .expect(200);
      expect(me.body.id).toBe(existing.user.id);
    });

    it("rejects a callback whose state the browser did not start, before contacting Discord", async () => {
      const start = await request(app.getHttpServer())
        .get("/v1/auth/discord")
        .expect(302);
      const stateCookie = cookiesFrom(start)["oauth_state_discord"];

      const res = await request(app.getHttpServer())
        .get("/v1/auth/discord/callback")
        .query({ code: "attacker-code", state: "attacker-state" })
        .set("Cookie", `oauth_state_discord=${stateCookie}`)
        .expect(302);

      expect(res.headers.location).toBe(
        `${WEB_URL}/auth/signin?error=oauth_failed&provider=discord`,
      );
      expect(await prisma.user.count()).toBe(0);
    });
  });

  describe("linking while signed in", () => {
    it("links a Discord account whose email differs from the account's", async () => {
      const auth = await createAuthenticatedUser(prisma, module, {
        email: "aragorn@gondor.example",
      });
      await prisma.account.create({
        data: {
          userId: auth.user.id,
          provider: "google",
          providerAccountId: "google-2",
        },
      });
      mockDiscord({
        id: "discord-4",
        username: "strider",
        email: "strider@bree.example",
        verified: false,
      });

      const res = await runFlow("discord", auth.cookie);

      expect(res.headers.location).toBe(`${WEB_URL}/account?linked=discord`);
      expect(await identitiesOf(auth.user.id)).toEqual([
        { provider: "discord", providerAccountId: "discord-4" },
        { provider: "google", providerAccountId: "google-2" },
      ]);
      expect(await prisma.user.count()).toBe(1);
    });

    it("refuses to link a Discord account that already signs in to another user", async () => {
      const owner = await createAuthenticatedUser(prisma, module, {
        email: "boromir@gondor.example",
      });
      await prisma.account.create({
        data: {
          userId: owner.user.id,
          provider: "discord",
          providerAccountId: "discord-5",
        },
      });
      const auth = await createAuthenticatedUser(prisma, module, {
        email: "faramir@gondor.example",
      });
      mockDiscord({ id: "discord-5", username: "boromir", verified: true });

      const res = await runFlow("discord", auth.cookie);

      expect(res.headers.location).toBe(
        `${WEB_URL}/account?link_error=identity_taken&provider=discord`,
      );
      expect(await identitiesOf(auth.user.id)).toEqual([]);
      expect(await identitiesOf(owner.user.id)).toEqual([
        { provider: "discord", providerAccountId: "discord-5" },
      ]);
    });

    it("requires a signed-in user to start linking", async () => {
      await request(app.getHttpServer())
        .get("/v1/auth/discord/link")
        .expect(401);
    });
  });

  describe("sign-in methods", () => {
    it("lists the providers the user can sign in with", async () => {
      const auth = await createAuthenticatedUser(prisma, module);
      const google = await prisma.account.create({
        data: {
          userId: auth.user.id,
          provider: "google",
          providerAccountId: "google-3",
        },
      });

      const res = await request(app.getHttpServer())
        .get("/v1/auth/sign-in-methods")
        .set("Cookie", auth.cookie)
        .expect(200);

      expect(res.body).toEqual([
        {
          id: google.id,
          provider: "google",
          linkedAt: google.createdAt.toISOString(),
        },
      ]);
    });

    it("refuses to remove the only sign-in method", async () => {
      const auth = await createAuthenticatedUser(prisma, module);
      const google = await prisma.account.create({
        data: {
          userId: auth.user.id,
          provider: "google",
          providerAccountId: "google-4",
        },
      });

      const res = await request(app.getHttpServer())
        .delete(`/v1/auth/sign-in-methods/${google.id}`)
        .set("Cookie", auth.cookie)
        .set("x-csrf-token", auth.csrfToken)
        .expect(409);

      expect(res.body.message).toBe(
        "You can't remove your only way to sign in. Link another one first.",
      );
      expect(await identitiesOf(auth.user.id)).toEqual([
        { provider: "google", providerAccountId: "google-4" },
      ]);
    });

    it("removes a sign-in method and signs out the user's other sessions", async () => {
      const auth = await createAuthenticatedUser(prisma, module, {
        email: "eowyn@rohan.example",
      });
      await prisma.account.create({
        data: {
          userId: auth.user.id,
          provider: "google",
          providerAccountId: "google-5",
        },
      });
      const discord = await prisma.account.create({
        data: {
          userId: auth.user.id,
          provider: "discord",
          providerAccountId: "discord-6",
        },
      });
      const otherDevice = await prisma.session.create({
        data: {
          userId: auth.user.id,
          expiresAt: new Date(Date.now() + 24 * 60 * 60 * 1000),
        },
      });

      const res = await request(app.getHttpServer())
        .delete(`/v1/auth/sign-in-methods/${discord.id}`)
        .set("Cookie", auth.cookie)
        .set("x-csrf-token", auth.csrfToken)
        .expect(200);

      expect(res.body).toEqual({ signedOutSessions: 1 });
      expect(await identitiesOf(auth.user.id)).toEqual([
        { provider: "google", providerAccountId: "google-5" },
      ]);
      const sessions = await prisma.session.findMany({
        where: { userId: auth.user.id },
        select: { id: true, isValid: true },
        orderBy: { createdAt: "asc" },
      });
      expect(sessions).toEqual([
        { id: auth.session.id, isValid: true },
        { id: otherDevice.id, isValid: false },
      ]);
    });

    it("refuses sign-in with a removed provider account even when its verified email matches", async () => {
      const auth = await createAuthenticatedUser(prisma, module, {
        email: "eowyn@rohan.example",
      });
      await prisma.account.create({
        data: {
          userId: auth.user.id,
          provider: "google",
          providerAccountId: "google-7",
        },
      });
      const discord = await prisma.account.create({
        data: {
          userId: auth.user.id,
          provider: "discord",
          providerAccountId: "discord-8",
        },
      });
      await request(app.getHttpServer())
        .delete(`/v1/auth/sign-in-methods/${discord.id}`)
        .set("Cookie", auth.cookie)
        .set("x-csrf-token", auth.csrfToken)
        .expect(200);
      mockDiscord({
        id: "discord-8",
        username: "eowyn",
        email: "eowyn@rohan.example",
        verified: true,
      });

      const res = await runFlow("discord");

      expect(res.headers.location).toBe(
        `${WEB_URL}/auth/signin?error=method_removed&provider=discord`,
      );
      expect(cookiesFrom(res)["auth_token"]).toBeUndefined();
      expect(await identitiesOf(auth.user.id)).toEqual([
        { provider: "google", providerAccountId: "google-7" },
      ]);
    });

    it("lets a removed provider account be linked again while signed in, after which it signs in", async () => {
      const auth = await createAuthenticatedUser(prisma, module, {
        email: "eowyn@rohan.example",
      });
      await prisma.account.create({
        data: {
          userId: auth.user.id,
          provider: "google",
          providerAccountId: "google-8",
        },
      });
      const discord = await prisma.account.create({
        data: {
          userId: auth.user.id,
          provider: "discord",
          providerAccountId: "discord-9",
        },
      });
      await request(app.getHttpServer())
        .delete(`/v1/auth/sign-in-methods/${discord.id}`)
        .set("Cookie", auth.cookie)
        .set("x-csrf-token", auth.csrfToken)
        .expect(200);
      const profile = {
        id: "discord-9",
        username: "eowyn",
        email: "eowyn@rohan.example",
        verified: true,
      };

      mockDiscord(profile);
      const link = await runFlow("discord", auth.cookie);
      expect(link.headers.location).toBe(`${WEB_URL}/account?linked=discord`);

      mockDiscord(profile);
      const signIn = await runFlow("discord");
      expect(signIn.headers.location).toBe(`${WEB_URL}/projects`);
      expect(await identitiesOf(auth.user.id)).toEqual([
        { provider: "discord", providerAccountId: "discord-9" },
        { provider: "google", providerAccountId: "google-8" },
      ]);
      expect(await prisma.removedSignInMethod.count()).toBe(0);
    });

    it("does not remove another user's sign-in method", async () => {
      const owner = await createAuthenticatedUser(prisma, module, {
        email: "owner@example.com",
      });
      await prisma.account.create({
        data: {
          userId: owner.user.id,
          provider: "google",
          providerAccountId: "google-6",
        },
      });
      const discord = await prisma.account.create({
        data: {
          userId: owner.user.id,
          provider: "discord",
          providerAccountId: "discord-7",
        },
      });
      const other = await createAuthenticatedUser(prisma, module, {
        email: "other@example.com",
      });

      await request(app.getHttpServer())
        .delete(`/v1/auth/sign-in-methods/${discord.id}`)
        .set("Cookie", other.cookie)
        .set("x-csrf-token", other.csrfToken)
        .expect(404);

      expect(await identitiesOf(owner.user.id)).toHaveLength(2);
    });
  });

  describe("configured providers", () => {
    it("lists every configured provider", async () => {
      const res = await request(app.getHttpServer())
        .get("/v1/auth/providers")
        .expect(200);

      expect(res.body).toEqual({
        providers: ["google", "discord", "linkedin"],
      });
    });
  });
});

describe("Sign-in providers without Discord or LinkedIn configured (integration)", () => {
  const optional = [
    "DISCORD_CLIENT_ID",
    "DISCORD_CLIENT_SECRET",
    "DISCORD_CALLBACK_URL",
    "LINKEDIN_CLIENT_ID",
    "LINKEDIN_CLIENT_SECRET",
    "LINKEDIN_CALLBACK_URL",
  ];
  const saved: Record<string, string | undefined> = {};
  let app: INestApplication;

  beforeAll(async () => {
    for (const name of optional) {
      saved[name] = process.env[name];
      delete process.env[name];
    }
    ({ app } = await createTestApp());
  });

  afterAll(async () => {
    await app.close();
    Object.assign(process.env, saved);
  });

  it("lists only Google", async () => {
    const res = await request(app.getHttpServer())
      .get("/v1/auth/providers")
      .expect(200);

    expect(res.body).toEqual({ providers: ["google"] });
  });

  it("answers 404 for an unconfigured provider's sign-in", async () => {
    await request(app.getHttpServer()).get("/v1/auth/discord").expect(404);
    await request(app.getHttpServer())
      .get("/v1/auth/linkedin/callback")
      .expect(404);
  });
});
