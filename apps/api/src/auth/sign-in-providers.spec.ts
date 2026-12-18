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
import { randomUUID } from "crypto";
import request from "supertest";
import nock from "nock";
import { INestApplication } from "@nestjs/common";
import { TestingModule } from "@nestjs/testing";
import { EventEmitter2 } from "@nestjs/event-emitter";
import { PrismaService } from "../prisma/prisma.service";
import {
  createTestApp,
  createAuthenticatedUser,
  cleanDatabase,
} from "../test/helpers";
import { encodePendingSignup, PendingSignup } from "./oauth/pending-signup";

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

interface GoogleClaims {
  sub: string;
  name?: string;
  email?: string;
  email_verified?: boolean;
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

function mockGoogle(claims: GoogleClaims) {
  nock("https://www.googleapis.com")
    .post("/oauth2/v4/token")
    .reply(200, { access_token: "google-access", token_type: "Bearer" });
  nock("https://www.googleapis.com")
    .get("/oauth2/v3/userinfo")
    .query(true)
    .reply(200, claims);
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
  let sentEmails: Array<{ kind: string; to: readonly string[] }>;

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
    sentEmails = [];
    const events = module.get(EventEmitter2);
    const emit = events.emit.bind(events);
    vi.spyOn(events, "emit").mockImplementation((event, ...values) => {
      if (event === "email.send") {
        const message = values[0] as { kind: string; to: readonly string[] };
        sentEmails.push({ kind: message.kind, to: message.to });
        return true;
      }
      return emit(event, ...values);
    });
  });

  afterEach(() => {
    vi.restoreAllMocks();
    const unused = nock.pendingMocks();
    nock.cleanAll();
    expect(unused).toEqual([]);
  });

  /**
   * Runs a provider sign-in as a browser would: start, follow the redirect
   * to the provider, and come back to the callback with the provider's code
   * and the state it was sent.
   */
  async function runFlow(
    provider: "google" | "discord" | "linkedin",
    userAgent = "test-browser",
  ): Promise<request.Response> {
    const start = await request(app.getHttpServer())
      .get(`/v1/auth/${provider}`)
      .set("User-Agent", userAgent)
      .expect(302);
    const state = new URL(start.headers.location!).searchParams.get("state");
    expect(state).toBeTruthy();
    const stateCookieName = `oauth_state_${provider}`;
    const stateCookie = cookiesFrom(start)[stateCookieName];
    expect(stateCookie).toBeTruthy();

    return request(app.getHttpServer())
      .get(`/v1/auth/${provider}/callback`)
      .query({ code: "provider-code", state: state! })
      .set("Cookie", `${stateCookieName}=${stateCookie}`)
      .set("User-Agent", userAgent)
      .expect(302);
  }

  /** A user who signed up with Google, which verified their address. */
  async function googleUser(email: string, googleId: string) {
    const auth = await createAuthenticatedUser(prisma, module, { email });
    await prisma.account.create({
      data: {
        userId: auth.user.id,
        provider: "google",
        providerAccountId: googleId,
      },
    });
    return auth;
  }

  async function usersWithAccounts() {
    return prisma.user.findMany({
      orderBy: { createdAt: "asc" },
      select: {
        email: true,
        emailVerified: true,
        accounts: { select: { provider: true, providerAccountId: true } },
      },
    });
  }

  describe("signing in", () => {
    it("creates an unverified account from a Discord profile and emails it a code, whatever Discord says it verified", async () => {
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
          email: true,
          emailVerified: true,
          name: true,
          avatarUrl: true,
        },
      });
      expect(users).toEqual([
        {
          email: "frodo@shire.example",
          emailVerified: false,
          name: "Frodo Baggins",
          avatarUrl: "https://cdn.discordapp.com/avatars/discord-1/abc123.png",
        },
      ]);
      expect(sentEmails).toEqual([
        { kind: "EMAIL_VERIFICATION_CODE", to: ["frodo@shire.example"] },
      ]);
    });

    it("creates an unverified account from a LinkedIn profile and emails it a code", async () => {
      mockLinkedIn({
        sub: "linkedin-1",
        name: "Samwise Gamgee",
        picture: "https://media.licdn.example/sam.jpg",
        email: "sam@shire.example",
        email_verified: false,
      });

      const res = await runFlow("linkedin");

      expect(res.headers.location).toBe(`${WEB_URL}/projects`);
      expect(await usersWithAccounts()).toEqual([
        {
          email: "sam@shire.example",
          emailVerified: false,
          accounts: [{ provider: "linkedin", providerAccountId: "linkedin-1" }],
        },
      ]);
      expect(sentEmails).toEqual([
        { kind: "EMAIL_VERIFICATION_CODE", to: ["sam@shire.example"] },
      ]);
    });

    it("creates a verified account from a Google profile whose address Google verified, and sends no code", async () => {
      mockGoogle({
        sub: "google-1",
        name: "Gandalf",
        email: "gandalf@shire.example",
        email_verified: true,
      });

      const res = await runFlow("google");

      expect(res.headers.location).toBe(`${WEB_URL}/projects`);
      const me = await request(app.getHttpServer())
        .get("/v1/auth/me")
        .set("Cookie", `auth_token=${cookiesFrom(res)["auth_token"]}`)
        .expect(200);
      expect(me.body).toMatchObject({
        email: "gandalf@shire.example",
        emailVerified: true,
        signInProvider: "google",
      });
      expect(sentEmails).toEqual([]);
    });

    it("treats a Google address that Google did not verify like any other provider's", async () => {
      mockGoogle({
        sub: "google-2",
        email: "radagast@shire.example",
        email_verified: false,
      });

      await runFlow("google");

      expect(await usersWithAccounts()).toEqual([
        {
          email: "radagast@shire.example",
          emailVerified: false,
          accounts: [{ provider: "google", providerAccountId: "google-2" }],
        },
      ]);
      expect(sentEmails).toEqual([
        { kind: "EMAIL_VERIFICATION_CODE", to: ["radagast@shire.example"] },
      ]);
    });

    it("asks before creating a Discord account whose address a Google account gives, and creates and links nothing", async () => {
      await googleUser("gandalf@shire.example", "google-1");
      mockDiscord({
        id: "discord-2",
        username: "mithrandir",
        email: "Gandalf@Shire.example",
        verified: true,
      });

      const res = await runFlow("discord");

      expect(res.headers.location).toBe(`${WEB_URL}/auth/confirm-signup`);
      expect(cookiesFrom(res)["auth_token"]).toBeUndefined();
      expect(cookiesFrom(res)["pending_signup"]).toBeTruthy();
      expect(await usersWithAccounts()).toEqual([
        {
          email: "gandalf@shire.example",
          emailVerified: true,
          accounts: [{ provider: "google", providerAccountId: "google-1" }],
        },
      ]);
      expect(sentEmails).toEqual([]);
    });

    it("asks before creating a Google account whose address a Discord account gives, and leaves the Discord account alone", async () => {
      mockDiscord({
        id: "discord-3",
        username: "grima",
        email: "eowyn@rohan.example",
        verified: true,
      });
      await runFlow("discord");
      mockGoogle({
        sub: "google-eowyn",
        email: "eowyn@rohan.example",
        email_verified: true,
      });

      const res = await runFlow("google");

      expect(res.headers.location).toBe(`${WEB_URL}/auth/confirm-signup`);
      expect(await usersWithAccounts()).toEqual([
        {
          email: "eowyn@rohan.example",
          emailVerified: false,
          accounts: [{ provider: "discord", providerAccountId: "discord-3" }],
        },
      ]);
    });

    it("signs a returning Discord account in to its own account even after its email changed", async () => {
      const existing = await createAuthenticatedUser(prisma, module, {
        email: "merry@shire.example",
      });
      await prisma.account.create({
        data: {
          userId: existing.user.id,
          provider: "discord",
          providerAccountId: "discord-4",
        },
      });
      mockDiscord({
        id: "discord-4",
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

    it("marks a returning Google account verified when Google verified its address", async () => {
      const existing = await createAuthenticatedUser(prisma, module, {
        email: "pippin@shire.example",
        emailVerified: false,
      });
      await prisma.account.create({
        data: {
          userId: existing.user.id,
          provider: "google",
          providerAccountId: "google-5",
        },
      });
      mockGoogle({
        sub: "google-5",
        email: "Pippin@shire.example",
        email_verified: true,
      });

      await runFlow("google");

      expect(
        await prisma.user.findUniqueOrThrow({
          where: { id: existing.user.id },
          select: { emailVerified: true },
        }),
      ).toEqual({ emailVerified: true });
    });

    it("refuses a first sign-in without an email address", async () => {
      mockDiscord({ id: "discord-5", username: "tom", email: null });

      const res = await runFlow("discord");

      expect(res.headers.location).toBe(
        `${WEB_URL}/auth/signin?error=email_missing&provider=discord`,
      );
      expect(await prisma.user.count()).toBe(0);
    });

    it("gives every sign-in its own session, even from the same browser and address", async () => {
      const claims = {
        sub: "google-10",
        email: "pippin@shire.example",
        email_verified: true,
      };
      mockGoogle(claims);
      const normalWindow = await runFlow("google", "same-browser");
      mockGoogle(claims);
      const privateWindow = await runFlow("google", "same-browser");

      const sessions = await prisma.session.findMany({
        select: { id: true, tokenFamily: true },
      });
      expect(sessions).toHaveLength(2);
      expect(sessions[0]!.tokenFamily).not.toBe(sessions[1]!.tokenFamily);

      const privateCookies = cookiesFrom(privateWindow);
      await request(app.getHttpServer())
        .post("/v1/auth/logout")
        .set(
          "Cookie",
          `auth_token=${privateCookies["auth_token"]}; csrf_token=${privateCookies["csrf_token"]}`,
        )
        .set("x-csrf-token", decodeURIComponent(privateCookies["csrf_token"]!))
        .expect(204);
      await request(app.getHttpServer())
        .get("/v1/auth/me")
        .set("Cookie", `auth_token=${cookiesFrom(normalWindow)["auth_token"]}`)
        .expect(200);
    });

    it("refuses a callback whose state cookie was issued more than 10 minutes ago, before contacting Discord", async () => {
      mockDiscord({
        id: "discord-13",
        username: "bilbo",
        email: "bilbo@shire.example",
        verified: true,
      });
      vi.useFakeTimers({ toFake: ["Date"] });
      vi.setSystemTime(Date.now() - 11 * 60 * 1000);
      const start = await request(app.getHttpServer())
        .get("/v1/auth/discord")
        .expect(302);
      vi.useRealTimers();
      const state = new URL(start.headers.location!).searchParams.get("state");
      const stateCookie = cookiesFrom(start)["oauth_state_discord"];

      const res = await request(app.getHttpServer())
        .get("/v1/auth/discord/callback")
        .query({ code: "provider-code", state: state! })
        .set("Cookie", `oauth_state_discord=${stateCookie}`)
        .expect(302);

      expect(res.headers.location).toBe(
        `${WEB_URL}/auth/signin?error=oauth_failed&provider=discord`,
      );
      expect(await prisma.user.count()).toBe(0);
      // Discord was never asked to exchange the code.
      expect(nock.pendingMocks()).toHaveLength(2);
      nock.cleanAll();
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

    it("no longer offers linking another provider", async () => {
      const auth = await createAuthenticatedUser(prisma, module);
      await request(app.getHttpServer())
        .get("/v1/auth/discord/link")
        .set("Cookie", auth.cookie)
        .expect(404);
    });
  });

  describe("returning after sign-in", () => {
    async function returnToCookie(returnTo: string) {
      const start = await request(app.getHttpServer())
        .get("/v1/auth/google")
        .query({ return_to: returnTo })
        .expect(302);
      return cookiesFrom(start)["return_to"];
    }

    it("remembers a same-site page to return to", async () => {
      expect(await returnToCookie("/projects/echo?tab=map")).toBe(
        encodeURIComponent("/projects/echo?tab=map"),
      );
    });

    it("remembers nothing when the page to return to would open another site", async () => {
      const offSite = [
        "/\t/evil.example",
        "/\n/evil.example",
        "/..//evil.example",
        "/.//evil.example",
        "/\\evil.example",
        "/..\\/evil.example",
      ];
      const cookies: unknown[] = [];
      for (const returnTo of offSite)
        cookies.push(await returnToCookie(returnTo));

      expect(cookies).toEqual(offSite.map(() => undefined));
    });

    it("sends a signed-in user to their worlds when the remembered page would open another site", async () => {
      mockGoogle({
        sub: "google-return",
        email: "merry@buckland.example",
        email_verified: true,
      });
      const start = await request(app.getHttpServer())
        .get("/v1/auth/google")
        .expect(302);
      const state = new URL(start.headers.location!).searchParams.get("state");
      const stateCookie = cookiesFrom(start)["oauth_state_google"];

      const res = await request(app.getHttpServer())
        .get("/v1/auth/google/callback")
        .query({ code: "provider-code", state: state! })
        .set(
          "Cookie",
          `oauth_state_google=${stateCookie}; return_to=${encodeURIComponent("/\t/evil.example")}`,
        )
        .expect(302);

      expect(res.headers.location).toBe(`${WEB_URL}/projects`);
    });
  });

  describe("confirming a new account whose address another account gives", () => {
    /** A Discord account, then a Google sign-in with its address. */
    async function pendingGoogleSignup(): Promise<string> {
      mockDiscord({
        id: "discord-eowyn",
        username: "eowyn",
        email: "eowyn@rohan.example",
        verified: true,
      });
      await runFlow("discord");
      mockGoogle({
        sub: "google-eowyn",
        name: "Eowyn",
        email: "eowyn@rohan.example",
        email_verified: true,
      });
      const res = await runFlow("google");
      sentEmails = [];
      return `pending_signup=${cookiesFrom(res)["pending_signup"]}`;
    }

    it("keeps the pending sign-in in an HttpOnly, SameSite=Strict cookie", async () => {
      mockDiscord({
        id: "discord-6",
        username: "eowyn",
        email: "eowyn@rohan.example",
        verified: true,
      });
      await runFlow("discord");
      mockGoogle({
        sub: "google-6",
        email: "eowyn@rohan.example",
        email_verified: true,
      });

      const res = await runFlow("google");

      const header = (res.headers["set-cookie"] as unknown as string[]).find(
        (line) => line.startsWith("pending_signup="),
      );
      expect(header).toMatch(/HttpOnly/);
      expect(header).toMatch(/SameSite=Strict/);
      expect(header).toMatch(/Max-Age=600/);
    });

    it("describes the sign-in without naming how the existing account signs in", async () => {
      const cookie = await pendingGoogleSignup();

      const res = await request(app.getHttpServer())
        .get("/v1/auth/pending-signup")
        .set("Cookie", cookie)
        .expect(200);

      expect(res.body).toEqual({
        provider: "google",
        email: "eowyn@rohan.example",
      });
    });

    it("creates a separate account on confirmation and signs in to it, leaving the Discord account unchanged", async () => {
      const cookie = await pendingGoogleSignup();

      const res = await request(app.getHttpServer())
        .post("/v1/auth/pending-signup")
        .set("Cookie", cookie)
        .expect(200);

      expect(res.body).toEqual({ redirectTo: "/projects" });
      expect(await usersWithAccounts()).toEqual([
        {
          email: "eowyn@rohan.example",
          emailVerified: false,
          accounts: [
            { provider: "discord", providerAccountId: "discord-eowyn" },
          ],
        },
        {
          email: "eowyn@rohan.example",
          emailVerified: true,
          accounts: [{ provider: "google", providerAccountId: "google-eowyn" }],
        },
      ]);
      const me = await request(app.getHttpServer())
        .get("/v1/auth/me")
        .set("Cookie", `auth_token=${cookiesFrom(res)["auth_token"]}`)
        .expect(200);
      expect(me.body).toMatchObject({
        signInProvider: "google",
        emailVerified: true,
      });
      expect(sentEmails).toEqual([]);
    });

    it("sends a confirmed Discord account a code like any new Discord account", async () => {
      await googleUser("gandalf@shire.example", "google-1");
      mockDiscord({
        id: "discord-7",
        username: "mithrandir",
        email: "gandalf@shire.example",
        verified: true,
      });
      const pending = await runFlow("discord");

      await request(app.getHttpServer())
        .post("/v1/auth/pending-signup")
        .set(
          "Cookie",
          `pending_signup=${cookiesFrom(pending)["pending_signup"]}`,
        )
        .expect(200);

      expect(sentEmails).toEqual([
        { kind: "EMAIL_VERIFICATION_CODE", to: ["gandalf@shire.example"] },
      ]);
      expect(await prisma.user.count()).toBe(2);
    });

    it("creates nothing when the user cancels, and the cancelled sign-in can't be confirmed later", async () => {
      const cookie = await pendingGoogleSignup();

      await request(app.getHttpServer())
        .delete("/v1/auth/pending-signup")
        .set("Cookie", cookie)
        .expect(204);
      await request(app.getHttpServer())
        .post("/v1/auth/pending-signup")
        .set("Cookie", cookie)
        .expect(404);

      expect(await prisma.user.count()).toBe(1);
      expect(
        await prisma.account.count({ where: { provider: "google" } }),
      ).toBe(0);
    });

    it("creates one account when the same confirmation is sent twice", async () => {
      const cookie = await pendingGoogleSignup();

      await request(app.getHttpServer())
        .post("/v1/auth/pending-signup")
        .set("Cookie", cookie)
        .expect(200);
      const again = await request(app.getHttpServer())
        .post("/v1/auth/pending-signup")
        .set("Cookie", cookie)
        .expect(404);

      expect(cookiesFrom(again)["auth_token"]).toBeUndefined();
      expect(await prisma.user.count()).toBe(2);
    });

    function signupCookie(overrides: Partial<PendingSignup>, secret?: string) {
      const signup: PendingSignup = {
        nonce: "nonce-1",
        provider: "google",
        providerId: "google-forged",
        email: "eowyn@rohan.example",
        emailVerified: true,
        name: null,
        avatarUrl: null,
        returnTo: null,
        issuedAt: Date.now(),
        ...overrides,
      };
      return `pending_signup=${encodePendingSignup(
        signup,
        secret ?? process.env.JWT_SECRET!,
      )}`;
    }

    it("refuses a pending sign-in older than 10 minutes and creates nothing", async () => {
      const cookie = signupCookie({ issuedAt: Date.now() - 11 * 60 * 1000 });

      await request(app.getHttpServer())
        .get("/v1/auth/pending-signup")
        .set("Cookie", cookie)
        .expect(404);
      const res = await request(app.getHttpServer())
        .post("/v1/auth/pending-signup")
        .set("Cookie", cookie)
        .expect(404);

      expect(res.body.error).toBe("signup_expired");
      expect(await prisma.user.count()).toBe(0);
    });

    it("refuses a pending sign-in signed with another secret, or changed after signing", async () => {
      const forged = signupCookie({}, "another-secret-at-least-32-characters");
      const valid = signupCookie({});
      const [value, signature] = valid
        .slice("pending_signup=".length)
        .split(".");
      const changed = JSON.parse(Buffer.from(value!, "base64url").toString());
      changed.providerId = "google-someone-else";
      const tampered = `pending_signup=${Buffer.from(JSON.stringify(changed)).toString("base64url")}.${signature}`;

      for (const cookie of [forged, tampered]) {
        await request(app.getHttpServer())
          .post("/v1/auth/pending-signup")
          .set("Cookie", cookie)
          .expect(404);
      }

      expect(await prisma.user.count()).toBe(0);
    });

    it("sends a confirmed sign-in to its worlds when the stored return path leads to another site", async () => {
      // A pending sign-in from the release before this one may hold a path
      // that release's weaker check accepted.
      const offSite = ["/\t/evil.example", "/..//evil.example"];
      const redirects: unknown[] = [];
      for (const [index, returnTo] of offSite.entries()) {
        const res = await request(app.getHttpServer())
          .post("/v1/auth/pending-signup")
          .set(
            "Cookie",
            signupCookie({
              nonce: randomUUID(),
              providerId: `google-off-site-${index}`,
              returnTo,
            }),
          )
          .expect(200);
        redirects.push(res.body);
      }

      expect(redirects).toEqual([
        { redirectTo: "/projects" },
        { redirectTo: "/projects" },
      ]);
    });

    it("returns a confirmed sign-in to the same-site page it started from", async () => {
      const res = await request(app.getHttpServer())
        .post("/v1/auth/pending-signup")
        .set(
          "Cookie",
          signupCookie({ nonce: randomUUID(), returnTo: "/projects/echo" }),
        )
        .expect(200);

      expect(res.body).toEqual({ redirectTo: "/projects/echo" });
    });

    it("refuses a confirmation without a pending sign-in", async () => {
      await request(app.getHttpServer())
        .post("/v1/auth/pending-signup")
        .expect(404);
      expect(await prisma.user.count()).toBe(0);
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

describe.each([
  {
    setup: "Discord and LinkedIn not configured",
    unset: [
      "DISCORD_CLIENT_ID",
      "DISCORD_CLIENT_SECRET",
      "DISCORD_CALLBACK_URL",
      "LINKEDIN_CLIENT_ID",
      "LINKEDIN_CLIENT_SECRET",
      "LINKEDIN_CALLBACK_URL",
    ],
  },
  { setup: "user email off", unset: ["USER_EMAIL_ENABLED"] },
])("Sign-in providers with $setup (integration)", ({ unset }) => {
  const saved: Record<string, string | undefined> = {};
  let app: INestApplication;
  let prisma: PrismaService;

  beforeAll(async () => {
    for (const name of unset) {
      saved[name] = process.env[name];
      delete process.env[name];
    }
    ({ app, prisma } = await createTestApp());
  });

  afterAll(async () => {
    await cleanDatabase(prisma);
    await app.close();
    Object.assign(process.env, saved);
  });

  it("lists only Google", async () => {
    const res = await request(app.getHttpServer())
      .get("/v1/auth/providers")
      .expect(200);

    expect(res.body).toEqual({ providers: ["google"] });
  });

  it("answers 404 for a Discord or LinkedIn sign-in", async () => {
    await request(app.getHttpServer()).get("/v1/auth/discord").expect(404);
    await request(app.getHttpServer())
      .get("/v1/auth/linkedin/callback")
      .expect(404);
  });
});
