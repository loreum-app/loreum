"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import type {
  ConfirmSignupResponse,
  PendingSignupResponse,
} from "@loreum/types";
import { Button } from "@loreum/ui/button";
import { AuthShell } from "@/components/auth-shell";
import { PROVIDER_NAMES, providerList } from "@/components/sign-in-providers";
import { api } from "@/lib/api";

/**
 * Asks before a first sign-in creates an account whose address other
 * accounts give. The API keeps the sign-in in a cookie for 10 minutes and
 * creates nothing until the user confirms here; nothing is ever linked.
 */
export default function ConfirmSignupPage() {
  const router = useRouter();
  const [signup, setSignup] = useState<PendingSignupResponse | null>(null);
  const [expired, setExpired] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    api<PendingSignupResponse>("/auth/pending-signup")
      .then(setSignup)
      .catch(() => setExpired(true));
  }, []);

  async function confirm() {
    setBusy(true);
    setError(null);
    try {
      const { redirectTo } = await api<ConfirmSignupResponse>(
        "/auth/pending-signup",
        { method: "POST" },
      );
      // A full load, so the app reads the new session from its first render.
      window.location.assign(redirectTo);
    } catch {
      setBusy(false);
      setError("Couldn't create the account. Sign in again to start over.");
    }
  }

  async function cancel() {
    setBusy(true);
    await api("/auth/pending-signup", { method: "DELETE" }).catch(() => {});
    const query = new URLSearchParams({ error: "signup_cancelled" });
    const existing = signup?.existingProviders[0];
    if (existing) query.set("provider", existing);
    router.replace(`/auth/signin?${query}`);
  }

  if (expired) {
    return (
      <AuthShell
        eyebrow="Create an account"
        title="This sign-in has expired"
        description="Sign-ins wait 10 minutes for an answer. Sign in again to continue."
      >
        <Link href="/auth/signin" className="text-sm font-medium underline">
          Go to sign in
        </Link>
      </AuthShell>
    );
  }

  const provider = signup ? PROVIDER_NAMES[signup.provider] : "";
  return (
    <AuthShell
      eyebrow="Create an account"
      title={
        signup
          ? `An account created with ${providerList(signup.existingProviders)} already uses this email`
          : "Loading..."
      }
      description={
        signup ? (
          <>
            Do you still want to create a new account with {provider} for{" "}
            <strong>{signup.email}</strong>? It will be separate from the
            account you already have.
          </>
        ) : (
          ""
        )
      }
    >
      {error && (
        <p role="alert" className="mb-4 text-sm text-destructive">
          {error}
        </p>
      )}
      <div className="flex flex-col gap-3">
        <Button
          size="lg"
          onClick={() => void confirm()}
          disabled={!signup || busy}
        >
          Create a new account
        </Button>
        <Button
          size="lg"
          variant="outline"
          onClick={() => void cancel()}
          disabled={!signup || busy}
        >
          Cancel
        </Button>
      </div>
    </AuthShell>
  );
}
