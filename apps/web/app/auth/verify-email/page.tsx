"use client";

import { useCallback, useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import type { EmailVerificationStatus } from "@loreum/types";
import { Button } from "@loreum/ui/button";
import { Input } from "@loreum/ui/input";
import { Label } from "@loreum/ui/label";
import { AuthShell } from "@/components/auth-shell";
import { api, ApiError } from "@/lib/api";
import { useAuth } from "@/lib/auth-context";
import { safeReturnTo } from "@/lib/return-to";

/** The message an API refusal carries, or a fallback. */
function messageOf(error: unknown, fallback: string): string {
  if (error instanceof ApiError) {
    const body = error.body as { message?: unknown } | null;
    if (typeof body?.message === "string") return body.message;
    if (Array.isArray(body?.message) && typeof body.message[0] === "string") {
      return body.message[0];
    }
  }
  return fallback;
}

/**
 * The page a verified account goes on to: the one the verification gate
 * sent it from, when that is a path on this site, or its worlds.
 */
function nextPage(): string {
  return (
    safeReturnTo(
      new URLSearchParams(window.location.search).get("return_to"),
    ) ?? "/projects"
  );
}

/**
 * Where an account created through Discord or LinkedIn proves its address:
 * it enters the code emailed to it, asks for another, changes the address,
 * or signs out. The API allows such an account nothing else.
 */
export default function VerifyEmailPage() {
  const router = useRouter();
  const { user, loading, refresh, logout } = useAuth();
  const [status, setStatus] = useState<EmailVerificationStatus | null>(null);
  const [code, setCode] = useState("");
  const [newEmail, setNewEmail] = useState("");
  const [changing, setChanging] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const load = useCallback(async () => {
    setStatus(await api<EmailVerificationStatus>("/auth/email-verification"));
  }, []);

  useEffect(() => {
    if (loading) return;
    if (!user) {
      // Signed out, including with Sign out here: sign in again, then go on
      // to the page this one was to return to, such as an invite.
      const returnTo = safeReturnTo(
        new URLSearchParams(window.location.search).get("return_to"),
      );
      router.replace(
        returnTo
          ? `/auth/signin?return_to=${encodeURIComponent(returnTo)}`
          : "/auth/signin",
      );
      return;
    }
    if (user.emailVerified) {
      router.replace(nextPage());
      return;
    }
    api<EmailVerificationStatus>("/auth/email-verification")
      .then(setStatus)
      .catch(() => setError("Couldn't load your address. Refresh the page."));
  }, [loading, user, router]);

  async function run(action: () => Promise<void>, fallback: string) {
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      await action();
    } catch (failure) {
      setError(messageOf(failure, fallback));
    } finally {
      setBusy(false);
    }
  }

  const verify = (event: React.FormEvent) => {
    event.preventDefault();
    void run(async () => {
      await api("/auth/email-verification/verify", {
        method: "POST",
        body: JSON.stringify({ code }),
      });
      await refresh();
      router.replace(nextPage());
    }, "That code didn't work. Try again.");
  };

  const resend = () =>
    run(async () => {
      await api("/auth/email-verification/code", { method: "POST" });
      await load();
      setCode("");
      setNotice("We sent a new code.");
    }, "Couldn't send a new code. Try again.");

  // The address form takes the code form's place until it is sent or
  // cancelled, so only one form shows at a time.
  const startChange = () => {
    setError(null);
    setNotice(null);
    setChanging(true);
  };

  const cancelChange = () => {
    setChanging(false);
    setNewEmail("");
    setError(null);
  };

  const changeEmail = (event: React.FormEvent) => {
    event.preventDefault();
    void run(async () => {
      await api("/auth/email-verification/email", {
        method: "PUT",
        body: JSON.stringify({ email: newEmail }),
      });
      await Promise.all([load(), refresh()]);
      setChanging(false);
      setNewEmail("");
      setCode("");
      setNotice("We sent a code to your new address.");
    }, "Couldn't change your address. Try again.");
  };

  return (
    <AuthShell
      eyebrow="Verify your email"
      title={
        changing ? "Change your email address" : "Check your email for a code"
      }
      description={
        changing ? (
          "We'll send a new code to the address you enter."
        ) : status ? (
          <>
            We sent a 6-digit code to <strong>{status.email}</strong>. Enter it
            to start using Loreum.
          </>
        ) : (
          "Loading..."
        )
      }
    >
      <div className="space-y-6">
        {error && (
          <p role="alert" className="text-sm text-destructive">
            {error}
          </p>
        )}
        {notice && (
          <p role="status" className="text-sm text-muted-foreground">
            {notice}
          </p>
        )}

        {changing ? (
          <form onSubmit={changeEmail} className="space-y-3">
            <Label htmlFor="new-email">New email address</Label>
            <Input
              id="new-email"
              type="email"
              autoComplete="email"
              value={newEmail}
              onChange={(event) => setNewEmail(event.target.value)}
            />
            <div className="flex gap-2">
              <Button
                type="submit"
                size="lg"
                className="flex-1"
                disabled={busy || !newEmail.trim()}
              >
                Send a code to this address
              </Button>
              <Button
                type="button"
                size="lg"
                variant="outline"
                onClick={cancelChange}
                disabled={busy}
              >
                Cancel
              </Button>
            </div>
          </form>
        ) : (
          <form onSubmit={verify} className="space-y-3">
            <Label htmlFor="verification-code">Code</Label>
            <Input
              id="verification-code"
              inputMode="numeric"
              autoComplete="one-time-code"
              maxLength={6}
              value={code}
              onChange={(event) =>
                setCode(event.target.value.replace(/\D/g, ""))
              }
            />
            <Button
              type="submit"
              size="lg"
              className="w-full"
              disabled={busy || code.length !== 6}
            >
              Verify
            </Button>
          </form>
        )}

        <div className="flex items-center justify-between gap-4 border-t pt-4 text-sm">
          {!changing && (
            <div className="flex gap-4">
              <Button
                type="button"
                variant="link"
                className="h-auto px-0"
                onClick={resend}
                disabled={busy}
              >
                Send a new code
              </Button>
              <Button
                type="button"
                variant="link"
                className="h-auto px-0"
                onClick={startChange}
                disabled={busy}
              >
                Change address
              </Button>
            </div>
          )}
          <Button
            type="button"
            variant="link"
            className="ml-auto h-auto px-0"
            onClick={() => void logout()}
          >
            Sign out
          </Button>
        </div>
      </div>
    </AuthShell>
  );
}
