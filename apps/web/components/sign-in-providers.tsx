"use client";

import { useEffect, useState } from "react";
import type { AuthProvidersResponse, OAuthProvider } from "@loreum/types";
import { buttonVariants } from "@loreum/ui/button";
import { api } from "@/lib/api";
import { signInUrl } from "@/lib/auth-urls";
import { cn } from "@/lib/utils";
import { GoogleIcon } from "./google-icon";

export const PROVIDER_NAMES: Record<OAuthProvider, string> = {
  google: "Google",
  discord: "Discord",
  linkedin: "LinkedIn",
};

/** A provider named in a URL the API redirected to, or null if unknown. */
export function providerFromParam(value: string | null): OAuthProvider | null {
  return value && Object.hasOwn(PROVIDER_NAMES, value)
    ? (value as OAuthProvider)
    : null;
}

export function ProviderIcon({ provider }: { provider: OAuthProvider }) {
  switch (provider) {
    case "google":
      return <GoogleIcon />;
    case "discord":
      return (
        <svg className="h-4 w-4" viewBox="0 0 24 24" aria-hidden>
          <path
            fill="#5865F2"
            d="M20.317 4.37a19.79 19.79 0 0 0-4.885-1.515.074.074 0 0 0-.079.037c-.21.375-.444.865-.608 1.25a18.27 18.27 0 0 0-5.487 0 12.64 12.64 0 0 0-.617-1.25.077.077 0 0 0-.079-.037A19.74 19.74 0 0 0 3.677 4.37a.07.07 0 0 0-.032.027C.533 9.046-.32 13.58.099 18.057a.082.082 0 0 0 .031.057 19.9 19.9 0 0 0 5.993 3.03.078.078 0 0 0 .084-.028 14.1 14.1 0 0 0 1.226-1.994.076.076 0 0 0-.041-.106 13.1 13.1 0 0 1-1.872-.892.077.077 0 0 1-.008-.128c.126-.094.252-.192.372-.291a.074.074 0 0 1 .078-.01c3.927 1.793 8.18 1.793 12.061 0a.074.074 0 0 1 .079.009c.12.099.246.198.373.292a.077.077 0 0 1-.007.128 12.3 12.3 0 0 1-1.873.891.077.077 0 0 0-.041.107c.36.698.772 1.363 1.225 1.993a.076.076 0 0 0 .084.029 19.84 19.84 0 0 0 6.002-3.03.077.077 0 0 0 .032-.054c.5-5.177-.838-9.674-3.549-13.66a.061.061 0 0 0-.031-.03zM8.02 15.33c-1.182 0-2.157-1.085-2.157-2.419 0-1.333.956-2.418 2.157-2.418 1.21 0 2.176 1.095 2.157 2.418 0 1.334-.956 2.419-2.157 2.419zm7.975 0c-1.183 0-2.157-1.085-2.157-2.419 0-1.333.955-2.418 2.157-2.418 1.21 0 2.176 1.095 2.157 2.418 0 1.334-.946 2.419-2.157 2.419z"
          />
        </svg>
      );
    case "linkedin":
      return (
        <svg className="h-4 w-4" viewBox="0 0 24 24" aria-hidden>
          <path
            fill="#0A66C2"
            d="M20.447 20.452h-3.554v-5.569c0-1.328-.027-3.037-1.852-3.037-1.853 0-2.136 1.445-2.136 2.939v5.667H9.351V9h3.414v1.561h.046c.477-.9 1.637-1.85 3.37-1.85 3.601 0 4.267 2.37 4.267 5.455v6.286zM5.337 7.433a2.062 2.062 0 1 1 0-4.125 2.062 2.062 0 0 1 0 4.125zM7.119 20.452H3.555V9h3.564v11.452zM22.225 0H1.771C.792 0 0 .774 0 1.729v20.542C0 23.227.792 24 1.771 24h20.451C23.2 24 24 23.227 24 22.271V1.729C24 .774 23.2 0 22.222 0h.003z"
          />
        </svg>
      );
  }
}

/** Sign-in providers the API has configured; null while loading. */
export function useSignInProviders(): {
  providers: OAuthProvider[] | null;
  failed: boolean;
} {
  const [providers, setProviders] = useState<OAuthProvider[] | null>(null);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    api<AuthProvidersResponse>("/auth/providers")
      .then((response) => setProviders(response.providers))
      .catch(() => setFailed(true));
  }, []);
  return { providers, failed };
}

/**
 * The providers in a comma-separated `existing` value the API redirected
 * with, in the order the API sent them. Unknown names are left out, since
 * anyone can write the URL.
 */
export function providersFromParam(value: string | null): OAuthProvider[] {
  if (!value) return [];
  return value
    .split(",")
    .map(providerFromParam)
    .filter((provider): provider is OAuthProvider => provider !== null);
}

/**
 * Explains a refused or failed sign-in the API redirected back with.
 * `existingProviders` are how an account that already has the email signs
 * in, for `account_exists`; the API leaves them out when naming them would
 * tell a stranger how someone signs in. When they include only the provider
 * just used, the account belongs to a different account at that provider.
 */
export function signInErrorMessage(
  error: string,
  provider: OAuthProvider | null,
  existingProviders: OAuthProvider[],
): string {
  const name = provider ? PROVIDER_NAMES[provider] : "that provider";
  switch (error) {
    case "email_missing":
      return `Your ${name} account has no email address. Add one in ${name} and try again, or continue another way.`;
    case "account_exists": {
      if (existingProviders.length === 0) {
        return "This email already has a Loreum account. Sign in the way you created it.";
      }
      const others = existingProviders.filter((other) => other !== provider);
      return others.length > 0
        ? `This email already has a Loreum account. Sign in with ${others
            .map((other) => PROVIDER_NAMES[other])
            .join(" or ")}, which you used to create it.`
        : `This email already has a Loreum account, created with a different ${name} account. Sign in with that ${name} account.`;
    }
    default:
      return `Signing in with ${name} didn't finish. Try again.`;
  }
}

/**
 * A button for each configured provider, and the reason the last attempt
 * failed when the API sent the browser back with one.
 */
export function SignInOptions({
  returnTo,
  error,
  errorProvider,
  existingProviders,
}: {
  returnTo: string | null;
  error: string | null;
  errorProvider: string | null;
  /** The `existing` query parameter, unchecked. */
  existingProviders: string | null;
}) {
  const { providers, failed } = useSignInProviders();
  return (
    <div className="space-y-3">
      {error && (
        <p role="alert" className="text-sm text-destructive">
          {signInErrorMessage(
            error,
            providerFromParam(errorProvider),
            providersFromParam(existingProviders),
          )}
        </p>
      )}
      {failed && (
        <p role="alert" className="text-sm text-destructive">
          Couldn&apos;t load the ways to sign in. Refresh the page to try again.
        </p>
      )}
      {providers === null && !failed && <div aria-busy className="h-11" />}
      {providers?.map((provider) => (
        <a
          key={provider}
          href={signInUrl(provider, returnTo)}
          className={cn(
            buttonVariants({ variant: "outline", size: "lg" }),
            "h-11 w-full gap-2.5",
          )}
        >
          <ProviderIcon provider={provider} />
          Continue with {PROVIDER_NAMES[provider]}
        </a>
      ))}
    </div>
  );
}
