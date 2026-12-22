import type { OAuthProvider } from "@loreum/types";
import { AppConfig } from "../../config/app.config";

export type { OAuthProvider };

/** Every sign-in provider the API supports, in the order buttons appear. */
export const OAUTH_PROVIDERS = [
  "google",
  "discord",
  "linkedin",
] as const satisfies readonly OAuthProvider[];

/** How messages to users name each provider. */
export const OAUTH_PROVIDER_NAMES: Record<OAuthProvider, string> = {
  google: "Google",
  discord: "Discord",
  linkedin: "LinkedIn",
};

export function isOAuthProvider(value: string): value is OAuthProvider {
  return (OAUTH_PROVIDERS as readonly string[]).includes(value);
}

/**
 * Google is required configuration. Discord and LinkedIn are optional, and
 * need USER_EMAIL_ENABLED too: Loreum does not trust their verification, so
 * their accounts prove their address with an emailed code.
 */
export function isOAuthProviderEnabled(
  config: AppConfig,
  provider: OAuthProvider,
): boolean {
  switch (provider) {
    case "google":
      return true;
    case "discord":
      return config.discord !== null && config.mail.userEmailEnabled;
    case "linkedin":
      return config.linkedin !== null && config.mail.userEmailEnabled;
  }
}

/** Whether a provider's statement that it verified an address is trusted. */
export function trustsEmailVerification(provider: OAuthProvider): boolean {
  return provider === "google";
}

export function enabledOAuthProviders(config: AppConfig): OAuthProvider[] {
  return OAUTH_PROVIDERS.filter((provider) =>
    isOAuthProviderEnabled(config, provider),
  );
}
