"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import type {
  AcceptedInvite,
  AcceptInviteRequest,
  InvitePreview,
} from "@loreum/types";
import { Button, buttonVariants } from "@loreum/ui/button";
import { api, ApiError } from "@/lib/api";
import { useAuth } from "@/lib/auth-context";
import { SessionLoading } from "@/components/session-loading";
import { playedAtTable, roleLabel, withArticle } from "@/lib/members";
import { cn } from "@/lib/utils";
import { signUpPath } from "@/lib/return-to";
import { AuthShell } from "@/components/auth-shell";
import { CodeInput } from "@/components/code-input";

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
 * signed-in account with the invited address accept it. An account with
 * another address accepts with a code emailed to the invited one. Someone
 * signed out signs in or makes a free account and comes back here; an
 * account that hasn't verified its address verifies it first
 * (EmailVerificationGate) and comes back too.
 */
export function InvitePage({ token }: { token: string }) {
  const router = useRouter();
  const { user, loading: authLoading, logout } = useAuth();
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

  const accept = async (code?: string) => {
    setAccepting(true);
    setError(null);
    try {
      const joined = await api<AcceptedInvite>(
        `/invites/${encodeURIComponent(token)}/accept`,
        {
          method: "POST",
          ...(code !== undefined && {
            body: JSON.stringify({ code } satisfies AcceptInviteRequest),
          }),
        },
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
      <SessionLoading>
        <p className="py-24 text-center text-sm text-muted-foreground">
          Loading...
        </p>
      </SessionLoading>
    );
  }

  if (!("world" in preview)) {
    return (
      <AuthShell
        eyebrow="Invitation"
        title="Invite closed"
        description={CLOSED[preview.state]}
      >
        {preview.state === "used_up" && !user ? (
          <p className="text-sm">
            If you joined with it,{" "}
            <Link
              href={`/auth/signin?return_to=${encodeURIComponent(path)}`}
              className="underline underline-offset-4"
            >
              sign in
            </Link>{" "}
            to open the world.
          </p>
        ) : (
          <Link href="/" className={buttonVariants({ variant: "outline" })}>
            Go to Loreum
          </Link>
        )}
      </AuthShell>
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
            {!user && " Sign in, or create a free account, to accept it."}
          </p>
        )}
        {lock && !user && lock.canEmailCode && (
          <p className="text-sm text-muted-foreground">
            If your account uses another address, Loreum can email a code to{" "}
            <span className="break-all">{lock.hint}</span> for you to enter
            here.
          </p>
        )}
        {user && lock?.matchesYou === false ? (
          <>
            <p className="text-sm">
              You&apos;re signed in as <b className="break-all">{user.email}</b>
              .{" "}
              {lock.canEmailCode
                ? "To join with this account, enter a code that Loreum emails to the invited address."
                : `Sign in with the Loreum account that uses ${lock.hint} to accept it.`}
            </p>
            {lock.canEmailCode && (
              <InviteCodeStep
                key={user.id}
                token={token}
                hint={lock.hint}
                worldName={preview.world.name}
                alreadySent={lock.codeSent}
                accepting={accepting}
                onAccept={(code) => void accept(code)}
                onSend={() => setError(null)}
              />
            )}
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
 * For a signed-in account whose address isn't the invited one: Loreum emails
 * a code to the invited address, and entering it joins with this account.
 */
function InviteCodeStep({
  token,
  hint,
  worldName,
  alreadySent,
  accepting,
  onAccept,
  onSend,
}: {
  token: string;
  /** The invited address, masked. */
  hint: string;
  worldName: string;
  /** A code sent before the page was opened still works. */
  alreadySent: boolean;
  accepting: boolean;
  onAccept: (code: string) => void;
  /** Asking for a new code, so a refusal of the last one no longer applies. */
  onSend: () => void;
}) {
  const [sent, setSent] = useState(alreadySent);
  const [code, setCode] = useState("");
  const [sending, setSending] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const busy = sending || accepting;

  const send = async () => {
    onSend();
    setSending(true);
    setNotice(null);
    setError(null);
    try {
      await api(`/invites/${encodeURIComponent(token)}/code`, {
        method: "POST",
      });
      setSent(true);
      setCode("");
      setNotice(`We sent a code to ${hint}. It works for 10 minutes.`);
    } catch (err) {
      setError(
        err instanceof ApiError
          ? err.message
          : "Couldn't send the code. Try again.",
      );
    } finally {
      setSending(false);
    }
  };

  return (
    <div className="space-y-3">
      {notice && (
        <p role="status" className="text-sm text-muted-foreground">
          {notice}
        </p>
      )}
      {error && (
        <p role="alert" className="text-sm text-destructive">
          {error}
        </p>
      )}
      {sent ? (
        <form
          className="space-y-3"
          onSubmit={(event) => {
            event.preventDefault();
            onAccept(code);
          }}
        >
          <CodeInput id="invite-code" value={code} onChange={setCode} />
          <Button
            type="submit"
            className="w-full"
            disabled={busy || code.length !== 6}
          >
            {accepting ? "Joining..." : `Join ${worldName}`}
          </Button>
          <Button
            type="button"
            variant="link"
            className="h-auto px-0"
            disabled={busy}
            onClick={() => void send()}
          >
            Send a new code
          </Button>
        </form>
      ) : (
        <Button className="w-full" disabled={busy} onClick={() => void send()}>
          {sending ? "Sending..." : "Email a code to the invited address"}
        </Button>
      )}
    </div>
  );
}
