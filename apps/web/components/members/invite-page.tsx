"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import type {
  AcceptedInvite,
  InvitePreview,
  OAuthProvider,
} from "@loreum/types";
import { Button, buttonVariants } from "@loreum/ui/button";
import { api, ApiError } from "@/lib/api";
import { useAuth } from "@/lib/auth-context";
import { playedAtTable, roleLabel, withArticle } from "@/lib/members";
import { cn } from "@/lib/utils";
import { signUpPath } from "@/lib/return-to";
import { AuthShell } from "@/components/auth-shell";
import {
  PROVIDER_NAMES,
  useSignInProviders,
} from "@/components/sign-in-providers";

const CLOSED: Record<Exclude<InvitePreview["state"], "open">, string> = {
  expired:
    "This invite link has expired. Ask the person who sent it for a new one.",
  revoked:
    "This invite link was revoked. Ask the person who sent it for a new one.",
  used_up:
    "This invite link has been used. Ask the person who sent it for a new one.",
  outdated:
    "This invite link no longer works. Ask the person who sent it for a new one.",
};

/**
 * /invite/<token>: shows which world an invite link is for, and lets the
 * signed-in account with the invited address accept it. Someone signed out
 * signs in or makes a free account and comes back here; an account that
 * hasn't verified its address verifies it first (EmailVerificationGate) and
 * comes back too. Another account sees the invited address, masked, and can
 * sign out.
 */
export function InvitePage({ token }: { token: string }) {
  const router = useRouter();
  const { user, loading: authLoading, logout } = useAuth();
  const { providers } = useSignInProviders();
  const [preview, setPreview] = useState<InvitePreview | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [accepting, setAccepting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const path = `/invite/${encodeURIComponent(token)}`;

  // Read again when the account changes: whether the invite is for it
  // depends on who is signed in.
  const userId = user?.id ?? null;
  useEffect(() => {
    if (authLoading) return;
    api<InvitePreview>(`/invites/${encodeURIComponent(token)}`)
      .then(setPreview)
      .catch((err: unknown) =>
        setLoadError(
          err instanceof ApiError && err.status === 404
            ? "This invite link doesn't exist. If you got a newer invite email, use the link in that one. Otherwise check that you copied all of it."
            : "Couldn't open this invite. Try again in a moment.",
        ),
      );
  }, [token, userId, authLoading]);

  const accept = async () => {
    setAccepting(true);
    setError(null);
    try {
      const joined = await api<AcceptedInvite>(
        `/invites/${encodeURIComponent(token)}/accept`,
        { method: "POST" },
      );
      router.push(`/projects/${joined.projectSlug}`);
    } catch (err) {
      setError(
        err instanceof ApiError ? err.message : "Couldn't accept the invite.",
      );
      setAccepting(false);
    }
  };

  if (loadError) {
    return (
      <AuthShell
        eyebrow="Invitation"
        title="Invite not found"
        description={loadError}
      >
        <Link href="/" className={buttonVariants({ variant: "outline" })}>
          Go to Loreum
        </Link>
      </AuthShell>
    );
  }
  if (!preview || authLoading) {
    return (
      <p className="py-24 text-center text-sm text-muted-foreground">
        Loading...
      </p>
    );
  }

  const role = roleLabel(preview.world.kind, preview.role);
  const lock = preview.emailLock;
  const description = (
    <>
      {preview.invitedBy} invited you to join <b>{preview.world.name}</b> as{" "}
      {withArticle(role)}
      {preview.role === "AUTHOR" && preview.isAdmin ? " with admin rights" : ""}
      {preview.character ? `, playing ${preview.character.name}` : ""}.
    </>
  );

  if (preview.yourWorldSlug) {
    return (
      <AuthShell
        eyebrow="Invitation"
        title={`You're in ${preview.world.name}`}
        description="You already belong to this world."
      >
        <Link
          href={`/projects/${encodeURIComponent(preview.yourWorldSlug)}`}
          className={cn(buttonVariants(), "w-full")}
        >
          Open {preview.world.name}
        </Link>
      </AuthShell>
    );
  }

  if (preview.state !== "open") {
    return (
      <AuthShell
        eyebrow="Invitation"
        title={`Join ${preview.world.name}`}
        description={description}
      >
        <p role="alert" className="text-sm text-destructive">
          {CLOSED[preview.state]}
        </p>
        {preview.state === "used_up" && !user && (
          <p className="mt-4 text-sm">
            If you joined with it,{" "}
            <Link
              href={`/auth/signin?return_to=${encodeURIComponent(path)}`}
              className="underline underline-offset-4"
            >
              sign in
            </Link>{" "}
            to open the world.
          </p>
        )}
      </AuthShell>
    );
  }

  return (
    <AuthShell
      eyebrow="Invitation"
      title={`Join ${preview.world.name}`}
      description={description}
    >
      <div className="space-y-4">
        <p className="text-sm text-muted-foreground">
          {preview.role === "AUTHOR"
            ? `${role}s edit the whole world and see everything in it.`
            : playedAtTable(preview.world.kind)
              ? `${role}s edit the characters assigned to them. Joining is free.`
              : `${role}s read the world. Joining is free.`}
        </p>
        {lock && (
          <p className="text-sm">
            This invite is for <b className="break-all">{lock.hint}</b>.
            {!user && " Sign in, or create a free account, with that address."}
          </p>
        )}
        {lock && lock.matchesYou !== true && providers && (
          <p className="text-sm text-muted-foreground">
            {invitedAddressHelp(lock.hint, providers)}
          </p>
        )}
        {user && lock?.matchesYou === false ? (
          <>
            <p role="alert" className="text-sm">
              You&apos;re signed in as <b>{user.email}</b>. Sign in with the
              Loreum account that uses {lock.hint} to accept it.
            </p>
            <Button
              variant="outline"
              className="w-full"
              onClick={() => void logout()}
            >
              Sign out
            </Button>
          </>
        ) : user ? (
          <>
            <p className="text-sm">
              You&apos;re signed in as{" "}
              <b>{user.displayName || user.username}</b>.
            </p>
            <Button
              className="w-full"
              disabled={accepting}
              onClick={() => void accept()}
            >
              {accepting ? "Joining..." : `Join ${preview.world.name}`}
            </Button>
          </>
        ) : (
          <div className="grid gap-2">
            <Link
              href={`/auth/signin?return_to=${encodeURIComponent(path)}`}
              className={buttonVariants()}
            >
              Sign in to accept
            </Link>
            <Link
              href={signUpPath(path)}
              className={buttonVariants({ variant: "outline" })}
            >
              Create a free account
            </Link>
          </div>
        )}
        {error && (
          <p role="alert" className="text-sm text-destructive">
            {error}
          </p>
        )}
      </div>
    </AuthShell>
  );
}

/**
 * How to use the invited address, naming only the providers that are on.
 * Google's own verification is trusted; the others prove the address with
 * a code, and the code page lets the person change the address first.
 * The API's invite email says the same (invite-email.ts).
 */
function invitedAddressHelp(
  address: string,
  providers: readonly OAuthProvider[],
): string {
  const direct = providers.filter((p) => p === "google");
  const byCode = providers.filter((p) => p !== "google");
  const names = (list: readonly OAuthProvider[]) =>
    list.map((p) => PROVIDER_NAMES[p]).join(" or ");
  return [
    direct.length > 0 &&
      `To use ${address}, choose a ${names(direct)} account with that address.`,
    byCode.length > 0 &&
      `You can also sign up with ${names(byCode)} and change the address on the page that asks for a code.`,
  ]
    .filter(Boolean)
    .join(" ");
}
