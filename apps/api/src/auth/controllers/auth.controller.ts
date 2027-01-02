import {
  Body,
  Controller,
  Logger,
  Get,
  Post,
  Put,
  Delete,
  Param,
  Req,
  Res,
  UseGuards,
  HttpCode,
  HttpStatus,
} from "@nestjs/common";
import { ApiTags, ApiOperation, ApiCookieAuth } from "@nestjs/swagger";
import { Request, Response } from "express";
import { AuthService } from "../services/auth.service";
import { EmailVerificationService } from "../services/email-verification.service";
import { CookieService } from "../services/cookie.service";
import { JwtAuthGuard } from "../guards/jwt-auth.guard";
import {
  OAuthCallbackGuard,
  OAuthCallbackOutcome,
  OAuthSignInGuard,
  RETURN_TO_COOKIE,
} from "../guards/oauth.guards";
import {
  normalizeReturnTo,
  postLoginRedirect,
} from "../../common/utils/return-to";
import { User } from "../decorators/user.decorator";
import { AllowUnverifiedEmail } from "../decorators/allow-unverified-email.decorator";
import { AuthUser } from "../types/jwt.types";
import { enabledOAuthProviders, OAuthProvider } from "../oauth/providers";
import {
  ChangeEmailDto,
  VerifyEmailCodeDto,
} from "../dto/email-verification.dto";
import type {
  AuthProvidersResponse,
  EmailVerificationStatus,
} from "@loreum/types";
import { AppConfig } from "../../config/app.config";

@ApiTags("Auth")
@Controller("auth")
export class AuthController {
  // Ids and addresses only: the log holds no name, email address, or token.
  private readonly logger = new Logger("Auth");

  constructor(
    private authService: AuthService,
    private emailVerification: EmailVerificationService,
    private cookieService: CookieService,
    private config: AppConfig,
  ) {}

  // ---------------------------------------------------------------------------
  // Sign-in providers
  //
  // Each provider has two routes: /auth/<provider> starts a sign-in, and
  // /auth/<provider>/callback, the redirect URL registered with the
  // provider, finishes it.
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

  @Get("google/callback")
  @UseGuards(OAuthCallbackGuard("google"))
  @ApiOperation({ summary: "Google OAuth callback" })
  googleCallback(@Req() req: Request, @Res() res: Response) {
    return this.finishOAuth("google", req, res);
  }

  @Get("discord")
  @UseGuards(OAuthSignInGuard("discord"))
  @ApiOperation({ summary: "Sign in with Discord (optional ?return_to=/path)" })
  discordSignIn() {
    // Passport redirects to the provider
  }

  @Get("discord/callback")
  @UseGuards(OAuthCallbackGuard("discord"))
  @ApiOperation({ summary: "Discord OAuth callback" })
  discordCallback(@Req() req: Request, @Res() res: Response) {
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

  @Get("linkedin/callback")
  @UseGuards(OAuthCallbackGuard("linkedin"))
  @ApiOperation({ summary: "LinkedIn OpenID Connect callback" })
  linkedinCallback(@Req() req: Request, @Res() res: Response) {
    return this.finishOAuth("linkedin", req, res);
  }

  /**
   * Signs the user in, then sends the browser back to the web app.
   * Refusals and failures go to the sign-in page with an `error` code the
   * page explains, and for `account_exists` the providers the existing
   * account signs in with, when there are any to name, in `existing`.
   */
  private async finishOAuth(
    provider: OAuthProvider,
    req: Request,
    res: Response,
  ): Promise<void> {
    const outcome = req.user as OAuthCallbackOutcome;
    const returnTo = normalizeReturnTo(
      req.cookies?.[RETURN_TO_COOKIE],
      this.config.webUrl,
    );
    res.clearCookie(RETURN_TO_COOKIE, { ...this.config.cookies, maxAge: 0 });

    const refuse = (
      reason: string,
      existingProviders: OAuthProvider[] = [],
    ) => {
      this.logger.warn(
        `sign-in refused provider=${provider} reason=${reason} ip=${req.ip}`,
      );
      const query = new URLSearchParams({ error: reason, provider });
      if (existingProviders.length > 0) {
        query.set("existing", existingProviders.join(","));
      }
      if (returnTo) query.set("return_to", returnTo);
      res.redirect(`${this.config.webUrl}/auth/signin?${query}`);
    };
    if (!outcome.ok) return refuse("oauth_failed");
    const result = await this.authService.handleOAuthLogin(
      outcome.profile,
      req.ip,
      req.headers["user-agent"],
    );

    if (result.kind === "refused") {
      return result.reason === "account_exists"
        ? refuse(result.reason, result.existingProviders)
        : refuse(result.reason);
    }

    await this.authService.endReplacedSession(req.cookies?.["auth_token"]);
    this.cookieService.setCookie(res, result.token);
    this.cookieService.setCsrfCookie(res, result.user.sessionId);
    this.logger.log(
      `sign-in provider=${provider} user=${result.user.id} session=${result.user.sessionId} ip=${req.ip}`,
    );
    // Honour a same-site return_to set at login start (e.g. the MCP consent
    // screen).
    res.redirect(postLoginRedirect(this.config.webUrl, returnTo));
  }

  // ---------------------------------------------------------------------------
  // Email verification. An account that has not proved its address can use
  // these routes, /auth/me, and /auth/logout, and nothing else
  // (EmailVerifiedInterceptor).
  // ---------------------------------------------------------------------------

  @Get("email-verification")
  @UseGuards(JwtAuthGuard)
  @AllowUnverifiedEmail()
  @ApiCookieAuth("auth_token")
  @ApiOperation({ summary: "The account's address and whether it is verified" })
  emailVerificationStatus(
    @User() user: AuthUser,
  ): Promise<EmailVerificationStatus> {
    return this.emailVerification.status(user.id);
  }

  @Post("email-verification/code")
  @UseGuards(JwtAuthGuard)
  @AllowUnverifiedEmail()
  @ApiCookieAuth("auth_token")
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiOperation({
    summary:
      "Email a new code to the account's address (429 while it must wait)",
  })
  async sendEmailCode(@User() user: AuthUser): Promise<void> {
    await this.emailVerification.sendCode(user.id);
  }

  @Post("email-verification/verify")
  @UseGuards(JwtAuthGuard)
  @AllowUnverifiedEmail()
  @ApiCookieAuth("auth_token")
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiOperation({
    summary: "Verify the account's address with the emailed code",
  })
  async verifyEmailCode(
    @User() user: AuthUser,
    @Body() body: VerifyEmailCodeDto,
  ): Promise<void> {
    await this.emailVerification.verify(user.id, body.code);
  }

  @Put("email-verification/email")
  @UseGuards(JwtAuthGuard)
  @AllowUnverifiedEmail()
  @ApiCookieAuth("auth_token")
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiOperation({
    summary: "Change an unverified address and email a code to the new one",
  })
  async changeEmail(
    @User() user: AuthUser,
    @Body() body: ChangeEmailDto,
  ): Promise<void> {
    await this.emailVerification.changeEmail(user.id, body.email);
  }

  // ---------------------------------------------------------------------------
  // Session Management
  // ---------------------------------------------------------------------------

  @Get("me")
  @UseGuards(JwtAuthGuard)
  @AllowUnverifiedEmail()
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
    this.logger.log(`session ended user=${user.id} session=${sessionId}`);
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
    this.logger.log(`other sessions ended user=${user.id} count=${count}`);
    return { invalidated: count };
  }

  @Post("logout")
  @UseGuards(JwtAuthGuard)
  @AllowUnverifiedEmail()
  @ApiCookieAuth("auth_token")
  @ApiOperation({ summary: "Logout current session" })
  @HttpCode(HttpStatus.NO_CONTENT)
  async logout(
    @User() user: AuthUser,
    @Res({ passthrough: true }) res: Response,
  ) {
    await this.authService.invalidateSession(user.sessionId);
    this.logger.log(`sign-out user=${user.id} session=${user.sessionId}`);
    this.cookieService.clearCookie(res);
  }
}
