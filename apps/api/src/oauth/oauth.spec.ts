import { INestApplication, Logger } from "@nestjs/common";
import { TestingModule } from "@nestjs/testing";
import * as crypto from "crypto";
import * as nodeHttp from "http";
import { AddressInfo } from "net";
import request from "supertest";
import { describe, it, expect, beforeAll, afterAll, vi } from "vitest";
import {
  createTestApp,
  createAuthenticatedUser,
  cleanDatabase,
} from "../test/helpers";
import { TestMcpClient } from "../test/mcp-client";
import { PrismaService } from "../prisma/prisma.service";
import { ProjectsService } from "../projects/projects.service";
import { isCimdClientId, isPrivateAddress } from "./cimd.service";
import { OAuthService } from "./oauth.service";
import { OAuthClientsService } from "./oauth-clients.service";
import { hashSecret } from "./tokens";

const ISSUER = "http://localhost:3021";
const CALLBACK = "https://claude.ai/api/mcp/auth_callback";

function pkce() {
  const verifier = crypto.randomBytes(48).toString("base64url");
  const challenge = crypto
    .createHash("sha256")
    .update(verifier)
    .digest("base64url");
  return { verifier, challenge };
}

describe("MCP OAuth authorization server (integration)", () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let module: TestingModule;
  let cookie: string;
  let csrfToken: string;
  let projectSlug: string;
  let otherProjectSlug: string;
  let foreignProjectSlug: string;
  let clientId: string;
  let ownerId: string;

  const http = () => request(app.getHttpServer());
  const http_ = http;

  /** Runs authorize → consent(allow) and returns the code + redirect URL. */
  async function authorizeAndConsent(opts: {
    challenge: string;
    redirectUri?: string;
    resource?: string;
    projectSlug?: string;
    permissions?: "READ_ONLY" | "READ_WRITE";
    scope?: string;
    state?: string;
  }) {
    const params: Record<string, string> = {
      response_type: "code",
      client_id: clientId,
      redirect_uri: opts.redirectUri ?? CALLBACK,
      code_challenge: opts.challenge,
      code_challenge_method: "S256",
      state: opts.state ?? "xyz",
    };
    if (opts.resource) params.resource = opts.resource;
    if (opts.scope) params.scope = opts.scope;

    const auth = await http().get("/v1/oauth/authorize").query(params);
    expect(auth.status).toBe(302);
    const consentUrl = new URL(auth.headers.location!);
    expect(consentUrl.origin + consentUrl.pathname).toBe(
      "http://localhost:3020/authorize",
    );
    expect(consentUrl.searchParams.get("client_id")).toBe(clientId);

    const consent = await http()
      .post("/v1/oauth/consent")
      .set("Cookie", cookie)
      .set("x-csrf-token", csrfToken)
      .send({
        decision: "allow",
        projectSlug: opts.projectSlug,
        permissions: opts.permissions,
        ...params,
      });
    return consent;
  }

  async function exchange(
    code: string,
    verifier: string,
    extra: Record<string, string> = {},
  ) {
    return http()
      .post("/v1/oauth/token")
      .type("form")
      .send({
        grant_type: "authorization_code",
        client_id: clientId,
        code,
        code_verifier: verifier,
        redirect_uri: CALLBACK,
        ...extra,
      });
  }

  async function fullFlow(
    opts: {
      resource?: string;
      projectSlug?: string;
      permissions?: "READ_ONLY" | "READ_WRITE";
    } = {},
  ) {
    const { verifier, challenge } = pkce();
    const consent = await authorizeAndConsent({ challenge, ...opts });
    expect(consent.status, JSON.stringify(consent.body)).toBe(200);
    const redirect = new URL(consent.body.redirect);
    const code = redirect.searchParams.get("code")!;
    const token = await exchange(code, verifier);
    expect(token.status, JSON.stringify(token.body)).toBe(200);
    return token.body as {
      access_token: string;
      refresh_token: string;
      scope: string;
      expires_in: number;
    };
  }

  beforeAll(async () => {
    ({ app, prisma, module } = await createTestApp());
    await cleanDatabase(prisma);

    const auth = await createAuthenticatedUser(prisma, module, {
      email: "oauth-owner@example.com",
    });
    cookie = auth.cookie;
    csrfToken = auth.csrfToken;
    ownerId = auth.user.id;

    const projectsService = module.get(ProjectsService);
    projectSlug = (
      await projectsService.create(auth.user.id, { name: "OAuth World" })
    ).slug;
    otherProjectSlug = (
      await projectsService.create(auth.user.id, { name: "Second World" })
    ).slug;

    const stranger = await createAuthenticatedUser(prisma, module, {
      email: "stranger@example.com",
    });
    foreignProjectSlug = (
      await projectsService.create(stranger.user.id, { name: "Not Yours" })
    ).slug;
  });

  afterAll(async () => {
    await app.close();
  });

  // ---------------------------------------------------------------------------

  describe("discovery", () => {
    it("serves RFC 8414 authorization server metadata at the origin root", async () => {
      const res = await http().get("/.well-known/oauth-authorization-server");
      expect(res.status).toBe(200);
      expect(res.body).toMatchObject({
        issuer: ISSUER,
        authorization_endpoint: `${ISSUER}/v1/oauth/authorize`,
        token_endpoint: `${ISSUER}/v1/oauth/token`,
        registration_endpoint: `${ISSUER}/v1/oauth/register`,
        code_challenge_methods_supported: ["S256"],
        response_types_supported: ["code"],
      });
      expect(res.body.token_endpoint_auth_methods_supported).toContain("none");
      expect(res.body.grant_types_supported).toEqual([
        "authorization_code",
        "refresh_token",
      ]);
    });

    it("serves RFC 9728 protected resource metadata per project", async () => {
      const res = await http().get(
        `/.well-known/oauth-protected-resource/v1/mcp/${projectSlug}`,
      );
      expect(res.status).toBe(200);
      expect(res.body).toMatchObject({
        resource: `${ISSUER}/v1/mcp/${projectSlug}`,
        authorization_servers: [ISSUER],
        scopes_supported: ["read", "write"],
        bearer_methods_supported: ["header"],
      });
    });

    it("does not advertise a project-less protected resource", async () => {
      const res = await http().get("/.well-known/oauth-protected-resource");
      expect(res.status).toBe(404);
    });

    it("allows any origin to read discovery documents", async () => {
      const res = await http()
        .get("/.well-known/oauth-authorization-server")
        .set("Origin", "https://inspector.example");
      expect(res.headers["access-control-allow-origin"]).toBe("*");
    });
  });

  // ---------------------------------------------------------------------------

  describe("dynamic client registration (RFC 7591)", () => {
    it("registers a public client", async () => {
      const res = await http()
        .post("/v1/oauth/register")
        .send({
          client_name: "Claude",
          redirect_uris: [
            CALLBACK,
            "http://localhost/callback",
            "http://127.0.0.1/callback",
          ],
          token_endpoint_auth_method: "none",
          grant_types: ["authorization_code", "refresh_token"],
          response_types: ["code"],
        });
      expect(res.status, JSON.stringify(res.body)).toBe(201);
      expect(res.body.client_id).toBeTruthy();
      expect(res.body.client_secret).toBeUndefined();
      expect(res.body.token_endpoint_auth_method).toBe("none");
      clientId = res.body.client_id;
    });

    it("issues a secret to confidential clients and accepts it at the token endpoint via Basic auth", async () => {
      const reg = await http()
        .post("/v1/oauth/register")
        .send({ client_name: "Confidential", redirect_uris: [CALLBACK] });
      expect(reg.status).toBe(201);
      expect(reg.body.client_secret).toMatch(/^lrms_/);
      expect(reg.body.token_endpoint_auth_method).toBe("client_secret_basic");

      const basic = Buffer.from(
        `${reg.body.client_id}:${reg.body.client_secret}`,
      ).toString("base64");
      const res = await http()
        .post("/v1/oauth/token")
        .set("Authorization", `Basic ${basic}`)
        .type("form")
        .send({
          grant_type: "authorization_code",
          code: "nope",
          code_verifier: "x".repeat(43),
        });
      // Authenticated fine; the code itself is bogus.
      expect(res.status).toBe(400);
      expect(res.body.error).toBe("invalid_grant");

      const wrong = await http()
        .post("/v1/oauth/token")
        .type("form")
        .send({
          grant_type: "authorization_code",
          client_id: reg.body.client_id,
          client_secret: "bad",
          code: "nope",
          code_verifier: "x".repeat(43),
        });
      expect(wrong.status).toBe(401);
      expect(wrong.body.error).toBe("invalid_client");
    });

    it("rejects dangerous or non-loopback http redirect URIs", async () => {
      for (const uri of [
        "javascript:alert(1)",
        "http://evil.example/callback",
      ]) {
        const res = await http()
          .post("/v1/oauth/register")
          .send({ redirect_uris: [uri] });
        expect(res.status, uri).toBe(400);
        expect(res.body.error).toBe("invalid_redirect_uri");
      }
    });
  });

  // ---------------------------------------------------------------------------

  describe("registration abuse", () => {
    it("logs a registration's name quoted and counts its redirect URIs", async () => {
      const log = vi.spyOn(Logger.prototype, "log");
      try {
        const res = await http()
          .post("/v1/oauth/register")
          .send({
            client_name: "Claude\n[Nest] 1 - LOG forged line",
            redirect_uris: [CALLBACK, "http://localhost/callback"],
            token_endpoint_auth_method: "none",
          })
          .expect(201);

        const lines = log.mock.calls
          .map(([message]) => String(message))
          .filter((message) => message.startsWith("register "));
        expect(lines).toEqual([
          `register client=${res.body.client_id} name="Claude\\n[Nest] 1 - LOG forged line" auth=none redirects=2`,
        ]);
      } finally {
        log.mockRestore();
      }
    });

    it("rate limits registration far below the default limit", async () => {
      const throttleSetting = process.env.THROTTLE_DISABLED;
      process.env.THROTTLE_DISABLED = "false";
      try {
        const statuses = await Promise.all(
          Array.from({ length: 8 }, () =>
            http()
              .post("/v1/oauth/register")
              .send({
                redirect_uris: [CALLBACK],
                token_endpoint_auth_method: "none",
              })
              .then((res) => res.status),
          ),
        );

        // 2 a second; a window boundary during the burst can allow 2 more.
        const allowed = statuses.filter((s) => s === 201).length;
        expect(allowed).toBeGreaterThanOrEqual(2);
        expect(allowed).toBeLessThanOrEqual(4);
        expect(statuses.filter((s) => s === 429)).toHaveLength(8 - allowed);
      } finally {
        process.env.THROTTLE_DISABLED = throttleSetting;
      }
    });

    it("keeps a day-old client whose user tried to authorize within the day", async () => {
      const dayAndAMinuteAgo = new Date(
        Date.now() - 24 * 60 * 60 * 1000 - 60_000,
      );
      const reg = await http()
        .post("/v1/oauth/register")
        .send({ redirect_uris: [CALLBACK], token_endpoint_auth_method: "none" })
        .expect(201);
      await prisma.oAuthClient.update({
        where: { clientId: reg.body.client_id },
        data: { createdAt: dayAndAMinuteAgo },
      });
      const { challenge } = pkce();
      await http()
        .get("/v1/oauth/authorize")
        .query({
          response_type: "code",
          client_id: reg.body.client_id,
          redirect_uri: CALLBACK,
          code_challenge: challenge,
          code_challenge_method: "S256",
        })
        .expect(302);

      await module.get(OAuthClientsService).pruneUnusedClients();

      expect(
        await prisma.oAuthClient.count({
          where: { clientId: reg.body.client_id },
        }),
      ).toBe(1);
    });

    it("deletes grant-less clients unused for a day or over a week old, and keeps the rest", async () => {
      const dayAndAMinuteAgo = new Date(
        Date.now() - 24 * 60 * 60 * 1000 - 60_000,
      );
      const client = (
        clientId: string,
        registration: string,
        createdAt: Date,
      ) =>
        prisma.oAuthClient.create({
          data: {
            clientId,
            redirectUris: [CALLBACK],
            registration,
            createdAt,
          },
        });
      await client("prune-old-unused", "dynamic", dayAndAMinuteAgo);
      await client("prune-new-unused", "dynamic", new Date());
      await client("prune-old-cimd", "cimd", dayAndAMinuteAgo);
      await client("prune-new-cimd", "cimd", new Date());
      await prisma.$executeRaw`
        UPDATE "oauth_clients" SET "updatedAt" = "createdAt"
        WHERE "clientId" LIKE 'prune-%-cimd'`;
      await prisma.oAuthClient.create({
        data: {
          clientId: "prune-week-old-tried-today",
          redirectUris: [CALLBACK],
          createdAt: new Date(Date.now() - 8 * 24 * 60 * 60 * 1000),
          lastAuthorizeAt: new Date(),
        },
      });
      await prisma.oAuthClient.create({
        data: {
          clientId: "prune-old-tried-long-ago",
          redirectUris: [CALLBACK],
          createdAt: dayAndAMinuteAgo,
          lastAuthorizeAt: dayAndAMinuteAgo,
        },
      });
      const granted = await client(
        "prune-old-granted",
        "dynamic",
        dayAndAMinuteAgo,
      );
      const project = await prisma.project.findUniqueOrThrow({
        where: { slug: projectSlug },
      });
      await prisma.oAuthAuthorizationCode.create({
        data: {
          codeHash: "prune-test-code",
          clientId: granted.id,
          userId: ownerId,
          projectId: project.id,
          permissions: "READ_ONLY",
          redirectUri: CALLBACK,
          codeChallenge: "challenge",
          resource: `${ISSUER}/v1/mcp/${projectSlug}`,
          expiresAt: dayAndAMinuteAgo,
        },
      });

      const pruned = await module.get(OAuthClientsService).pruneUnusedClients();

      expect(pruned).toBe(4);
      const left = await prisma.oAuthClient.findMany({
        where: { clientId: { startsWith: "prune-" } },
        select: { clientId: true },
        orderBy: { clientId: "asc" },
      });
      expect(left.map((c) => c.clientId)).toEqual([
        "prune-new-cimd",
        "prune-new-unused",
        "prune-old-granted",
      ]);
    });
  });

  // ---------------------------------------------------------------------------

  describe("authorization endpoint", () => {
    it("rejects unknown clients directly (never redirects to an unverified URI)", async () => {
      const res = await http().get("/v1/oauth/authorize").query({
        response_type: "code",
        client_id: "nope",
        redirect_uri: "https://attacker.example/cb",
        code_challenge: "abc",
        code_challenge_method: "S256",
      });
      expect(res.status).toBe(400);
      expect(res.body.error).toBe("invalid_client");
    });

    it("rejects unregistered redirect URIs directly", async () => {
      const res = await http().get("/v1/oauth/authorize").query({
        response_type: "code",
        client_id: clientId,
        redirect_uri: "https://attacker.example/cb",
        code_challenge: "abc",
        code_challenge_method: "S256",
      });
      expect(res.status).toBe(400);
      expect(res.body.error).toBe("invalid_request");
    });

    it("reports missing PKCE by redirecting with an error", async () => {
      const res = await http().get("/v1/oauth/authorize").query({
        response_type: "code",
        client_id: clientId,
        redirect_uri: CALLBACK,
        state: "s1",
      });
      expect(res.status).toBe(302);
      const url = new URL(res.headers.location!);
      expect(url.origin + url.pathname).toBe(CALLBACK);
      expect(url.searchParams.get("error")).toBe("invalid_request");
      expect(url.searchParams.get("state")).toBe("s1");
    });

    it("accepts Claude Code style loopback redirects with any port", async () => {
      const { challenge } = pkce();
      const res = await http().get("/v1/oauth/authorize").query({
        response_type: "code",
        client_id: clientId,
        redirect_uri: "http://localhost:3118/callback",
        code_challenge: challenge,
        code_challenge_method: "S256",
      });
      expect(res.status).toBe(302);
      expect(res.headers.location).toContain(
        "http://localhost:3020/authorize?",
      );
    });

    it("rejects a resource that is not a project MCP URL", async () => {
      const { challenge } = pkce();
      const res = await http().get("/v1/oauth/authorize").query({
        response_type: "code",
        client_id: clientId,
        redirect_uri: CALLBACK,
        code_challenge: challenge,
        code_challenge_method: "S256",
        resource: "https://elsewhere.example/mcp",
      });
      expect(res.status).toBe(302);
      expect(new URL(res.headers.location!).searchParams.get("error")).toBe(
        "invalid_target",
      );
    });
  });

  // ---------------------------------------------------------------------------

  describe("resource parameter", () => {
    it("names the project of an MCP URL with trailing slashes", () => {
      const oauth = module.get(OAuthService);
      expect(
        oauth.projectSlugFromResource(`${ISSUER}/v1/mcp/${projectSlug}//`),
      ).toBe(projectSlug);
    });

    // The parameter comes from unauthenticated authorize and token requests.
    it("refuses a resource of many inner slashes quickly", () => {
      const oauth = module.get(OAuthService);
      const resource = `${ISSUER}/v1/mcp/${"/".repeat(100_000)}x`;
      const start = performance.now();
      expect(oauth.projectSlugFromResource(resource)).toBeNull();
      expect(performance.now() - start).toBeLessThan(200);
    });
  });

  // ---------------------------------------------------------------------------

  describe("consent", () => {
    it("describes the client and the requested project to the signed-in user", async () => {
      const { challenge } = pkce();
      const res = await http()
        .get("/v1/oauth/consent")
        .set("Cookie", cookie)
        .query({
          response_type: "code",
          client_id: clientId,
          redirect_uri: CALLBACK,
          code_challenge: challenge,
          code_challenge_method: "S256",
          resource: `${ISSUER}/v1/mcp/${projectSlug}`,
        });
      expect(res.status).toBe(200);
      expect(res.body.client).toMatchObject({
        name: "Claude",
        redirectHost: "claude.ai",
        redirectOrigin: "https://claude.ai",
        isLoopbackRedirect: false,
        verified: true,
      });
      expect(res.body.project).toMatchObject({ slug: projectSlug });
      expect(res.body.requestedScopes).toEqual(["read", "write"]);
      expect(res.body.projects.map((p: { slug: string }) => p.slug)).toContain(
        otherProjectSlug,
      );
    });

    it.each([
      ["another site", "https://claude.ai.evil.example/cb"],
      ["an app on this computer", "http://localhost:4567/cb"],
      ["an app's own link", "cursor://claude.ai/cb"],
      ["another port", "https://claude.ai:8443/cb"],
    ])(
      "calls an app unverified that is sent back to %s, whatever it is named",
      async (_case, redirect) => {
        const reg = await http()
          .post("/v1/oauth/register")
          .send({
            client_name: "Claude",
            redirect_uris: [redirect],
            token_endpoint_auth_method: "none",
          })
          .expect(201);

        const res = await http()
          .get("/v1/oauth/consent")
          .set("Cookie", cookie)
          .query({
            response_type: "code",
            client_id: reg.body.client_id,
            redirect_uri: redirect,
            code_challenge: pkce().challenge,
            code_challenge_method: "S256",
          })
          .expect(200);

        expect(res.body.client.verified).toBe(false);
      },
    );

    it.each([
      ["nothing", undefined, ["read"]],
      ["both scopes", "read write", ["read"]],
      ["a scope it didn't register", "write", "invalid_scope"],
    ])(
      "holds a client to the scope it registered when it asks for %s",
      async (_case, scope, expected) => {
        const reg = await http()
          .post("/v1/oauth/register")
          .send({
            redirect_uris: [CALLBACK],
            token_endpoint_auth_method: "none",
            scope: "read",
          })
          .expect(201);

        const res = await http()
          .get("/v1/oauth/consent")
          .set("Cookie", cookie)
          .query({
            response_type: "code",
            client_id: reg.body.client_id,
            redirect_uri: CALLBACK,
            code_challenge: pkce().challenge,
            code_challenge_method: "S256",
            ...(scope && { scope }),
          });

        expect(res.body.requestedScopes ?? res.body.error).toEqual(expected);
      },
    );

    it("lets a client whose registered scopes are all unknown ask for everything", async () => {
      const reg = await http()
        .post("/v1/oauth/register")
        .send({
          redirect_uris: [CALLBACK],
          token_endpoint_auth_method: "none",
          scope: "openid profile",
        })
        .expect(201);

      const res = await http()
        .get("/v1/oauth/consent")
        .set("Cookie", cookie)
        .query({
          response_type: "code",
          client_id: reg.body.client_id,
          redirect_uri: CALLBACK,
          code_challenge: pkce().challenge,
          code_challenge_method: "S256",
        })
        .expect(200);

      expect(res.body.requestedScopes).toEqual(["read", "write"]);
    });

    it("requires a signed-in user", async () => {
      const res = await http()
        .get("/v1/oauth/consent")
        .query({ client_id: clientId });
      expect(res.status).toBe(401);
    });

    it("denial redirects with access_denied", async () => {
      const { challenge } = pkce();
      const res = await http()
        .post("/v1/oauth/consent")
        .set("Cookie", cookie)
        .set("x-csrf-token", csrfToken)
        .send({
          decision: "deny",
          response_type: "code",
          client_id: clientId,
          redirect_uri: CALLBACK,
          code_challenge: challenge,
          code_challenge_method: "S256",
          state: "s2",
        });
      expect(res.status).toBe(200);
      const url = new URL(res.body.redirect);
      expect(url.searchParams.get("error")).toBe("access_denied");
      expect(url.searchParams.get("state")).toBe("s2");
    });

    it("refuses to grant a project the user does not own", async () => {
      const { challenge } = pkce();
      const res = await authorizeAndConsent({
        challenge,
        resource: `${ISSUER}/v1/mcp/${foreignProjectSlug}`,
      });
      expect([403, 404]).toContain(res.status);
    });

    it("refuses a project selection that contradicts the requested resource", async () => {
      const { challenge } = pkce();
      const res = await authorizeAndConsent({
        challenge,
        resource: `${ISSUER}/v1/mcp/${projectSlug}`,
        projectSlug: otherProjectSlug,
      });
      expect(res.status).toBe(400);
      expect(res.body.error).toBe("invalid_target");
    });
  });

  // ---------------------------------------------------------------------------

  describe("token exchange and MCP access", () => {
    it("exchanges a PKCE code for audience-bound tokens and calls MCP", async () => {
      const { verifier, challenge } = pkce();
      const consent = await authorizeAndConsent({
        challenge,
        resource: `${ISSUER}/v1/mcp/${projectSlug}`,
        state: "st8",
      });
      expect(consent.status, JSON.stringify(consent.body)).toBe(200);
      const redirect = new URL(consent.body.redirect);
      expect(redirect.origin + redirect.pathname).toBe(CALLBACK);
      expect(redirect.searchParams.get("state")).toBe("st8");
      expect(redirect.searchParams.get("iss")).toBe(ISSUER);
      const code = redirect.searchParams.get("code")!;
      expect(code).toMatch(/^lrmc_/);

      const token = await exchange(code, verifier, {
        resource: `${ISSUER}/v1/mcp/${projectSlug}`,
      });
      expect(token.status, JSON.stringify(token.body)).toBe(200);
      expect(token.headers["cache-control"]).toContain("no-store");
      expect(token.body).toMatchObject({
        token_type: "Bearer",
        scope: "read write",
      });
      expect(token.body.access_token).toMatch(/^lrma_/);
      expect(token.body.refresh_token).toMatch(/^lrmr_/);
      expect(token.body.expires_in).toBe(3600);

      const mcp = new TestMcpClient(
        app,
        `/v1/mcp/${projectSlug}`,
        token.body.access_token,
      );
      const tools = await mcp.listTools();
      expect(tools).toContain("entities");

      // Same server, different project: audience mismatch.
      const wrong = new TestMcpClient(
        app,
        `/v1/mcp/${otherProjectSlug}`,
        token.body.access_token,
      );
      expect((await wrong.rpc("tools/list")).status).toBe(401);

      // OAuth tokens are not accepted on the project-less legacy URL.
      const legacy = new TestMcpClient(app, "/v1/mcp", token.body.access_token);
      expect((await legacy.rpc("tools/list")).status).toBe(401);

      // The code is single use; a replay revokes the connection.
      const replay = await exchange(code, verifier);
      expect(replay.status).toBe(400);
      expect(replay.body.error).toBe("invalid_grant");
      expect((await mcp.rpc("tools/list")).status).toBe(401);
    });

    it("binds tokens to the percent-encoded MCP URL of a world with a Cyrillic slug", async () => {
      await prisma.project.create({
        data: { name: "Фортуна", slug: "фортуна", ownerId },
      });
      const encodedUrl = `${ISSUER}/v1/mcp/${encodeURIComponent("фортуна")}`;
      const { verifier, challenge } = pkce();
      const consent = await authorizeAndConsent({
        challenge,
        resource: encodedUrl,
      });
      expect(consent.status, JSON.stringify(consent.body)).toBe(200);
      const code = new URL(consent.body.redirect).searchParams.get("code")!;

      // A client may write the slug unencoded; it names the same resource.
      const token = await exchange(code, verifier, {
        resource: `${ISSUER}/v1/mcp/фортуна`,
      });
      expect(token.status, JSON.stringify(token.body)).toBe(200);

      const connection = await prisma.mcpConnection.findFirstOrThrow({
        where: { project: { slug: "фортуна" } },
        select: { resource: true },
      });
      expect(connection.resource).toBe(encodedUrl);

      const mcp = new TestMcpClient(
        app,
        `/v1/mcp/${encodeURIComponent("фортуна")}`,
        token.body.access_token,
      );
      expect(await mcp.listTools()).toContain("entities");
    });

    it("rejects a wrong PKCE verifier", async () => {
      const { challenge } = pkce();
      const consent = await authorizeAndConsent({ challenge, projectSlug });
      const code = new URL(consent.body.redirect).searchParams.get("code")!;
      const res = await exchange(code, "wrong-verifier-" + "x".repeat(40));
      expect(res.status).toBe(400);
      expect(res.body.error).toBe("invalid_grant");
    });

    it("lets the user pick a project when the client sent no resource, and honours read-only consent", async () => {
      const tokens = await fullFlow({
        projectSlug: otherProjectSlug,
        permissions: "READ_ONLY",
      });
      expect(tokens.scope).toBe("read");
      const mcp = new TestMcpClient(
        app,
        `/v1/mcp/${otherProjectSlug}`,
        tokens.access_token,
      );
      const tools = await mcp.listTools();
      expect(tools).toContain("list_entities");
      expect(tools).not.toContain("entities");
    });

    it("never grants more than the client requested", async () => {
      const { verifier, challenge } = pkce();
      const consent = await authorizeAndConsent({
        challenge,
        projectSlug,
        scope: "read",
        permissions: "READ_WRITE",
      });
      const code = new URL(consent.body.redirect).searchParams.get("code")!;
      const token = await exchange(code, verifier);
      expect(token.body.scope).toBe("read");
    });

    it("rotates refresh tokens and revokes the connection on reuse", async () => {
      const first = await fullFlow({
        resource: `${ISSUER}/v1/mcp/${projectSlug}`,
      });

      const refreshed = await http().post("/v1/oauth/token").type("form").send({
        grant_type: "refresh_token",
        client_id: clientId,
        refresh_token: first.refresh_token,
      });
      expect(refreshed.status, JSON.stringify(refreshed.body)).toBe(200);
      expect(refreshed.body.refresh_token).not.toBe(first.refresh_token);
      expect(refreshed.body.access_token).not.toBe(first.access_token);

      const mcp = new TestMcpClient(
        app,
        `/v1/mcp/${projectSlug}`,
        refreshed.body.access_token,
      );
      expect((await mcp.rpc("tools/list")).status).toBe(200);

      await prisma.oAuthRefreshToken.updateMany({
        where: { consumedAt: { not: null } },
        data: { consumedAt: new Date(Date.now() - 31_000) },
      });
      const reuse = await http().post("/v1/oauth/token").type("form").send({
        grant_type: "refresh_token",
        client_id: clientId,
        refresh_token: first.refresh_token,
      });
      expect(reuse.status).toBe(400);
      expect(reuse.body.error).toBe("invalid_grant");

      // Theft detected: everything on the connection is dead, including the new access token.
      expect((await mcp.rpc("tools/list")).status).toBe(401);
    });

    const refresh = (token: string) =>
      http().post("/v1/oauth/token").type("form").send({
        grant_type: "refresh_token",
        client_id: clientId,
        refresh_token: token,
      });
    const mcpStatus = async (token: string) =>
      (
        await new TestMcpClient(app, `/v1/mcp/${projectSlug}`, token).rpc(
          "tools/list",
        )
      ).status;
    const resource = () => ({ resource: `${ISSUER}/v1/mcp/${projectSlug}` });

    it("keeps a client connected that refreshes twice at once, whichever answer it keeps", async () => {
      const first = await fullFlow(resource());

      const answers = await Promise.all([
        refresh(first.refresh_token),
        refresh(first.refresh_token),
      ]);
      const late = await refresh(first.refresh_token);

      for (const answer of [...answers, late]) {
        expect(answer.status, JSON.stringify(answer.body)).toBe(200);
        expect(await mcpStatus(answer.body.access_token)).toBe(200);
      }
      for (const answer of answers) {
        await refresh(answer.body.refresh_token).expect(200);
      }
    });

    it("ends the access tokens a refresh replaces a minute later", async () => {
      const first = await fullFlow(resource());
      const second = await refresh(first.refresh_token).expect(200);
      expect(await mcpStatus(first.access_token)).toBe(200);

      const left = await prisma.oAuthAccessToken.findUniqueOrThrow({
        where: { tokenHash: hashSecret(first.access_token) },
      });
      const current = await prisma.oAuthAccessToken.findUniqueOrThrow({
        where: { tokenHash: hashSecret(second.body.access_token) },
      });

      expect(left.expiresAt.getTime()).toBeLessThanOrEqual(Date.now() + 60_000);
      expect(current.expiresAt.getTime()).toBeGreaterThan(
        Date.now() + 50 * 60_000,
      );
    });

    it("ends a connection a year after it was allowed, however often it is refreshed", async () => {
      const DAY = 24 * 60 * 60 * 1000;
      const first = await fullFlow(resource());
      const { connectionId } = await prisma.oAuthRefreshToken.findUniqueOrThrow(
        { where: { tokenHash: hashSecret(first.refresh_token) } },
      );
      const allowed = (daysAgo: number) =>
        prisma.mcpConnection.update({
          where: { id: connectionId },
          data: { createdAt: new Date(Date.now() - daysAgo * DAY) },
        });
      const { createdAt } = await allowed(364);
      const second = await refresh(first.refresh_token).expect(200);
      const issued = await prisma.oAuthRefreshToken.findUniqueOrThrow({
        where: { tokenHash: hashSecret(second.body.refresh_token) },
      });
      await allowed(366);
      const third = await refresh(second.body.refresh_token).expect(400);

      expect(issued.expiresAt.getTime()).toBe(createdAt.getTime() + 365 * DAY);
      expect(third.body.error).toBe("invalid_grant");
      expect(await mcpStatus(second.body.access_token)).toBe(401);
    });

    it.each([
      ["token", { client_id: { a: 1 }, grant_type: "refresh_token" }],
      ["token", { client_id: ["x"], grant_type: "refresh_token" }],
      ["revoke", { client_id: "x", token: { a: 1 } }],
    ])(
      "answers 400 to %s with a value that isn't text",
      async (endpoint, body) => {
        const res = await http().post(`/v1/oauth/${endpoint}`).send(body);

        expect(res.status).toBe(400);
        expect(res.body.error).toBe("invalid_request");
      },
    );

    it.each(["token", "revoke"])(
      "refuses Basic credentials it can't decode at %s",
      async (endpoint) => {
        const res = await http()
          .post(`/v1/oauth/${endpoint}`)
          .set(
            "Authorization",
            `Basic ${Buffer.from("%E0%A4%A:x").toString("base64")}`,
          )
          .type("form")
          .send({ grant_type: "refresh_token" });

        expect(res.status).toBe(401);
        expect(res.body.error).toBe("invalid_client");
      },
    );

    it("keeps request values from starting a log line of their own", async () => {
      const lines: string[] = [];
      const spies = (["log", "warn", "error"] as const).map((level) =>
        vi.spyOn(Logger.prototype, level).mockImplementation((message) => {
          lines.push(String(message));
        }),
      );
      const forged = "x\n[Nest] 1 - LOG forged\u2028line";
      try {
        await http()
          .post("/v1/oauth/token")
          .send({ client_id: clientId, grant_type: forged });
        await http()
          .post("/v1/oauth/token")
          .send({ client_id: forged, grant_type: "refresh_token" });
        await http()
          .get("/v1/oauth/authorize")
          .query({ client_id: forged, response_type: "code" });
        await http().get("/v1/oauth/authorize").query({
          client_id: clientId,
          redirect_uri: CALLBACK,
          response_type: "code",
          code_challenge: "c",
          code_challenge_method: "S256",
          scope: forged,
        });
        await http()
          .post(`/v1/mcp/${encodeURIComponent(forged)}`)
          .set("Authorization", "Bearer lrm_x")
          .send({
            jsonrpc: "2.0",
            id: 1,
            method: forged,
            params: { name: forged },
          });
      } finally {
        spies.forEach((spy) => spy.mockRestore());
      }

      expect(lines.filter((line) => line.includes("forged"))).not.toEqual([]);
      expect(lines.filter((line) => /[\n\u2028]/.test(line))).toEqual([]);
    });

    it("returns invalid_grant for an unknown refresh token", async () => {
      const res = await http().post("/v1/oauth/token").type("form").send({
        grant_type: "refresh_token",
        client_id: clientId,
        refresh_token: "lrmr_nope",
      });
      expect(res.status).toBe(400);
      expect(res.body.error).toBe("invalid_grant");
    });

    it("rejects unsupported grant types", async () => {
      const res = await http()
        .post("/v1/oauth/token")
        .type("form")
        .send({ grant_type: "client_credentials", client_id: clientId });
      expect(res.status).toBe(400);
      expect(res.body.error).toBe("unsupported_grant_type");
    });
  });

  // ---------------------------------------------------------------------------

  // ---------------------------------------------------------------------------

  describe("client id metadata documents (CIMD)", () => {
    let docServer: nodeHttp.Server;
    let docUrl: string;
    let docHits = 0;
    let docBody: Record<string, unknown> = {};

    beforeAll(async () => {
      docServer = nodeHttp.createServer((req, res) => {
        docHits++;
        if (req.url === "/client.json") {
          res.setHeader("content-type", "application/json");
          res.end(JSON.stringify({ ...docBody, client_id: docUrl }));
        } else if (req.url === "/mismatch.json") {
          res.setHeader("content-type", "application/json");
          res.end(
            JSON.stringify({
              ...docBody,
              client_id: "https://elsewhere.example/x",
            }),
          );
        } else {
          res.statusCode = 404;
          res.end();
        }
      });
      await new Promise<void>((r) => docServer.listen(0, "127.0.0.1", r));
      const port = (docServer.address() as AddressInfo).port;
      docUrl = `http://127.0.0.1:${port}/client.json`;
      docBody = {
        client_name: "CIMD Client",
        client_uri: "https://cimd.example",
        redirect_uris: [CALLBACK, "http://localhost/callback"],
        grant_types: ["authorization_code", "refresh_token"],
        response_types: ["code"],
        token_endpoint_auth_method: "none",
      };
    });

    afterAll(async () => {
      await new Promise<void>((r) => docServer.close(() => r()));
    });

    const authorizeParams = (clientId: string, challenge: string) => ({
      response_type: "code",
      client_id: clientId,
      redirect_uri: CALLBACK,
      code_challenge: challenge,
      code_challenge_method: "S256",
      state: "cimd",
      resource: `${ISSUER}/v1/mcp/${projectSlug}`,
    });

    it("advertises support in the authorization server metadata", async () => {
      const res = await http_().get("/.well-known/oauth-authorization-server");
      expect(res.body.client_id_metadata_document_supported).toBe(true);
    });

    it("recognises URL client ids and non-routable addresses", () => {
      expect(isCimdClientId("https://claude.ai/oauth/client-metadata")).toBe(
        true,
      );
      expect(isCimdClientId("https://claude.ai/")).toBe(false);
      expect(isCimdClientId("https://claude.ai/x#frag")).toBe(false);
      expect(isCimdClientId("0462537b-d108-436e-b03f-7ca51678f879")).toBe(
        false,
      );
      for (const ip of [
        "127.0.0.1",
        "10.1.2.3",
        "172.16.0.1",
        "192.168.1.1",
        "169.254.169.254",
        "100.64.0.1",
        "0.0.0.0",
        "::1",
        "fc00::1",
        "fe80::1",
        "::ffff:10.0.0.1",
      ]) {
        expect(isPrivateAddress(ip), ip).toBe(true);
      }
      for (const ip of ["8.8.8.8", "160.79.104.10", "2606:4700::1111"]) {
        expect(isPrivateAddress(ip), ip).toBe(false);
      }
    });

    it("runs the whole flow with a metadata-document client and no secret", async () => {
      const { verifier, challenge } = pkce();
      const params = authorizeParams(docUrl, challenge);

      const auth = await http_().get("/v1/oauth/authorize").query(params);
      expect(auth.status, JSON.stringify(auth.body)).toBe(302);
      expect(auth.headers.location).toContain(
        "http://localhost:3020/authorize?",
      );

      const ctx = await http_()
        .get("/v1/oauth/consent")
        .set("Cookie", cookie)
        .query(params);
      expect(ctx.status).toBe(200);
      expect(ctx.body.client.name).toBe("CIMD Client");

      const consent = await http_()
        .post("/v1/oauth/consent")
        .set("Cookie", cookie)
        .set("x-csrf-token", csrfToken)
        .send({ decision: "allow", permissions: "READ_WRITE", ...params });
      expect(consent.status, JSON.stringify(consent.body)).toBe(200);
      const code = new URL(consent.body.redirect).searchParams.get("code")!;

      const token = await http_()
        .post("/v1/oauth/token")
        .type("form")
        .send({
          grant_type: "authorization_code",
          client_id: docUrl,
          code,
          code_verifier: verifier,
          redirect_uri: CALLBACK,
          resource: `${ISSUER}/v1/mcp/${projectSlug}`,
        });
      expect(token.status, JSON.stringify(token.body)).toBe(200);

      const mcp = new TestMcpClient(
        app,
        `/v1/mcp/${projectSlug}`,
        token.body.access_token,
      );
      expect(await mcp.listTools()).toContain("get_project");

      const list = await http_()
        .get(`/v1/projects/${projectSlug}/connections`)
        .set("Cookie", cookie);
      expect(
        list.body.some(
          (c: { client: { name: string } }) => c.client.name === "CIMD Client",
        ),
      ).toBe(true);

      // Refresh works for the public client too.
      const refreshed = await http_()
        .post("/v1/oauth/token")
        .type("form")
        .send({
          grant_type: "refresh_token",
          client_id: docUrl,
          refresh_token: token.body.refresh_token,
        });
      expect(refreshed.status, JSON.stringify(refreshed.body)).toBe(200);
    });

    it("caches the document instead of refetching on every request", async () => {
      const before = docHits;
      const { challenge } = pkce();
      for (let i = 0; i < 3; i++) {
        const res = await http_()
          .get("/v1/oauth/authorize")
          .query(authorizeParams(docUrl, challenge));
        expect(res.status).toBe(302);
      }
      expect(docHits).toBe(before);
    });

    it("rejects a document whose client_id does not match its URL", async () => {
      const { challenge } = pkce();
      const bad = docUrl.replace("client.json", "mismatch.json");
      const res = await http_()
        .get("/v1/oauth/authorize")
        .query(authorizeParams(bad, challenge));
      expect(res.status).toBe(400);
      expect(res.body.error).toBe("invalid_client");
      expect(res.body.error_description).toContain("does not match");
    });

    it("reads no document at the token and revocation endpoints for a client nobody authorized", async () => {
      const before = docHits;
      const unknown = docUrl.replace("client.json", "client.json?new");

      for (const endpoint of ["token", "revoke"]) {
        const res = await http_()
          .post(`/v1/oauth/${endpoint}`)
          .type("form")
          .send({ grant_type: "refresh_token", client_id: unknown });
        expect(res.status).toBe(401);
        expect(res.body.error).toBe("invalid_client");
      }

      expect(docHits).toBe(before);
    });

    it("limits how often one address may authorize clients named by a URL, and leaves others at the default", async () => {
      const throttleSetting = process.env.THROTTLE_DISABLED;
      process.env.THROTTLE_DISABLED = "false";
      const { challenge } = pkce();
      const allowed = async (ip: string, client: string) => {
        const statuses = await Promise.all(
          Array.from({ length: 8 }, () =>
            http_()
              .get("/v1/oauth/authorize")
              .set("X-Forwarded-For", ip)
              .query({ ...authorizeParams(client, challenge), resource: "" })
              .then((res) => res.status),
          ),
        );
        return statuses.filter((status) => status !== 429).length;
      };
      try {
        // 2 a second; a window boundary during the burst can allow 2 more.
        expect(await allowed("198.51.100.201", docUrl)).toBeLessThanOrEqual(4);
        expect(await allowed("198.51.100.202", clientId)).toBe(8);
      } finally {
        process.env.THROTTLE_DISABLED = throttleSetting;
      }
    });

    it("rejects an unreachable document", async () => {
      const { challenge } = pkce();
      const res = await http_()
        .get("/v1/oauth/authorize")
        .query(
          authorizeParams(
            docUrl.replace("client.json", "nope.json"),
            challenge,
          ),
        );
      expect(res.status).toBe(400);
      expect(res.body.error).toBe("invalid_client");
    });
  });

  describe("connections (connected apps)", () => {
    it("lists and revokes connections from project settings", async () => {
      const tokens = await fullFlow({
        resource: `${ISSUER}/v1/mcp/${projectSlug}`,
      });
      const mcp = new TestMcpClient(
        app,
        `/v1/mcp/${projectSlug}`,
        tokens.access_token,
      );
      expect((await mcp.rpc("tools/list")).status).toBe(200);

      const list = await http()
        .get(`/v1/projects/${projectSlug}/connections`)
        .set("Cookie", cookie);
      expect(list.status).toBe(200);
      const conn =
        list.body.find(
          (c: { lastUsedAt: string | null }) => c.lastUsedAt !== null,
        ) ?? list.body[0];
      expect(conn.client.name).toBe("Claude");
      expect(conn.permissions).toBe("READ_WRITE");

      const del = await http()
        .delete(`/v1/projects/${projectSlug}/connections/${conn.id}`)
        .set("Cookie", cookie)
        .set("x-csrf-token", csrfToken);
      expect(del.status).toBe(204);

      const after = await http()
        .get(`/v1/projects/${projectSlug}/connections`)
        .set("Cookie", cookie);
      expect(
        after.body.find((c: { id: string }) => c.id === conn.id),
      ).toBeUndefined();
    });

    it("supports RFC 7009 revocation by the client", async () => {
      const tokens = await fullFlow({
        resource: `${ISSUER}/v1/mcp/${projectSlug}`,
      });
      const mcp = new TestMcpClient(
        app,
        `/v1/mcp/${projectSlug}`,
        tokens.access_token,
      );
      expect((await mcp.rpc("tools/list")).status).toBe(200);

      const res = await http()
        .post("/v1/oauth/revoke")
        .type("form")
        .send({ client_id: clientId, token: tokens.refresh_token });
      expect(res.status).toBe(200);
      expect((await mcp.rpc("tools/list")).status).toBe(401);
    });

    it("cannot list another user's project connections", async () => {
      const res = await http()
        .get(`/v1/projects/${foreignProjectSlug}/connections`)
        .set("Cookie", cookie);
      expect([403, 404]).toContain(res.status);
    });
  });
});
