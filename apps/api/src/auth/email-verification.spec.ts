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
import request from "supertest";
import { INestApplication } from "@nestjs/common";
import { TestingModule } from "@nestjs/testing";
import { EventEmitter2 } from "@nestjs/event-emitter";
import { PrismaService } from "../prisma/prisma.service";
import { ProjectsService } from "../projects/projects.service";
import { ApiKeysService } from "../api-keys/api-keys.service";
import {
  cleanDatabase,
  createAuthenticatedUser,
  createTestApp,
} from "../test/helpers";
import { EmailVerificationService } from "./services/email-verification.service";

describe("Email verification (integration)", () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let module: TestingModule;
  let sent: Array<{ to: readonly string[]; subject: string; text: string }>;

  beforeAll(async () => {
    ({ app, prisma, module } = await createTestApp());
  });

  afterAll(async () => {
    await cleanDatabase(prisma);
    await app.close();
  });

  beforeEach(async () => {
    await cleanDatabase(prisma);
    sent = [];
    const events = module.get(EventEmitter2);
    const emit = events.emit.bind(events);
    vi.spyOn(events, "emit").mockImplementation((event, ...values) => {
      if (event === "email.send") {
        sent.push(values[0] as (typeof sent)[number]);
        return true;
      }
      return emit(event, ...values);
    });
  });

  afterEach(() => {
    vi.restoreAllMocks();
    vi.useRealTimers();
  });

  /** An account that signed up through Discord and has not verified. */
  async function unverifiedUser(email = "frodo@shire.example") {
    return createAuthenticatedUser(prisma, module, {
      email,
      emailVerified: false,
    });
  }

  function lastCode(): string {
    const match = /code is (\d{6})\./.exec(sent.at(-1)!.text);
    return match![1]!;
  }

  type Auth = Awaited<ReturnType<typeof unverifiedUser>>;
  const api = (auth: Auth) => ({
    get: (path: string) =>
      request(app.getHttpServer()).get(path).set("Cookie", auth.cookie),
    post: (path: string, body?: object) =>
      request(app.getHttpServer())
        .post(path)
        .set("Cookie", auth.cookie)
        .set("x-csrf-token", auth.csrfToken)
        .send(body ?? {}),
    put: (path: string, body: object) =>
      request(app.getHttpServer())
        .put(path)
        .set("Cookie", auth.cookie)
        .set("x-csrf-token", auth.csrfToken)
        .send(body),
  });

  describe("what an unverified account can do", () => {
    it("is refused every other route with email_unverified", async () => {
      const auth = await unverifiedUser();

      const projects = await api(auth).get("/v1/projects").expect(403);
      const create = await api(auth)
        .post("/v1/projects", { name: "Shire" })
        .expect(403);

      expect(projects.body.error).toBe("email_unverified");
      expect(create.body.error).toBe("email_unverified");
      expect(await prisma.project.count()).toBe(0);
    });

    it("can read itself, see its verification status, and sign out", async () => {
      const auth = await unverifiedUser();

      const me = await api(auth).get("/v1/auth/me").expect(200);
      const status = await api(auth)
        .get("/v1/auth/email-verification")
        .expect(200);
      await api(auth).post("/v1/auth/logout").expect(204);

      expect(me.body).toMatchObject({
        email: "frodo@shire.example",
        emailVerified: false,
      });
      expect(status.body).toEqual({
        email: "frodo@shire.example",
        verified: false,
        codeSentAt: null,
      });
    });

    it("can't create an API key for a world it owns", async () => {
      const auth = await unverifiedUser();
      const project = await module
        .get(ProjectsService)
        .create(auth.user.id, { name: "Shire" });

      await api(auth)
        .post(`/v1/projects/${project.slug}/api-keys`, { name: "key" })
        .expect(403);

      expect(await prisma.apiKey.count()).toBe(0);
    });

    it("can't use an API key or the MCP endpoint while its address is unverified", async () => {
      const auth = await createAuthenticatedUser(prisma, module);
      const project = await module
        .get(ProjectsService)
        .create(auth.user.id, { name: "Shire" });
      const key = await module
        .get(ApiKeysService)
        .create(project.id, auth.user.id, { name: "key" });
      await prisma.user.update({
        where: { id: auth.user.id },
        data: { emailVerified: false },
      });

      await request(app.getHttpServer())
        .get(`/v1/projects/${project.slug}/entities`)
        .set("Authorization", `Bearer ${key.key}`)
        .expect(403);
      await request(app.getHttpServer())
        .post(`/v1/mcp/${project.slug}`)
        .set("Authorization", `Bearer ${key.key}`)
        .set("Accept", "application/json, text/event-stream")
        .send({
          jsonrpc: "2.0",
          id: 1,
          method: "initialize",
          params: {
            protocolVersion: "2025-06-18",
            capabilities: {},
            clientInfo: { name: "test", version: "1" },
          },
        })
        .expect(403);
    });
  });

  describe("verifying with a code", () => {
    it("emails a 6-digit code with no link, and stores only its hash", async () => {
      const auth = await unverifiedUser();

      await api(auth).post("/v1/auth/email-verification/code").expect(204);

      expect(sent).toHaveLength(1);
      expect(sent[0]!.to).toEqual(["frodo@shire.example"]);
      expect(sent[0]!.subject).toBe("Your Loreum verification code");
      expect(sent[0]!.text).not.toMatch(/https?:|www\.|loreum\.app|\//i);
      const row = await prisma.emailVerification.findUniqueOrThrow({
        where: { userId: auth.user.id },
      });
      expect(row.codeHash).not.toContain(lastCode());
    });

    it("marks the address verified with the right code, after which the API answers", async () => {
      const auth = await unverifiedUser();
      await api(auth).post("/v1/auth/email-verification/code").expect(204);

      await api(auth)
        .post("/v1/auth/email-verification/verify", { code: lastCode() })
        .expect(204);

      await api(auth).get("/v1/projects").expect(200);
      expect(
        await prisma.user.findUniqueOrThrow({
          where: { id: auth.user.id },
          select: { emailVerified: true },
        }),
      ).toEqual({ emailVerified: true });
      expect(await prisma.emailVerification.count()).toBe(0);
    });

    it("refuses the right code when another account has verified the address, and names how that account signs in", async () => {
      const first = await createAuthenticatedUser(prisma, module, {
        email: "Frodo@shire.example",
        emailVerified: true,
      });
      await prisma.account.create({
        data: {
          userId: first.user.id,
          provider: "google",
          providerAccountId: "google-1",
        },
      });
      const auth = await unverifiedUser();
      await api(auth).post("/v1/auth/email-verification/code").expect(204);

      const res = await api(auth)
        .post("/v1/auth/email-verification/verify", { code: lastCode() })
        .expect(409);

      expect(res.body).toEqual({
        statusCode: 409,
        error: "account_exists",
        message:
          "This email already belongs to a Loreum account that signs in with Google. Sign out and sign in to that account, or change the address here.",
      });
      expect(
        await prisma.user.findUniqueOrThrow({
          where: { id: auth.user.id },
          select: { emailVerified: true },
        }),
      ).toEqual({ emailVerified: false });
    });

    it("verifies only one of two accounts that enter their codes for the same address at once", async () => {
      const accounts = [await unverifiedUser(), await unverifiedUser()];
      const codes: string[] = [];
      for (const [i, auth] of accounts.entries()) {
        await prisma.account.create({
          data: {
            userId: auth.user.id,
            provider: "discord",
            providerAccountId: `discord-${i}`,
          },
        });
        await api(auth).post("/v1/auth/email-verification/code").expect(204);
        codes.push(lastCode());
      }

      const answers = await Promise.all(
        accounts.map((auth, i) =>
          api(auth).post("/v1/auth/email-verification/verify", {
            code: codes[i],
          }),
        ),
      );

      expect(answers.map((res) => res.status).sort()).toEqual([204, 409]);
      expect(await prisma.user.count({ where: { emailVerified: true } })).toBe(
        1,
      );
    });

    it("refuses a wrong code, and after 5 wrong codes refuses the right one too", async () => {
      const auth = await unverifiedUser();
      await api(auth).post("/v1/auth/email-verification/code").expect(204);
      const code = lastCode();
      const wrong = code === "000000" ? "111111" : "000000";

      const first = await api(auth)
        .post("/v1/auth/email-verification/verify", { code: wrong })
        .expect(400);
      for (let i = 0; i < 4; i++) {
        await api(auth)
          .post("/v1/auth/email-verification/verify", { code: wrong })
          .expect(400);
      }
      const right = await api(auth)
        .post("/v1/auth/email-verification/verify", { code })
        .expect(400);

      expect(first.body.error).toBe("code_wrong");
      expect(right.body.error).toBe("code_expired");
      expect(
        (await prisma.user.findUniqueOrThrow({ where: { id: auth.user.id } }))
          .emailVerified,
      ).toBe(false);
    });

    it("compares at most 5 codes even when many guesses arrive at once", async () => {
      const auth = await unverifiedUser();
      const verification = module.get(EmailVerificationService);
      await verification.sendCode(auth.user.id);
      const code = lastCode();
      const wrong = code === "000000" ? "111111" : "000000";
      // Every comparison hashes the guessed code, so counting hash calls
      // counts the guesses that were actually checked.
      const hash = vi.spyOn(
        verification as unknown as { hash: () => string },
        "hash",
      );

      const results = await Promise.allSettled(
        Array.from({ length: 20 }, () =>
          verification.verify(auth.user.id, wrong),
        ),
      );

      expect(results.every((r) => r.status === "rejected")).toBe(true);
      expect(hash).toHaveBeenCalledTimes(5);
      expect(
        (
          await prisma.emailVerification.findUniqueOrThrow({
            where: { userId: auth.user.id },
          })
        ).attempts,
      ).toBe(5);
      await expect(
        verification.verify(auth.user.id, code),
      ).rejects.toMatchObject({ response: { error: "code_expired" } });
    });

    it("refuses a code 10 minutes after it was sent", async () => {
      const auth = await unverifiedUser();
      const verification = module.get(EmailVerificationService);
      const sentAt = new Date("2026-12-15T10:00:00Z");
      await verification.sendCode(auth.user.id, sentAt);

      await expect(
        verification.verify(
          auth.user.id,
          lastCode(),
          new Date("2026-12-15T10:10:00Z"),
        ),
      ).rejects.toMatchObject({ response: { error: "code_expired" } });
    });

    it("refuses a code sent to an address the account no longer has", async () => {
      const auth = await unverifiedUser();
      await api(auth).post("/v1/auth/email-verification/code").expect(204);
      await prisma.user.update({
        where: { id: auth.user.id },
        data: { email: "samwise@shire.example" },
      });

      const res = await api(auth)
        .post("/v1/auth/email-verification/verify", { code: lastCode() })
        .expect(400);

      expect(res.body.error).toBe("code_expired");
    });

    it("refuses a code that isn't 6 digits", async () => {
      const auth = await unverifiedUser();

      const res = await api(auth)
        .post("/v1/auth/email-verification/verify", { code: "12345" })
        .expect(400);

      expect(res.body.message).toEqual([
        "Enter the 6-digit code from the email",
      ]);
    });
  });

  describe("sending codes", () => {
    it("makes the account wait a minute before another code to the same address", async () => {
      const auth = await unverifiedUser();
      const verification = module.get(EmailVerificationService);
      await verification.sendCode(
        auth.user.id,
        new Date("2026-12-15T10:00:00Z"),
      );

      await expect(
        verification.sendCode(auth.user.id, new Date("2026-12-15T10:00:30Z")),
      ).rejects.toMatchObject({
        status: 429,
        response: { retryAfterSeconds: 30 },
      });
      await verification.sendCode(
        auth.user.id,
        new Date("2026-12-15T10:01:00Z"),
      );
      expect(sent).toHaveLength(2);
    });

    it("sends at most 5 codes an hour, even to new addresses", async () => {
      const auth = await unverifiedUser();
      const verification = module.get(EmailVerificationService);
      const moveTo = (email: string) =>
        prisma.user.update({ where: { id: auth.user.id }, data: { email } });
      for (let minute = 0; minute < 5; minute++) {
        await moveTo(`frodo${minute}@shire.example`);
        await verification.sendCode(
          auth.user.id,
          new Date(Date.UTC(2026, 11, 15, 10, minute * 2)),
        );
      }
      await moveTo("frodo@shire.example");

      await expect(
        verification.sendCode(auth.user.id, new Date("2026-12-15T10:30:00Z")),
      ).rejects.toMatchObject({ status: 429 });
      await verification.sendCode(
        auth.user.id,
        new Date("2026-12-15T11:00:00Z"),
      );
      expect(sent).toHaveLength(6);
    });

    it("sends one address at most 10 codes a day, from any accounts and with any +tag", async () => {
      const verification = module.get(EmailVerificationService);
      const at = (hour: number) => new Date(Date.UTC(2026, 11, 15, hour));
      for (let i = 0; i < 10; i++) {
        const { user } = await unverifiedUser(`Bilbo+${i}@shire.example`);
        await verification.sendCode(user.id, at(0));
      }
      const { user } = await unverifiedUser("bilbo@shire.example");

      await expect(
        verification.sendCode(user.id, at(23)),
      ).rejects.toMatchObject({
        status: 429,
        response: {
          error: "code_rate_limited",
          message:
            "This address has had as many codes as Loreum sends in a day. Try again tomorrow.",
        },
      });
      await verification.sendCode(user.id, at(24));

      expect(sent).toHaveLength(11);
    });

    it("sends one address no more than 10 codes when many accounts ask at once", async () => {
      const verification = module.get(EmailVerificationService);
      const users = [];
      for (let i = 0; i < 12; i++) {
        users.push((await unverifiedUser("bilbo@shire.example")).user.id);
      }

      const answers = await Promise.allSettled(
        users.map((id) => verification.sendCode(id)),
      );

      expect(answers.filter((a) => a.status === "fulfilled")).toHaveLength(10);
      expect(sent).toHaveLength(10);
    });

    it("lets one account use at most 5 of an address's codes in a day", async () => {
      const verification = module.get(EmailVerificationService);
      const { user } = await unverifiedUser("bilbo@shire.example");
      const at = (hour: number) => new Date(Date.UTC(2026, 11, 15, hour));
      for (let i = 0; i < 5; i++) await verification.sendCode(user.id, at(i));

      await expect(verification.sendCode(user.id, at(6))).rejects.toMatchObject(
        { status: 429 },
      );
      const other = await unverifiedUser("bilbo@shire.example");
      await verification.sendCode(other.user.id, at(6));

      expect(sent).toHaveLength(6);
    });

    it("answers 429 over HTTP when a code is asked for too soon", async () => {
      const auth = await unverifiedUser();
      await api(auth).post("/v1/auth/email-verification/code").expect(204);

      const res = await api(auth)
        .post("/v1/auth/email-verification/code")
        .expect(429);

      expect(res.body.error).toBe("code_rate_limited");
    });

    it("sends a code to a changed address, which then verifies the new address", async () => {
      const auth = await unverifiedUser();
      await api(auth).post("/v1/auth/email-verification/code").expect(204);

      await api(auth)
        .put("/v1/auth/email-verification/email", {
          email: " samwise@shire.example ",
        })
        .expect(204);
      const newCode = lastCode();

      expect(sent.map((email) => email.to)).toEqual([
        ["frodo@shire.example"],
        ["samwise@shire.example"],
      ]);
      await api(auth)
        .post("/v1/auth/email-verification/verify", { code: newCode })
        .expect(204);
      expect(
        await prisma.user.findUniqueOrThrow({
          where: { id: auth.user.id },
          select: { email: true, emailVerified: true },
        }),
      ).toEqual({ email: "samwise@shire.example", emailVerified: true });
    });
  });

  describe("a verified account", () => {
    it("never needs a code and can't change its address this way", async () => {
      const auth = await createAuthenticatedUser(prisma, module, {
        email: "gandalf@shire.example",
      });

      const me = await api(auth).get("/v1/auth/me").expect(200);
      await api(auth).post("/v1/auth/email-verification/code").expect(409);
      await api(auth)
        .put("/v1/auth/email-verification/email", {
          email: "saruman@isengard.example",
        })
        .expect(409);

      expect(me.body.emailVerified).toBe(true);
      expect(sent).toEqual([]);
      expect(
        (await prisma.user.findUniqueOrThrow({ where: { id: auth.user.id } }))
          .email,
      ).toBe("gandalf@shire.example");
    });
  });
});
