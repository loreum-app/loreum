import {
  CanActivate,
  ExecutionContext,
  ForbiddenException,
  Injectable,
  Logger,
  UnauthorizedException,
} from "@nestjs/common";
import { Request, Response } from "express";
import type { AuthInfo } from "@modelcontextprotocol/server";
import { AppConfig } from "../config/app.config";
import { ApiKeysService } from "../api-keys/api-keys.service";
import { ConnectionsService } from "../oauth/connections.service";
import {
  McpAuthContext,
  McpCredential,
  scopesForPermission,
} from "../oauth/oauth.types";
import { WorldAccessService } from "../world-access/world-access.service";
import { canConnectMcp, grantAllows } from "../world-access/world-viewer";
import { ACCESS_TOKEN_PREFIX, isApiKey } from "../oauth/tokens";
import { extractBearerToken } from "../common/utils/bearer";
import { logValue } from "../common/utils/log-value";

/** Where the guard leaves the resolved context for the MCP handler factory. */
export const MCP_AUTH_EXTRA_KEY = "loreum";

export type McpRequest = Request & { auth?: AuthInfo };

export function mcpContextFromAuthInfo(
  authInfo: AuthInfo | undefined,
): McpAuthContext | null {
  const ctx = authInfo?.extra?.[MCP_AUTH_EXTRA_KEY];
  return (ctx as McpAuthContext | undefined) ?? null;
}

/** The outcome of checking an MCP request's credential. */
export type McpAuthentication =
  | { ok: true; token: string; ctx: McpAuthContext }
  | {
      ok: false;
      error: "invalid_request" | "invalid_token";
      description: string;
    };

/**
 * A check already made for this request, by the MCP body parser, which runs
 * before the guard. A symbol key, so nothing a client sends can set it.
 */
const CHECKED = Symbol("mcpAuthentication");

type CheckedRequest = Request & {
  [CHECKED]?: {
    authorization: string | undefined;
    slug: string | undefined;
    result: McpAuthentication;
  };
};

/**
 * Decides whether a bearer credential may use the MCP endpoint: a project API
 * key (`lrm_…`) or an OAuth access token (`lrma_…`), pinned to exactly one
 * project.
 *
 * Audience binding (RFC 8707): on the per-project route `/v1/mcp/:projectSlug`
 * the credential's project must be the one in the URL, and an OAuth token's
 * recorded `resource` must equal that URL. A token minted for world A is
 * therefore useless against world B even though both live on this server.
 */
@Injectable()
export class McpCredentials {
  private readonly logger = new Logger(McpCredentials.name);

  constructor(
    private config: AppConfig,
    private apiKeys: ApiKeysService,
    private connections: ConnectionsService,
    private worldAccess: WorldAccessService,
  ) {}

  /**
   * Checks the request's credential for the project slug in its URL (none on
   * the legacy route). The result is kept on the request, so a later check
   * of the same request with the same header and slug reuses it.
   */
  async check(
    req: Request,
    slug: string | undefined,
  ): Promise<McpAuthentication> {
    const checked = (req as CheckedRequest)[CHECKED];
    const authorization = req.headers.authorization;
    if (
      checked &&
      checked.authorization === authorization &&
      checked.slug === slug
    ) {
      return checked.result;
    }
    const result = await this.authenticate(authorization, slug);
    (req as CheckedRequest)[CHECKED] = { authorization, slug, result };
    return result;
  }

  private async authenticate(
    authorization: string | undefined,
    slug: string | undefined,
  ): Promise<McpAuthentication> {
    const token = extractBearerToken(authorization);
    if (!token) {
      return {
        ok: false,
        error: "invalid_request",
        description: "Missing bearer token",
      };
    }

    const credential = isApiKey(token)
      ? await this.resolveApiKey(token)
      : await this.connections.resolveAccessToken(token);

    if (!credential) {
      return {
        ok: false,
        error: "invalid_token",
        description: "Invalid, expired, or revoked credential",
      };
    }

    if (slug) {
      const expected = this.config.mcp.resourceUrl(slug);
      if (
        credential.projectSlug !== slug ||
        (credential.kind === "oauth" && credential.resource !== expected)
      ) {
        this.logger.warn(
          `Audience mismatch: ${credential.kind} ${credential.credentialId} (project ${credential.projectSlug}) presented to /v1/mcp/${logValue(slug)}`,
        );
        return {
          ok: false,
          error: "invalid_token",
          description: "Credential is not valid for this project",
        };
      }
    } else if (credential.kind === "oauth") {
      // OAuth tokens are audience-bound; the legacy project-less URL has none.
      return {
        ok: false,
        error: "invalid_token",
        description: `OAuth tokens must be used with the project URL: ${this.config.mcp.resourceUrl(credential.projectSlug)}`,
      };
    }

    // A credential acts as the user who created it, with that user's role
    // today: one who has lost access to the world can't use it. It gets the
    // lesser of its own permission and the member's: a read-only member's
    // credential reads only. A player's tools read through their visibility
    // and change only their own characters (see McpService.createServer).
    const { projectOwnerId, ...rest } = credential;
    const grant = await this.worldAccess.accessOf(
      { id: credential.projectId, ownerId: projectOwnerId },
      credential.userId,
    );
    if (!grant || !canConnectMcp(grant)) {
      this.logger.warn(
        `No world access: ${credential.kind} ${credential.credentialId} acts as a user who may not connect to project ${credential.projectSlug}`,
      );
      return {
        ok: false,
        error: "invalid_token",
        description: "The credential's user has no access to this world",
      };
    }
    const permissions = grantAllows(grant, "write")
      ? rest.permissions
      : "READ_ONLY";
    return {
      ok: true,
      token,
      ctx: {
        ...rest,
        permissions,
        scopes: scopesForPermission(permissions),
        role: grant.role,
        readsStoryboard: await this.worldAccess.readsStoryboard(
          credential.projectId,
          grant,
        ),
      },
    };
  }

  private async resolveApiKey(token: string): Promise<McpCredential | null> {
    try {
      const key = await this.apiKeys.validate(token);
      return {
        kind: "api_key",
        credentialId: key.id,
        clientId: "api-key",
        clientName: key.name,
        projectId: key.project.id,
        projectSlug: key.project.slug,
        userId: key.userId,
        projectOwnerId: key.project.ownerId,
        ownerEmailVerified: key.project.owner.emailVerified,
        projectVisibility: key.project.visibility,
        permissions: key.permissions,
        scopes: scopesForPermission(key.permissions),
        resource: null,
      };
    } catch {
      return null;
    }
  }
}

/**
 * Authenticates MCP requests through McpCredentials and hands the resolved
 * context to the MCP handler.
 *
 * Every rejection is a 401 with `WWW-Authenticate: Bearer resource_metadata=…`
 * so OAuth-capable clients (claude.ai, Claude Code, Cursor…) can discover the
 * authorization server and start the flow on their own.
 */
@Injectable()
export class McpAuthGuard implements CanActivate {
  private readonly logger = new Logger(McpAuthGuard.name);

  constructor(
    private config: AppConfig,
    private credentials: McpCredentials,
  ) {}

  /** The API key or access token that signs a request in; see CredentialGuard. */
  static credentialOf(this: void, req: Request): string | null {
    const token = extractBearerToken(req.headers.authorization);
    return token && (isApiKey(token) || token.startsWith(ACCESS_TOKEN_PREFIX))
      ? token
      : null;
  }

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const req = context.switchToHttp().getRequest<McpRequest>();
    const res = context.switchToHttp().getResponse<Response>();
    const slug = (req.params as Record<string, string | undefined>).projectSlug;

    const result = await this.credentials.check(req, slug);
    if (!result.ok) {
      return this.deny(res, slug, result.error, result.description);
    }

    const { token, ctx } = result;
    if (!ctx.ownerEmailVerified) {
      // 403, not 401: a new token would not help until the owner verifies.
      throw new ForbiddenException(
        "The account that owns this world has not verified its email address",
      );
    }
    req.auth = {
      token,
      clientId: ctx.clientId,
      scopes: ctx.scopes,
      expiresAt: ctx.expiresAt,
      resource: ctx.resource ? new URL(ctx.resource) : undefined,
      extra: { [MCP_AUTH_EXTRA_KEY]: ctx },
    };
    return true;
  }

  private deny(
    res: Response,
    slug: string | undefined,
    error: "invalid_request" | "invalid_token",
    description: string,
  ): never {
    this.logger.warn(
      `deny ${slug ? `/v1/mcp/${logValue(slug)}` : "/v1/mcp"}: ${error} — ${description}`,
    );
    const parts = [
      'Bearer realm="loreum"',
      `error="${error}"`,
      `error_description="${description.replace(/"/g, "'")}"`,
    ];
    if (slug) {
      parts.push(
        `resource_metadata="${this.config.mcp.resourceMetadataUrl(slug)}"`,
      );
    }
    res.setHeader("WWW-Authenticate", parts.join(", "));
    throw new UnauthorizedException(description);
  }
}
