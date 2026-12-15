import { PassportStrategy } from "@nestjs/passport";
import { Strategy } from "passport-oauth2";
import { z } from "zod";
import { OAuthClientSettings, AppConfig } from "../../config/app.config";
import { CookieStateStore } from "../oauth/cookie-state-store";
import { fetchProviderProfile } from "../oauth/provider-profile";
import { OAuthUserData } from "../types/jwt.types";

const LINKEDIN_USERINFO_URL = "https://api.linkedin.com/v2/userinfo";

/** The OpenID Connect claims LinkedIn's userinfo endpoint returns. */
const linkedInUserInfoSchema = z.object({
  sub: z.string().min(1),
  name: z.string().nullish(),
  picture: z.string().nullish(),
  email: z.string().nullish(),
  email_verified: z.boolean().nullish(),
});

/**
 * "Sign In with LinkedIn using OpenID Connect" with the `openid`, `profile`,
 * and `email` scopes. The profile is read from the userinfo endpoint with the
 * access token, so the ID token is not needed. Registered only when
 * LINKEDIN_CLIENT_ID is set (see AuthModule). Built on passport-oauth2, as
 * passport-linkedin-oauth2 targets LinkedIn's retired profile API.
 */
export class LinkedInStrategy extends PassportStrategy(Strategy, "linkedin") {
  constructor(config: AppConfig, settings: OAuthClientSettings) {
    super({
      authorizationURL: "https://www.linkedin.com/oauth/v2/authorization",
      tokenURL: "https://www.linkedin.com/oauth/v2/accessToken",
      clientID: settings.clientId,
      clientSecret: settings.clientSecret,
      callbackURL: settings.callbackUrl,
      scope: ["openid", "profile", "email"],
      store: new CookieStateStore(config, "linkedin"),
      skipUserProfile: true,
    });
  }

  async validate(accessToken: string): Promise<OAuthUserData> {
    const claims = await fetchProviderProfile(
      LINKEDIN_USERINFO_URL,
      accessToken,
      linkedInUserInfoSchema,
    );
    return {
      provider: "linkedin",
      providerId: claims.sub,
      email: claims.email || null,
      emailVerified: claims.email_verified === true,
      name: claims.name ?? undefined,
      avatarUrl: claims.picture ?? undefined,
    };
  }
}
