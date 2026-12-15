import {
  Controller,
  Get,
  Post,
  Delete,
  Param,
  Req,
  Res,
  UseGuards,
  HttpCode,
  HttpStatus,
} from "@nestjs/common";
import { ApiTags, ApiOperation, ApiCookieAuth } from "@nestjs/swagger";
import { Response } from "express";
import { AuthService } from "../services/auth.service";
import { CookieService } from "../services/cookie.service";
import { JwtAuthGuard } from "../guards/jwt-auth.guard";
import {
  OAuthCallbackGuard,
  OAuthCallbackOutcome,
  OAuthLinkGuard,
  OAuthSignInGuard,
  RETURN_TO_COOKIE,
} from "../guards/oauth.guards";
import {
  isSafeReturnTo,
  postLoginRedirect,
} from "../../common/utils/return-to";
import { User } from "../decorators/user.decorator";
import { AuthUser } from "../types/jwt.types";
import { OAuthFlowRequest } from "../oauth/cookie-state-store";
import { enabledOAuthProviders, OAuthProvider } from "../oauth/providers";
import type {
  AuthProvidersResponse,
  RemoveSignInMethodResponse,
  SignInMethod,
} from "@loreum/types";
import { AppConfig } from "../../config/app.config";

@ApiTags("Auth")
@Controller("auth")
export class AuthController {
  constructor(
    private authService: AuthService,
    private cookieService: CookieService,
    private config: AppConfig,
  ) {}

  // ---------------------------------------------------------------------------
  // Sign-in providers
  //
  // Each provider has three routes: /auth/<provider> starts a sign-in,
  // /auth/<provider>/link starts linking it to the signed-in user, and
  // /auth/<provider>/callback finishes either. The callback is the single
  // redirect URL registered with the provider.
  // ---------------------------------------------------------------------------

  @Get("providers")
  @ApiOperation({ summary: "Sign-in providers this server has configured" })
  providers(): AuthProvidersResponse {
    return { providers: enabledOAuthProviders(this.config) };
  }

  @Get("google")
  @UseGuards(OAuthSignInGuard("google"))
  @ApiOperation({ summary: "Sign in with Google (optional ?return_to=/path)" })
  googleSignIn() {
    // Passport redirects to the provider
  }

  @Get("google/link")
  @UseGuards(JwtAuthGuard, OAuthLinkGuard("google"))
  @ApiCookieAuth("auth_token")
  @ApiOperation({ summary: "Link a Google account to the signed-in user" })
  googleLink() {
    // Passport redirects to the provider
  }

  @Get("google/callback")
  @UseGuards(OAuthCallbackGuard("google"))
  @ApiOperation({ summary: "Google OAuth callback" })
  googleCallback(@Req() req: OAuthFlowRequest, @Res() res: Response) {
    return this.finishOAuth("google", req, res);
  }

  @Get("discord")
  @UseGuards(OAuthSignInGuard("discord"))
  @ApiOperation({ summary: "Sign in with Discord (optional ?return_to=/path)" })
  discordSignIn() {
    // Passport redirects to the provider
  }

  @Get("discord/link")
  @UseGuards(JwtAuthGuard, OAuthLinkGuard("discord"))
  @ApiCookieAuth("auth_token")
  @ApiOperation({ summary: "Link a Discord account to the signed-in user" })
  discordLink() {
    // Passport redirects to the provider
  }

  @Get("discord/callback")
  @UseGuards(OAuthCallbackGuard("discord"))
  @ApiOperation({ summary: "Discord OAuth callback" })
  discordCallback(@Req() req: OAuthFlowRequest, @Res() res: Response) {
    return this.finishOAuth("discord", req, res);
  }

  @Get("linkedin")
  @UseGuards(OAuthSignInGuard("linkedin"))
  @ApiOperation({
    summary: "Sign in with LinkedIn (optional ?return_to=/path)",
  })
  linkedinSignIn() {
    // Passport redirects to the provider
  }

  @Get("linkedin/link")
  @UseGuards(JwtAuthGuard, OAuthLinkGuard("linkedin"))
  @ApiCookieAuth("auth_token")
  @ApiOperation({ summary: "Link a LinkedIn account to the signed-in user" })
  linkedinLink() {
    // Passport redirects to the provider
  }

  @Get("linkedin/callback")
  @UseGuards(OAuthCallbackGuard("linkedin"))
  @ApiOperation({ summary: "LinkedIn OpenID Connect callback" })
  linkedinCallback(@Req() req: OAuthFlowRequest, @Res() res: Response) {
    return this.finishOAuth("linkedin", req, res);
  }

  /**
   * Signs the user in, or links the provider account, then sends the browser
   * back to the web app. Refusals and failures go to the sign-in or account
   * page with an `error` or `link_error` code the page explains.
   */
  private async finishOAuth(
    provider: OAuthProvider,
    req: OAuthFlowRequest,
    res: Response,
  ): Promise<void> {
    const outcome = req.user as OAuthCallbackOutcome;
    const returnTo: unknown = req.cookies?.[RETURN_TO_COOKIE];
    res.clearCookie(RETURN_TO_COOKIE, { ...this.config.cookies, maxAge: 0 });
    const sessionUserId = await this.authService.userIdForSessionToken(
      req.cookies?.["auth_token"],
    );

    // A cancelled or failed flow may never reach the state check that says
    // whether it was a link, so a signed-in browser is sent to its account.
    const intent = req.oauthIntent;
    const linking = intent ? intent.kind === "link" : sessionUserId !== null;

    if (linking) {
      let error: string | null = null;
      if (!outcome.ok || intent?.kind !== "link") {
        error = "oauth_failed";
      } else if (sessionUserId !== intent.userId) {
        // Signed out, or signed in as someone else, while at the provider.
        error = "session_changed";
      } else {
        const result = await this.authService.linkIdentity(
          intent.userId,
          outcome.profile,
        );
        if (result.kind === "refused") error = result.reason;
      }
      const query = error
        ? new URLSearchParams({ link_error: error, provider })
        : new URLSearchParams({ linked: provider });
      res.redirect(`${this.config.webUrl}/account?${query}`);
      return;
    }

    const result = outcome.ok
      ? await this.authService.handleOAuthLogin(
          outcome.profile,
          req.ip,
          req.headers["user-agent"],
        )
      : ({ kind: "refused", reason: "oauth_failed" } as const);

    if (result.kind === "refused") {
      const query = new URLSearchParams({ error: result.reason, provider });
      if (isSafeReturnTo(returnTo)) query.set("return_to", returnTo);
      res.redirect(`${this.config.webUrl}/auth/signin?${query}`);
      return;
    }

    this.cookieService.setCookie(res, result.token);
    this.cookieService.setCsrfCookie(res, result.user.sessionId);
    // Honour a same-site return_to set at login start (e.g. the MCP consent
    // screen).
    res.redirect(postLoginRedirect(this.config.webUrl, returnTo));
  }

  @Get("sign-in-methods")
  @UseGuards(JwtAuthGuard)
  @ApiCookieAuth("auth_token")
  @ApiOperation({ summary: "Provider accounts the user can sign in with" })
  signInMethods(@User() user: AuthUser): Promise<SignInMethod[]> {
    return this.authService.listSignInMethods(user.id);
  }

  @Delete("sign-in-methods/:id")
  @UseGuards(JwtAuthGuard)
  @ApiCookieAuth("auth_token")
  @ApiOperation({
    summary:
      "Remove a sign-in method and sign out the user's other sessions; refused (409) for the last one",
  })
  removeSignInMethod(
    @User() user: AuthUser,
    @Param("id") id: string,
  ): Promise<RemoveSignInMethodResponse> {
    return this.authService.unlinkSignInMethod(user.id, id, user.sessionId);
  }

  // ---------------------------------------------------------------------------
  // Session Management
  // ---------------------------------------------------------------------------

  @Get("me")
  @UseGuards(JwtAuthGuard)
  @ApiCookieAuth("auth_token")
  @ApiOperation({ summary: "Get current authenticated user" })
  async me(@User() user: AuthUser) {
    return this.authService.getUserProfile(user.id);
  }

  @Get("sessions")
  @UseGuards(JwtAuthGuard)
  @ApiCookieAuth("auth_token")
  @ApiOperation({ summary: "List active sessions" })
  async getSessions(@User() user: AuthUser) {
    return this.authService.getUserSessions(user.id, user.sessionId);
  }

  @Delete("sessions/:sessionId")
  @UseGuards(JwtAuthGuard)
  @ApiCookieAuth("auth_token")
  @ApiOperation({ summary: "Invalidate a specific session" })
  @HttpCode(HttpStatus.NO_CONTENT)
  async invalidateSession(
    @User() user: AuthUser,
    @Param("sessionId") sessionId: string,
  ) {
    await this.authService.invalidateSession(sessionId, user.id);
  }

  @Delete("sessions")
  @UseGuards(JwtAuthGuard)
  @ApiCookieAuth("auth_token")
  @ApiOperation({ summary: "Invalidate all sessions except current" })
  async invalidateAllSessions(@User() user: AuthUser) {
    const count = await this.authService.invalidateAllUserSessions(
      user.id,
      user.sessionId,
    );
    return { invalidated: count };
  }

  @Post("logout")
  @UseGuards(JwtAuthGuard)
  @ApiCookieAuth("auth_token")
  @ApiOperation({ summary: "Logout current session" })
  @HttpCode(HttpStatus.NO_CONTENT)
  async logout(
    @User() user: AuthUser,
    @Res({ passthrough: true }) res: Response,
  ) {
    await this.authService.invalidateSession(user.sessionId);
    this.cookieService.clearCookie(res);
  }
}
