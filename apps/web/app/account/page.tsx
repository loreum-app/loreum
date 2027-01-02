"use client";

import { useCallback, useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import Link from "next/link";
import type {
  BillingSummary,
  MyProfile,
  Project,
  Session,
} from "@loreum/types";
import { Avatar, AvatarFallback, AvatarImage } from "@loreum/ui/avatar";
import { Button } from "@loreum/ui/button";
import { Laptop, LogOut } from "lucide-react";
import { useAuth } from "@/lib/auth-context";
import { SessionLoading } from "@/components/session-loading";
import { api, ApiError } from "@/lib/api";
import { PageContainer } from "@/components/page-container";
import { PageHeader } from "@/components/page-header";
import { SignalPanel } from "@/components/signal-panel";
import { PublicProfilePanel } from "@/components/public-profile-panel";
import { PROVIDER_NAMES } from "@/components/sign-in-providers";
import { OperatorAlertsPanel } from "@/components/operator-alerts-panel";
import { CREDIT_LABELS } from "@/lib/profile";
import { EmailNotificationsPanel } from "@/components/notifications/email-notifications-panel";
import { PlanBadge } from "@/components/billing/plan-badge";
import { UnfinishedCheckout } from "@/components/checkout/unfinished-checkout";
import { BillingPanel } from "@/components/billing/billing-panel";

function describeDevice(userAgent: string | null): string {
  if (!userAgent) return "Unknown device";
  const browser = /Edg\//.test(userAgent)
    ? "Edge"
    : /Firefox\//.test(userAgent)
      ? "Firefox"
      : /Chrome\//.test(userAgent)
        ? "Chrome"
        : /Safari\//.test(userAgent)
          ? "Safari"
          : "Browser";
  const os = /Windows/.test(userAgent)
    ? "Windows"
    : /Mac OS X/.test(userAgent)
      ? "macOS"
      : /Android/.test(userAgent)
        ? "Android"
        : /iPhone|iPad/.test(userAgent)
          ? "iOS"
          : /Linux/.test(userAgent)
            ? "Linux"
            : "Unknown system";
  return `${browser} on ${os}`;
}

function formatDate(iso: string): string {
  return new Date(iso).toLocaleString(undefined, {
    month: "short",
    day: "numeric",
    year: "numeric",
    hour: "numeric",
    minute: "2-digit",
  });
}

export default function AccountPage() {
  const { user, loading: authLoading, logout } = useAuth();
  const router = useRouter();
  const [billing, setBilling] = useState<BillingSummary | null>(null);
  const [sessions, setSessions] = useState<Session[] | null>(null);
  const [profile, setProfile] = useState<MyProfile | null>(null);
  const [projects, setProjects] = useState<Project[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [signingOutOthers, setSigningOutOthers] = useState(false);
  // A checkout started before 0.22.1 comes back here with ?checkout=success.
  // The page renders "Loading..." until the session is known, so reading
  // the address on the first render can't differ from the server's HTML.
  const [checkoutReturned] = useState(
    () =>
      typeof window !== "undefined" &&
      new URLSearchParams(window.location.search).get("checkout") === "success",
  );

  useEffect(() => {
    if (!authLoading && !user)
      router.replace("/auth/signin?return_to=/account");
  }, [authLoading, user, router]);

  const loadSessions = useCallback(() => {
    return api<Session[]>("/auth/sessions").then(setSessions);
  }, []);

  const userId = user?.id;
  const plan = user?.plan;
  // Read again when the plan changes in another tab or on another device.
  useEffect(() => {
    if (!userId) return;
    api<BillingSummary>("/billing/me").then(setBilling, (err: unknown) =>
      setError(
        err instanceof ApiError ? err.message : "Couldn't load your plan.",
      ),
    );
  }, [userId, plan]);

  useEffect(() => {
    if (!userId) return;
    Promise.all([
      api<MyProfile>("/me/profile").then(setProfile),
      api<Project[]>("/projects").then(setProjects),
      loadSessions(),
    ]).catch((err: unknown) =>
      setError(
        err instanceof ApiError ? err.message : "Couldn't load your account.",
      ),
    );
  }, [userId, loadSessions]);

  const signOutOthers = async () => {
    setSigningOutOthers(true);
    setError(null);
    try {
      await api("/auth/sessions", { method: "DELETE" });
      await loadSessions();
    } catch (err: unknown) {
      setError(
        err instanceof ApiError
          ? err.message
          : "Couldn't sign out other devices.",
      );
    } finally {
      setSigningOutOthers(false);
    }
  };

  if (authLoading || !user) {
    return (
      <SessionLoading>
        <PageContainer>
          <p className="text-sm text-muted-foreground">Loading...</p>
        </PageContainer>
      </SessionLoading>
    );
  }

  const name = user.displayName || user.username;
  const initials = name
    .split(" ")
    .map((part) => part[0])
    .join("")
    .toUpperCase()
    .slice(0, 2);
  const others = sessions?.filter((session) => !session.current) ?? [];
  // Worlds anyone can open by link, whether or not they are in the directory.
  const publicWorlds =
    projects?.filter((project) => project.visibility !== "PRIVATE") ?? [];
  const uncredited = publicWorlds.filter(
    (project) => project.creditKind === "NONE",
  );

  return (
    <PageContainer>
      <PageHeader eyebrow="Account" title="Your account" />

      {error && (
        <p role="alert" className="mt-8 text-sm text-destructive">
          {error}
        </p>
      )}

      <UnfinishedCheckout className="mt-8" />

      <div className="mt-12 grid grid-cols-1 gap-6 lg:grid-cols-[1fr_1.4fr]">
        <div className="space-y-6">
          <SignalPanel label="Account">
            <div className="flex items-center gap-4 p-6">
              <Avatar className="size-14">
                <AvatarImage src={user.avatarUrl || undefined} alt="" />
                <AvatarFallback>{initials}</AvatarFallback>
              </Avatar>
              <div className="min-w-0">
                <p className="flex items-center gap-2 font-display text-lg font-semibold tracking-[-0.02em]">
                  <span className="truncate">{name}</span>
                  <PlanBadge plan={user.plan} className="shrink-0" />
                </p>
                <p className="truncate text-sm text-muted-foreground">
                  {user.email}
                </p>
              </div>
            </div>
            <dl className="divide-y border-t text-sm">
              <div className="flex justify-between gap-4 px-6 py-3">
                <dt className="text-muted-foreground">Username</dt>
                <dd className="font-mono">{user.username}</dd>
              </div>
              {user.signInProvider && (
                <div className="flex justify-between gap-4 px-6 py-3">
                  <dt className="text-muted-foreground">Signed in with</dt>
                  <dd>{PROVIDER_NAMES[user.signInProvider]}</dd>
                </div>
              )}
            </dl>
            <p className="border-t px-6 py-4 text-xs leading-relaxed text-muted-foreground">
              Your name, email, and picture come from the account you signed up
              with, and stay private.
            </p>
          </SignalPanel>

          <BillingPanel
            billing={billing}
            onChange={setBilling}
            checkoutReturned={checkoutReturned}
          />

          {user.roles.includes("ADMIN") && <OperatorAlertsPanel />}
        </div>

        <div className="space-y-6">
          {publicWorlds.length > 0 && (
            <SignalPanel
              label="World credits"
              meta={
                uncredited.length > 0
                  ? `${uncredited.length} without credit`
                  : undefined
              }
            >
              {uncredited.length > 0 && (
                <p className="border-b px-6 py-4 text-sm leading-relaxed text-muted-foreground">
                  {profile?.published
                    ? "Some of your public worlds don't credit anyone. Choose a credit in each world's settings."
                    : "Your public worlds don't credit anyone yet. Set up your public profile below, then choose a credit in each world's settings."}
                </p>
              )}
              <ul className="divide-y">
                {publicWorlds.map((project) => (
                  <li
                    key={project.id}
                    className="flex items-center justify-between gap-4 px-6 py-3 text-sm"
                  >
                    <span className="min-w-0 truncate font-medium">
                      {project.name}
                    </span>
                    <Link
                      href={`/projects/${project.slug}/settings#credit`}
                      className="shrink-0 text-muted-foreground underline-offset-4 hover:text-foreground hover:underline"
                    >
                      {CREDIT_LABELS[project.creditKind]}
                    </Link>
                  </li>
                ))}
              </ul>
            </SignalPanel>
          )}

          <EmailNotificationsPanel />

          {profile && (
            <PublicProfilePanel
              userId={user.id}
              profile={profile}
              onSaved={setProfile}
            />
          )}

          <SignalPanel
            label="Sessions"
            meta={sessions ? `${sessions.length} active` : undefined}
          >
            {sessions === null ? (
              <p className="p-6 text-sm text-muted-foreground">Loading...</p>
            ) : (
              <>
                <ul className="divide-y">
                  {sessions.map((session) => (
                    <li
                      key={session.id}
                      className="flex items-start gap-4 px-6 py-4"
                    >
                      <Laptop className="mt-0.5 size-4 shrink-0 text-muted-foreground" />
                      <div className="min-w-0 flex-1">
                        <p className="flex items-center gap-2 text-sm font-medium">
                          {describeDevice(session.userAgent)}
                          {session.current && (
                            <span className="rounded-full border border-signal/50 px-2 py-px text-[10px] font-medium uppercase tracking-wider text-foreground">
                              This device
                            </span>
                          )}
                        </p>
                        <p className="mt-0.5 text-xs text-muted-foreground">
                          Last active {formatDate(session.lastActiveAt)}
                          {session.ipAddress ? ` · ${session.ipAddress}` : ""}
                        </p>
                      </div>
                    </li>
                  ))}
                </ul>
                <div className="flex flex-wrap items-center justify-between gap-3 border-t px-6 py-4">
                  <Button
                    variant="outline"
                    disabled={others.length === 0 || signingOutOthers}
                    onClick={signOutOthers}
                  >
                    {signingOutOthers
                      ? "Signing out..."
                      : "Sign out other devices"}
                  </Button>
                  <Button variant="ghost" onClick={logout}>
                    <LogOut className="size-4" />
                    Sign out
                  </Button>
                </div>
              </>
            )}
          </SignalPanel>
        </div>
      </div>
    </PageContainer>
  );
}
