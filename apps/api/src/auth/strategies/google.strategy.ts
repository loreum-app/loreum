import { Injectable } from "@nestjs/common";
import { PassportStrategy } from "@nestjs/passport";
import { Profile, Strategy } from "passport-google-oauth20";
import { AppConfig } from "../../config/app.config";
import { CookieStateStore } from "../oauth/cookie-state-store";
import { OAuthUserData } from "../types/jwt.types";

@Injectable()
export class GoogleStrategy extends PassportStrategy(Strategy, "google") {
  constructor(config: AppConfig) {
    super({
      clientID: config.google.clientId,
      clientSecret: config.google.clientSecret,
      callbackURL: config.google.callbackUrl,
      scope: ["email", "profile"],
      store: new CookieStateStore(config, "google"),
    });
  }

  validate(
    _accessToken: string,
    _refreshToken: string,
    profile: Profile,
  ): OAuthUserData {
    const email = profile.emails?.[0];
    return {
      provider: "google",
      providerId: profile.id,
      email: email?.value ?? null,
      emailVerified: email?.verified === true,
      name: profile.displayName,
      avatarUrl: profile.photos?.[0]?.value,
    };
  }
}
