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
import { PROVIDER_NAMES } from "@/components/sign-in-providers";
import { api } from "@/lib/api";
import { safeReturnTo } from "@/lib/return-to";

/**
 * Asks before a first sign-in creates an account whose address other
 * accounts give. The API keeps the sign-in in a cookie for 10 minutes and
 * creates nothing until the user confirms here; nothing is ever linked.
 * The page does not say how the existing account signs in, so it reveals
 * no more than that some account uses the address.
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
      // The API checks the path too; this check keeps the page from leaving
      // the site whatever the response says.
      window.location.assign(safeReturnTo(redirectTo) ?? "/projects");
    } catch {
      setBusy(false);
      setError("Couldn't create the account. Sign in again to start over.");
    }
  }

  async function cancel() {
    setBusy(true);
    await api("/auth/pending-signup", { method: "DELETE" }).catch(() => {});
    router.replace("/auth/signin?error=signup_cancelled");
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
      title={signup ? "A Loreum account already uses this email" : "Loading..."}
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
