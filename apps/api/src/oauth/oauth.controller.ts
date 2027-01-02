import {
  Body,
  Controller,
  Get,
  Header,
  HttpCode,
  HttpException,
  Logger,
  Post,
  Query,
  Req,
  Res,
  UseGuards,
} from "@nestjs/common";
import { ApiExcludeController } from "@nestjs/swagger";
import { Throttle } from "@nestjs/throttler";
import { THROTTLE_TIERS, tierByRequest } from "../throttle/throttle-tiers";
import { logText, logValue, quotedLogValue } from "../common/utils/log-value";
import { Request, Response } from "express";
import { JwtAuthGuard } from "../auth/guards/jwt-auth.guard";
import { User } from "../auth/decorators/user.decorator";
import { AuthUser } from "../auth/types/jwt.types";
import { OAuthService } from "./oauth.service";
import { OAuthClientsService } from "./oauth-clients.service";
import { OAuthError } from "./oauth.errors";
import { AuthorizeRequestInput } from "./oauth.types";
import { ConsentDto } from "./dto/consent.dto";
import { isCimdClientId } from "./cimd.service";

type Params = Record<string, string | undefined>;

const AUTHORIZE_KEYS = [
  "response_type",
  "client_id",
  "redirect_uri",
  "code_challenge",
  "code_challenge_method",
  "scope",
  "state",
  "resource",
] as const;

function pickAuthorizeInput(src: Params): AuthorizeRequestInput {
  const out: AuthorizeRequestInput = {};
  for (const k of AUTHORIZE_KEYS) {
    const v = src[k];
    if (typeof v === "string") out[k] = v;
  }
  return out;
}

const TOKEN_KEYS = [
  "grant_type",
  "client_id",
  "client_secret",
  "code",
  "code_verifier",
  "redirect_uri",
  "resource",
  "refresh_token",
  "scope",
  "token",
] as const;

/**
 * The parameters of a token or revocation request. The body may be JSON as
 * well as a form, so a parameter can arrive as an object or a list.
 */
function pickTokenParams(body: unknown): Params {
  const src = (body ?? {}) as Record<string, unknown>;
  const out: Params = {};
  for (const k of TOKEN_KEYS) {
    const v = src[k];
    if (v === undefined || v === null) continue;
    if (typeof v !== "string") {
      throw new OAuthError("invalid_request", `${k} must be text, sent once`);
    }
    out[k] = v;
  }
  return out;
}

/**
 * The limit for an authorization request: a client named by a URL can make
 * the API fetch the document there, so it gets less than the default.
 */
const authorizeTier = tierByRequest((req) =>
  isCimdClientId(String(req.query.client_id))
    ? THROTTLE_TIERS.oauthClientDocument
    : THROTTLE_TIERS.standard,
);

/** RFC 6749 §2.3.1: client credentials via HTTP Basic or the request body. */
function extractClientCredentials(
  req: Request,
  body: Params,
): { clientId?: string; clientSecret?: string } {
  const header = req.headers.authorization;
  if (header?.startsWith("Basic ")) {
    const decoded = Buffer.from(header.slice(6), "base64").toString("utf8");
    const idx = decoded.indexOf(":");
    try {
      if (idx === -1) throw new URIError("no colon");
      return {
        clientId: decodeURIComponent(decoded.slice(0, idx)),
        clientSecret: decodeURIComponent(decoded.slice(idx + 1)),
      };
    } catch {
      throw new OAuthError("invalid_client", "Malformed Basic credentials", {
        status: 401,
      });
    }
  }
  return { clientId: body.client_id, clientSecret: body.client_secret };
}

const logger = new Logger("OAuth");

/**
 * Every OAuth rejection is logged (endpoint, client, code, reason) because the
 * client typically shows the user nothing more than "authorization failed".
 */
function sendOAuthError(
  res: Response,
  err: unknown,
  where: string,
  clientId?: string,
  opts: { clientAuthChallenge?: boolean } = {},
) {
  if (err instanceof OAuthError) {
    logger.warn(
      `${where} client=${logValue(clientId)} -> ${err.status} ${err.code}: ${logText(err.message)}`,
    );
    // Only the token/revocation endpoints authenticate clients with HTTP
    // Basic. Sending this challenge from a browser-facing endpoint makes the
    // browser show a username/password prompt.
    const status =
      err.status === 401 && !opts.clientAuthChallenge ? 400 : err.status;
    if (status === 401) {
      res.setHeader("WWW-Authenticate", 'Basic realm="loreum-oauth"');
    }
    res.status(status).json(err.toResponseBody());
    return;
  }
  // An HTTP refusal, such as a world the user's role can't connect, is an
  // expected answer: Nest sends it, and the log says why.
  if (err instanceof HttpException && err.getStatus() < 500) {
    logger.warn(
      `${where} client=${logValue(clientId)} -> ${err.getStatus()} refused: ${logText(err.message)}`,
    );
    throw err;
  }
  logger.error(
    `${where} client=${logValue(clientId)} unexpected error`,
    err instanceof Error ? err.stack : String(err),
  );
  throw err;
}

/**
 * OAuth 2.1 authorization server endpoints for MCP clients. Advertised via
 * /.well-known/oauth-authorization-server (see WellKnownController).
 *
 *   GET  /v1/oauth/authorize  → validates, then redirects to the web consent page
 *   POST /v1/oauth/token      → authorization_code / refresh_token grants
 *   POST /v1/oauth/register   → RFC 7591 dynamic client registration
 *   POST /v1/oauth/revoke     → RFC 7009 token revocation
 *   GET/POST /v1/oauth/consent → used by the web consent page (cookie session)
 */
@ApiExcludeController()
@Controller("oauth")
export class OAuthController {
  constructor(
    private oauth: OAuthService,
    private clients: OAuthClientsService,
  ) {}

  @Get("authorize")
  @Throttle(authorizeTier)
  @Header("Cache-Control", "no-store")
  async authorize(@Query() query: Params, @Res() res: Response) {
    const input = pickAuthorizeInput(query);
    let clientId: string;
    try {
      const validated = await this.oauth.validateAuthorizeRequest(input);
      clientId = validated.client.clientId;
    } catch (err) {
      if (err instanceof OAuthError && err.redirectUri) {
        logger.warn(
          `authorize client=${logValue(input.client_id)} -> redirect error ${err.code}: ${logText(err.message)}`,
        );
        res.redirect(302, err.toRedirectUrl());
        return;
      }
      return sendOAuthError(res, err, "authorize", input.client_id);
    }
    await this.clients.recordAuthorizeAttempt(clientId);
    logger.log(
      `authorize client=${logValue(input.client_id)} resource=${logValue(input.resource)} scope=${logValue(input.scope)} -> consent`,
    );
    res.redirect(302, this.oauth.consentPageUrl(input));
  }

  @Post("token")
  @HttpCode(200)
  @Header("Cache-Control", "no-store")
  @Header("Pragma", "no-cache")
  async token(
    @Req() req: Request,
    @Body() body: unknown,
    @Res() res: Response,
  ) {
    let clientId: string | undefined;
    let grant: string | undefined;
    try {
      const params = pickTokenParams(body);
      grant = params.grant_type;
      const creds = extractClientCredentials(req, params);
      clientId = creds.clientId;
      const client = await this.clients.authenticate(
        clientId,
        creds.clientSecret,
      );
      switch (grant) {
        case "authorization_code":
          res.json(await this.oauth.exchangeAuthorizationCode(client, params));
          logger.log(
            `token client=${logValue(clientId)} grant=authorization_code ok`,
          );
          return;
        case "refresh_token":
          res.json(await this.oauth.refresh(client, params));
          logger.log(
            `token client=${logValue(clientId)} grant=refresh_token ok`,
          );
          return;
        case undefined:
          throw new OAuthError("invalid_request", "grant_type is required");
        default:
          throw new OAuthError(
            "unsupported_grant_type",
            `Unsupported grant_type: ${grant}`,
          );
      }
    } catch (err) {
      return sendOAuthError(
        res,
        err,
        `token grant=${logValue(grant)}`,
        clientId,
        { clientAuthChallenge: true },
      );
    }
  }

  @Post("register")
  @Throttle(THROTTLE_TIERS.oauthRegister)
  @HttpCode(201)
  @Header("Cache-Control", "no-store")
  async register(@Body() body: unknown, @Res() res: Response) {
    try {
      const info = await this.clients.register(body);
      // Redirect URIs are counted rather than written out.
      logger.log(
        `register client=${info.client_id} name=${info.client_name === undefined ? null : quotedLogValue(info.client_name)} auth=${info.token_endpoint_auth_method} redirects=${info.redirect_uris.length}`,
      );
      res.status(201).json(info);
    } catch (err) {
      return sendOAuthError(res, err, "register");
    }
  }

  @Post("revoke")
  @HttpCode(200)
  @Header("Cache-Control", "no-store")
  async revoke(
    @Req() req: Request,
    @Body() body: unknown,
    @Res() res: Response,
  ) {
    let clientId: string | undefined;
    try {
      const params = pickTokenParams(body);
      const creds = extractClientCredentials(req, params);
      clientId = creds.clientId;
      const client = await this.clients.authenticate(
        clientId,
        creds.clientSecret,
      );
      await this.oauth.revoke(client, params.token);
      res.status(200).json({});
    } catch (err) {
      return sendOAuthError(res, err, "revoke", clientId, {
        clientAuthChallenge: true,
      });
    }
  }

  // ---------------------------------------------------------------------------
  // Consent page support (browser session, same-origin web app)
  // ---------------------------------------------------------------------------

  @Get("consent")
  @Throttle(authorizeTier)
  @UseGuards(JwtAuthGuard)
  @Header("Cache-Control", "no-store")
  async consentContext(
    @User() user: AuthUser,
    @Query() query: Params,
    @Res() res: Response,
  ) {
    try {
      res.json(
        await this.oauth.consentContext(user.id, pickAuthorizeInput(query)),
      );
    } catch (err) {
      return sendOAuthError(
        res,
        err,
        `consent-context user=${user.id}`,
        query.client_id,
      );
    }
  }

  @Post("consent")
  @HttpCode(200)
  @UseGuards(JwtAuthGuard)
  @Header("Cache-Control", "no-store")
  async consentDecision(
    @User() user: AuthUser,
    @Body() dto: ConsentDto,
    @Res() res: Response,
  ) {
    try {
      const input = pickAuthorizeInput(dto as unknown as Params);
      res.json(
        await this.oauth.decideConsent(user.id, input, {
          decision: dto.decision,
          projectSlug: dto.projectSlug,
          permissions: dto.permissions,
        }),
      );
      logger.log(
        `consent user=${user.id} client=${logValue(dto.client_id)} decision=${dto.decision} project=${logValue(dto.projectSlug)} permissions=${dto.permissions ?? "-"}`,
      );
    } catch (err) {
      return sendOAuthError(
        res,
        err,
        `consent user=${user.id} decision=${dto.decision}`,
        dto.client_id,
      );
    }
  }
}
