"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import type { UnsubscribeView } from "@loreum/types";
import { Button, buttonVariants } from "@loreum/ui/button";
import { api, ApiError } from "@/lib/api";
import { AuthShell } from "@/components/auth-shell";

/** Where a signed-in person chooses what Loreum emails them about. */
export const EMAIL_SETTINGS_PATH = "/account#email-notifications";

/**
 * /unsubscribe/<token>: turns off one world's emails for the person the
 * link was emailed to, signed in or not. Opening the page changes nothing,
 * since mail scanners open every link; the button does.
 */
export function UnsubscribePage({ token }: { token: string }) {
  const [view, setView] = useState<UnsubscribeView | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const path = `/unsubscribe/${encodeURIComponent(token)}`;

  useEffect(() => {
    // The link says whose emails these are, so whoever is signed in here
    // doesn't matter and no session is sent.
    api<UnsubscribeView>(`${path}/details`, { credentials: "omit" })
      .then(setView)
      .catch((err: unknown) =>
        setLoadError(
          err instanceof ApiError && err.status === 404
            ? "This link doesn't work. Check that you copied all of it, or change what you're emailed about on your account page."
            : "Couldn't open this page. Try again in a moment.",
        ),
      );
  }, [path]);

  const turnOff = async () => {
    setSaving(true);
    setError(null);
    try {
      setView(
        await api<UnsubscribeView>(path, {
          method: "POST",
          credentials: "omit",
        }),
      );
    } catch {
      setError("Couldn't turn the emails off. Try again in a moment.");
    } finally {
      setSaving(false);
    }
  };

  const settingsLink = (
    <Link
      href={EMAIL_SETTINGS_PATH}
      className={buttonVariants({ variant: "outline" })}
    >
      Go to email settings
    </Link>
  );

  if (loadError) {
    return (
      <AuthShell
        eyebrow="Emails"
        title="Couldn't turn off emails"
        description={loadError}
      >
        {settingsLink}
      </AuthShell>
    );
  }
  if (!view) {
    return (
      <p className="py-24 text-center text-sm text-muted-foreground">
        Loading...
      </p>
    );
  }

  const world = view.worldName ?? "this world";
  if (view.off) {
    return (
      <AuthShell
        eyebrow="Emails"
        title="Emails are off"
        description={`Loreum won't email you about ${world}. You can turn the emails on again in your account.`}
      >
        {settingsLink}
      </AuthShell>
    );
  }
  return (
    <AuthShell
      eyebrow="Emails"
      title={`Turn off emails about ${world}?`}
      description="You stay in the world, and emails about your other worlds don't change."
    >
      <div className="space-y-4">
        <Button
          className="w-full"
          disabled={saving}
          onClick={() => void turnOff()}
        >
          {saving ? "Turning off..." : "Turn off emails"}
        </Button>
        {error && (
          <p role="alert" className="text-sm text-destructive">
            {error}
          </p>
        )}
      </div>
    </AuthShell>
  );
}
