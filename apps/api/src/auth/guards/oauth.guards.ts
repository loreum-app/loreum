import {
  ExecutionContext,
  Injectable,
  Logger,
  NotFoundException,
  Type,
  mixin,
} from "@nestjs/common";
import { AuthGuard, IAuthGuard } from "@nestjs/passport";
import { Request, Response } from "express";
import { normalizeReturnTo } from "../../common/utils/return-to";
import { AppConfig } from "../../config/app.config";
import { isOAuthProviderEnabled, OAuthProvider } from "../oauth/providers";
import { OAuthUserData } from "../types/jwt.types";

export const RETURN_TO_COOKIE = "return_to";

/** What the callback guard leaves in `req.user` for the controller. */
export type OAuthCallbackOutcome =
  | { ok: true; profile: OAuthUserData }
  /** Cancelled at the provider, a state mismatch, or a provider error. */
  | { ok: false };

function assertEnabled(config: AppConfig, provider: OAuthProvider): void {
  if (!isOAuthProviderEnabled(config, provider)) {
    throw new NotFoundException(`Sign-in with ${provider} is not configured.`);
  }
}

/**
 * Starts a sign-in with `provider` by redirecting to it. Remembers an
 * optional `?return_to=/path` in a short-lived cookie so the callback can
 * send the user back to where they came from (e.g. the MCP consent screen)
 * instead of their projects page.
 */
export function OAuthSignInGuard(provider: OAuthProvider): Type<IAuthGuard> {
  @Injectable()
  class SignInGuard extends AuthGuard(provider) {
    constructor(private config: AppConfig) {
      super();
    }

    async canActivate(context: ExecutionContext): Promise<boolean> {
      assertEnabled(this.config, provider);
      const req = context.switchToHttp().getRequest<Request>();
      const res = context.switchToHttp().getResponse<Response>();
      const returnTo = normalizeReturnTo(
        req.query["return_to"],
        this.config.webUrl,
      );
      if (returnTo) {
        res.cookie(RETURN_TO_COOKIE, returnTo, {
          ...this.config.cookies,
          maxAge: 10 * 60 * 1000,
        });
      }
      return (await super.canActivate(context)) as boolean;
    }
  }
  return mixin(SignInGuard);
}

/**
 * Finishes the provider's redirect back to the API. Failures do not throw:
 * the controller redirects the browser to a page that explains them, since a
 * person, not an API client, is on the other end.
 */
export function OAuthCallbackGuard(provider: OAuthProvider): Type<IAuthGuard> {
  @Injectable()
  class CallbackGuard extends AuthGuard(provider) {
    private readonly logger = new Logger(`OAuthCallback:${provider}`);

    constructor(private config: AppConfig) {
      super();
    }

    async canActivate(context: ExecutionContext): Promise<boolean> {
      assertEnabled(this.config, provider);
      return (await super.canActivate(context)) as boolean;
    }

    handleRequest<TUser = OAuthCallbackOutcome>(
      err: unknown,
      user: OAuthUserData | false | undefined,
    ): TUser {
      if (err) {
        this.logger.warn(
          `Sign-in failed: ${err instanceof Error ? err.message : String(err)}`,
        );
      }
      const outcome: OAuthCallbackOutcome =
        !err && user ? { ok: true, profile: user } : { ok: false };
      return outcome as TUser;
    }
  }
  return mixin(CallbackGuard);
}
