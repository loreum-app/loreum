import { PassportStrategy } from "@nestjs/passport";
import { Strategy } from "passport-oauth2";
import { z } from "zod";
import { OAuthClientSettings, AppConfig } from "../../config/app.config";
import { CookieStateStore } from "../oauth/cookie-state-store";
import { fetchProviderProfile } from "../oauth/provider-profile";
import { OAuthUserData } from "../types/jwt.types";

const DISCORD_USER_URL = "https://discord.com/api/v10/users/@me";

/** The fields of Discord's user object that sign-in reads. */
const discordUserSchema = z.object({
  id: z.string().min(1),
  username: z.string(),
  global_name: z.string().nullish(),
  avatar: z.string().nullish(),
  email: z.string().nullish(),
  verified: z.boolean().nullish(),
});

/**
 * Discord sign-in over OAuth 2.0 with the `identify` and `email` scopes.
 * Registered only when DISCORD_CLIENT_ID is set (see AuthModule).
 *
 * Built on passport-oauth2, the strategy passport-google-oauth20 extends,
 * rather than on passport-discord, which has not been maintained since 2020.
 */
export class DiscordStrategy extends PassportStrategy(Strategy, "discord") {
  constructor(config: AppConfig, settings: OAuthClientSettings) {
    super({
      authorizationURL: "https://discord.com/oauth2/authorize",
      tokenURL: "https://discord.com/api/oauth2/token",
      clientID: settings.clientId,
      clientSecret: settings.clientSecret,
      callbackURL: settings.callbackUrl,
      scope: ["identify", "email"],
      store: new CookieStateStore(config, "discord"),
      skipUserProfile: true,
    });
  }

  async validate(accessToken: string): Promise<OAuthUserData> {
    const user = await fetchProviderProfile(
      DISCORD_USER_URL,
      accessToken,
      discordUserSchema,
    );
    return {
      provider: "discord",
      providerId: user.id,
      email: user.email || null,
      emailVerified: user.verified === true,
      name: user.global_name || user.username,
      avatarUrl: user.avatar
        ? `https://cdn.discordapp.com/avatars/${user.id}/${user.avatar}.png`
        : undefined,
    };
  }
}
