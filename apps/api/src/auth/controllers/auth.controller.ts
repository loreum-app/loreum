import {
  Body,
  Controller,
  Get,
  NotFoundException,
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
import * as crypto from "crypto";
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
import { AuthUser, OAuthUserData } from "../types/jwt.types";
import { enabledOAuthProviders, OAuthProvider } from "../oauth/providers";
import {
  decodePendingSignup,
  encodePendingSignup,
  PENDING_SIGNUP_COOKIE,
  PENDING_SIGNUP_TTL_MS,
  PendingSignup,
} from "../oauth/pending-signup";
import {
  ChangeEmailDto,
  VerifyEmailCodeDto,
} from "../dto/email-verification.dto";
import type {
  AuthProvidersResponse,
  ConfirmSignupResponse,
  EmailVerificationStatus,
  PendingSignupResponse,
} from "@loreum/types";
import { AppConfig } from "../../config/app.config";
import { SharedRedis } from "../../redis/shared-redis";

@ApiTags("Auth")
@Controller("auth")
export class AuthController {
  constructor(
    private authService: AuthService,
    private emailVerification: EmailVerificationService,
    private cookieService: CookieService,
    private config: AppConfig,
    private redis: SharedRedis,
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
   * Signs the user in, then sends the browser back to the web app. A first
   * sign-in whose address other accounts give goes to the confirmation page
   * instead, with the provider account in a signed cookie (PendingSignup).
   * Refusals and failures go to the sign-in page with an `error` code the
   * page explains.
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

    const refuse = (reason: string) => {
      const query = new URLSearchParams({ error: reason, provider });
      if (returnTo) query.set("return_to", returnTo);
      res.redirect(`${this.config.webUrl}/auth/signin?${query}`);
    };
    if (!outcome.ok) return refuse("oauth_failed");
    const { profile } = outcome;
    const result = await this.authService.handleOAuthLogin(
      profile,
      req.ip,
      req.headers["user-agent"],
    );

    if (result.kind === "refused") return refuse(result.reason);
    if (result.kind === "confirm-signup") {
      const signup: PendingSignup = {
        nonce: crypto.randomBytes(32).toString("base64url"),
        provider: profile.provider,
        providerId: profile.providerId,
        email: result.email,
        emailVerified: profile.emailVerified,
        name: profile.name ?? null,
        avatarUrl: profile.avatarUrl ?? null,
        returnTo,
        issuedAt: Date.now(),
      };
      res.cookie(
        PENDING_SIGNUP_COOKIE,
        encodePendingSignup(signup, this.config.jwt.secret),
        this.pendingSignupCookieOptions(PENDING_SIGNUP_TTL_MS),
      );
      res.redirect(`${this.config.webUrl}/auth/confirm-signup`);
      return;
    }

    this.cookieService.setCookie(res, result.token);
    this.cookieService.setCsrfCookie(res, result.user.sessionId);
    // Honour a same-site return_to set at login start (e.g. the MCP consent
    // screen).
    res.redirect(postLoginRedirect(this.config.webUrl, returnTo));
  }

  // ---------------------------------------------------------------------------
  // Confirming a new account whose address other accounts give
  //
  // The pending signup cookie is the only proof that this browser finished
  // the provider's sign-in, so it is HttpOnly and SameSite=Strict: another
  // site can neither read it nor send it with a request it makes. It works
  // for 10 minutes and once: confirming or cancelling records its nonce in
  // Redis. While Redis is down the nonce is not recorded; a second
  // confirmation still creates nothing, because the provider account then
  // has an account (AuthService.confirmSignup).
  // ---------------------------------------------------------------------------

  @Get("pending-signup")
  @ApiOperation({
    summary: "The sign-in waiting for the user to confirm a new account",
  })
  async pendingSignup(@Req() req: Request): Promise<PendingSignupResponse> {
    const signup = this.readPendingSignup(req);
    if (!signup || (await this.nonceUsed(signup))) throw signupExpired();
    return { provider: signup.provider, email: signup.email };
  }

  @Post("pending-signup")
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: "Create the new account and sign in to it" })
  async confirmPendingSignup(
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ): Promise<ConfirmSignupResponse> {
    const signup = this.readPendingSignup(req);
    res.clearCookie(PENDING_SIGNUP_COOKIE, this.pendingSignupCookieOptions(0));
    if (!signup || !(await this.useNonce(signup))) throw signupExpired();
    const profile: OAuthUserData = {
      provider: signup.provider,
      providerId: signup.providerId,
      email: signup.email,
      emailVerified: signup.emailVerified,
      ...(signup.name !== null && { name: signup.name }),
      ...(signup.avatarUrl !== null && { avatarUrl: signup.avatarUrl }),
    };
    const result = await this.authService.confirmSignup(
      profile,
      req.ip,
      req.headers["user-agent"],
    );
    this.cookieService.setCookie(res, result.token);
    this.cookieService.setCsrfCookie(res, result.user.sessionId);
    // Checked again: a sign-in started before a release may have stored a
    // path that an earlier, weaker check accepted.
    return {
      redirectTo:
        normalizeReturnTo(signup.returnTo, this.config.webUrl) ?? "/projects",
    };
  }

  @Delete("pending-signup")
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiOperation({ summary: "Cancel the pending sign-in; nothing is created" })
  async cancelPendingSignup(
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ): Promise<void> {
    const signup = this.readPendingSignup(req);
    res.clearCookie(PENDING_SIGNUP_COOKIE, this.pendingSignupCookieOptions(0));
    if (signup) await this.useNonce(signup);
  }

  private readPendingSignup(req: Request): PendingSignup | null {
    return decodePendingSignup(
      req.cookies?.[PENDING_SIGNUP_COOKIE],
      this.config.jwt.secret,
    );
  }

  private pendingSignupCookieOptions(maxAge: number) {
    return { ...this.config.cookies, sameSite: "strict" as const, maxAge };
  }

  private nonceKey(signup: PendingSignup): string {
    return `pending-signup:${signup.nonce}`;
  }

  private async nonceUsed(signup: PendingSignup): Promise<boolean> {
    if (!this.redis.ready) return false;
    try {
      return (await this.redis.exists(this.nonceKey(signup))) === 1;
    } catch {
      return false;
    }
  }

  /** Records the nonce; false when it was already recorded. */
  private async useNonce(signup: PendingSignup): Promise<boolean> {
    if (!this.redis.ready) return true;
    try {
      const set = await this.redis.set(
        this.nonceKey(signup),
        "1",
        "PX",
        PENDING_SIGNUP_TTL_MS,
        "NX",
      );
      return set === "OK";
    } catch {
      return true;
    }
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
  @AllowUnverifiedEmail()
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

function signupExpired(): NotFoundException {
  return new NotFoundException({
    statusCode: 404,
    error: "signup_expired",
    message: "This sign-in has expired. Sign in again.",
  });
}
