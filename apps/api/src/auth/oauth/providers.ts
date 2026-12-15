import type { OAuthProvider } from "@loreum/types";
import { AppConfig } from "../../config/app.config";

export type { OAuthProvider };

/** Every sign-in provider the API supports, in the order buttons appear. */
export const OAUTH_PROVIDERS = [
  "google",
  "discord",
  "linkedin",
] as const satisfies readonly OAuthProvider[];

export function isOAuthProvider(value: string): value is OAuthProvider {
  return (OAUTH_PROVIDERS as readonly string[]).includes(value);
}

/** Google is required configuration; Discord and LinkedIn are optional. */
export function isOAuthProviderEnabled(
  config: AppConfig,
  provider: OAuthProvider,
): boolean {
  switch (provider) {
    case "google":
      return true;
    case "discord":
      return config.discord !== null;
    case "linkedin":
      return config.linkedin !== null;
  }
}

export function enabledOAuthProviders(config: AppConfig): OAuthProvider[] {
  return OAUTH_PROVIDERS.filter((provider) =>
    isOAuthProviderEnabled(config, provider),
  );
}
