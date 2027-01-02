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
import nock from "nock";
import { INestApplication, Logger } from "@nestjs/common";
import { TestingModule } from "@nestjs/testing";
import { EventEmitter2 } from "@nestjs/event-emitter";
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
    returnTo?: string,
    signedInCookie?: string,
  ): Promise<request.Response> {
    const start = await request(app.getHttpServer())
      .get(`/v1/auth/${provider}`)
      .query(returnTo ? { return_to: returnTo } : {})
      .set("User-Agent", userAgent)
      .expect(302);
    const state = new URL(start.headers.location!).searchParams.get("state");
    expect(state).toBeTruthy();
    const stateCookieName = `oauth_state_${provider}`;
    const stateCookie = cookiesFrom(start)[stateCookieName];
    expect(stateCookie).toBeTruthy();
    const returnToCookie = cookiesFrom(start)["return_to"];

    return request(app.getHttpServer())
      .get(`/v1/auth/${provider}/callback`)
      .query({ code: "provider-code", state: state! })
      .set(
        "Cookie",
        [
          `${stateCookieName}=${stateCookie}`,
          ...(returnToCookie ? [`return_to=${returnToCookie}`] : []),
          ...(signedInCookie ? [signedInCookie] : []),
        ].join("; "),
      )
      .set("User-Agent", userAgent)
      .expect(302);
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

    it("ends the session that signing in again replaces in the same browser, and no other", async () => {
      const claims = {
        sub: "google-11",
        email: "merry@shire.example",
        email_verified: true,
      };
      mockGoogle(claims);
      const laptop = cookiesFrom(await runFlow("google"))["auth_token"];
      mockGoogle(claims);
      const first = cookiesFrom(await runFlow("google"))["auth_token"];
      mockGoogle(claims);
      const second = cookiesFrom(
        await runFlow("google", undefined, undefined, `auth_token=${first}`),
      )["auth_token"];

      const statuses = [];
      for (const token of [laptop, first, second]) {
        const res = await request(app.getHttpServer())
          .get("/v1/auth/me")
          .set("Cookie", `auth_token=${token}`);
        statuses.push(res.status);
      }
      expect(statuses).toEqual([200, 401, 200]);
    });

    it("logs sign-ins, refusals, and sign-outs without an address, name, or token", async () => {
      const lines: string[] = [];
      for (const level of ["log", "warn"] as const) {
        vi.spyOn(Logger.prototype, level).mockImplementation((message) => {
          lines.push(String(message));
        });
      }
      mockGoogle({
        sub: "google-12",
        name: "Peregrin Took",
        email: "peregrin@shire.example",
        email_verified: true,
      });
      const cookies = cookiesFrom(await runFlow("google"));
      mockLinkedIn({ sub: "linkedin-12", email: "peregrin@shire.example" });
      await runFlow("linkedin");
      await request(app.getHttpServer())
        .post("/v1/auth/logout")
        .set(
          "Cookie",
          `auth_token=${cookies["auth_token"]}; csrf_token=${cookies["csrf_token"]}`,
        )
        .set("x-csrf-token", decodeURIComponent(cookies["csrf_token"]!))
        .expect(204);

      const user = await prisma.user.findFirstOrThrow({
        select: { id: true, sessions: { select: { id: true } } },
      });
      const session = user.sessions[0]!.id;
      expect(lines.filter((line) => line.startsWith("sign-"))).toEqual([
        expect.stringMatching(
          new RegExp(
            `^sign-in provider=google user=${user.id} session=${session} ip=\\S+$`,
          ),
        ),
        expect.stringMatching(
          /^sign-in refused provider=linkedin reason=account_exists ip=\S+$/,
        ),
        `sign-out user=${user.id} session=${session}`,
      ]);
      expect(lines.join("\n")).not.toMatch(/peregrin|took|shire\.example/i);
      expect(lines.join("\n")).not.toContain(cookies["auth_token"]);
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

  describe("a first sign-in whose address another account gives", () => {
    /** An existing account with `email` that signs in with each of `providers`. */
    async function existingAccount(
      email: string,
      providers: Array<{ provider: string; providerAccountId: string }>,
      emailVerified = true,
    ) {
      const auth = await createAuthenticatedUser(prisma, module, {
        email,
        emailVerified,
      });
      for (const account of providers) {
        await prisma.account.create({
          data: { userId: auth.user.id, ...account },
        });
      }
      return auth;
    }

    it("refuses a Google sign-in whose address a verified Discord account gives in another case, names Discord, and creates nothing", async () => {
      await existingAccount("gandalf@shire.example", [
        { provider: "discord", providerAccountId: "discord-1" },
      ]);
      mockGoogle({
        sub: "google-1",
        email: "Gandalf@Shire.example",
        email_verified: true,
      });

      const res = await runFlow("google");

      expect(res.headers.location).toBe(
        `${WEB_URL}/auth/signin?error=account_exists&provider=google&existing=discord`,
      );
      expect(cookiesFrom(res)["auth_token"]).toBeUndefined();
      expect(await usersWithAccounts()).toEqual([
        {
          email: "gandalf@shire.example",
          emailVerified: true,
          accounts: [{ provider: "discord", providerAccountId: "discord-1" }],
        },
      ]);
      expect(sentEmails).toEqual([]);
    });

    it("refuses without naming a provider when the signing-in provider did not verify the address", async () => {
      await existingAccount("gandalf@shire.example", [
        { provider: "discord", providerAccountId: "discord-1" },
      ]);
      mockGoogle({
        sub: "google-1",
        email: "gandalf@shire.example",
        email_verified: false,
      });

      const res = await runFlow("google");

      expect(res.headers.location).toBe(
        `${WEB_URL}/auth/signin?error=account_exists&provider=google`,
      );
      expect(await usersWithAccounts()).toEqual([
        {
          email: "gandalf@shire.example",
          emailVerified: true,
          accounts: [{ provider: "discord", providerAccountId: "discord-1" }],
        },
      ]);
    });

    it("names every provider the existing accounts sign in with, once each, in the order the buttons appear", async () => {
      await existingAccount("eowyn@rohan.example", [
        { provider: "linkedin", providerAccountId: "linkedin-1" },
        { provider: "google", providerAccountId: "google-1" },
      ]);
      await existingAccount("Eowyn@rohan.example", [
        { provider: "google", providerAccountId: "google-2" },
      ]);
      mockDiscord({
        id: "discord-1",
        username: "eowyn",
        email: "eowyn@rohan.example",
        verified: true,
      });

      const res = await runFlow("discord");

      expect(res.headers.location).toBe(
        `${WEB_URL}/auth/signin?error=account_exists&provider=discord&existing=google%2Clinkedin`,
      );
      expect(await prisma.user.count()).toBe(2);
    });

    it("keeps the page to return to when it refuses", async () => {
      await existingAccount("gandalf@shire.example", [
        { provider: "discord", providerAccountId: "discord-1" },
      ]);
      mockGoogle({
        sub: "google-1",
        email: "gandalf@shire.example",
        email_verified: true,
      });

      const res = await runFlow(
        "google",
        "test-browser",
        "/oauth/authorize?x=1",
      );

      expect(res.headers.location).toBe(
        `${WEB_URL}/auth/signin?error=account_exists&provider=google&existing=discord&return_to=%2Foauth%2Fauthorize%3Fx%3D1`,
      );
    });

    it("creates a new account when the account that gives the address never verified it", async () => {
      await existingAccount(
        "eowyn@rohan.example",
        [{ provider: "discord", providerAccountId: "discord-1" }],
        false,
      );
      mockGoogle({
        sub: "google-1",
        email: "eowyn@rohan.example",
        email_verified: true,
      });

      const res = await runFlow("google");

      expect(res.headers.location).toBe(`${WEB_URL}/projects`);
      expect(await usersWithAccounts()).toEqual([
        {
          email: "eowyn@rohan.example",
          emailVerified: false,
          accounts: [{ provider: "discord", providerAccountId: "discord-1" }],
        },
        {
          email: "eowyn@rohan.example",
          emailVerified: true,
          accounts: [{ provider: "google", providerAccountId: "google-1" }],
        },
      ]);
    });

    it("signs a returning provider account in to its own account when another verified account gives the same address", async () => {
      await existingAccount("merry@shire.example", [
        { provider: "google", providerAccountId: "google-1" },
      ]);
      const discordAccount = await existingAccount("merry@shire.example", [
        { provider: "discord", providerAccountId: "discord-1" },
      ]);
      mockDiscord({
        id: "discord-1",
        username: "merry",
        email: "merry@shire.example",
        verified: true,
      });

      const res = await runFlow("discord");

      expect(res.headers.location).toBe(`${WEB_URL}/projects`);
      const me = await request(app.getHttpServer())
        .get("/v1/auth/me")
        .set("Cookie", `auth_token=${cookiesFrom(res)["auth_token"]}`)
        .expect(200);
      expect(me.body.id).toBe(discordAccount.user.id);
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
