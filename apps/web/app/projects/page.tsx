"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useAuth } from "@/lib/auth-context";
import { SessionLoading } from "@/components/session-loading";
import { EmptyList } from "@/components/empty-list";
import { LoadFailure } from "@/components/load-failure";
import { PageContainer } from "@/components/page-container";
import { api, ApiError } from "@/lib/api";
import { rememberProjectThemes } from "@/lib/themes/runtime";
import type { BillingSummary, Project, SharedWorld } from "@loreum/types";
import { roleLabel } from "@/lib/members";
import { useImportsAvailable } from "@/lib/use-imports-available";
import { buttonVariants } from "@loreum/ui/button";
import { Card, CardDescription, CardHeader, CardTitle } from "@loreum/ui/card";
import { LostTexts } from "@/components/co-editing/kept-texts-notice";
import {
  HistoryCutBanner,
  OverLimitBanner,
} from "@/components/billing/plan-limit-banners";
import { FileUp, Plus, FolderOpen, Lock, TriangleAlert } from "lucide-react";

export default function ProjectsPage() {
  const { user, loading: authLoading, refresh } = useAuth();
  const router = useRouter();
  const canImport = useImportsAvailable();
  const [projects, setProjects] = useState<Project[]>([]);
  const [billing, setBilling] = useState<BillingSummary | null>(null);
  // Worlds others own that the user is a member of; the API answers 404
  // while collaboration is off.
  const [shared, setShared] = useState<SharedWorld[]>([]);
  const [loading, setLoading] = useState(true);
  const [failed, setFailed] = useState(false);
  // Counts the presses of Retry, each of which loads the lists again.
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    if (authLoading) return;
    if (!user) {
      router.push("/auth/signin");
      return;
    }

    Promise.all([
      api<Project[]>("/projects"),
      // The notice is informational; if the summary fails, show nothing.
      api<BillingSummary>("/billing/me").catch(() => null),
      api<SharedWorld[]>("/memberships").catch((error: unknown) => {
        if (error instanceof ApiError && error.status === 404) return [];
        throw error;
      }),
    ])
      .then(([projectList, summary, sharedList]) => {
        setProjects(projectList);
        setShared(sharedList);
        // So opening a project from the list paints in its theme at once.
        rememberProjectThemes(
          [...projectList, ...sharedList].map(({ slug, theme }) => ({
            slug,
            theme,
          })),
        );
        setBilling(summary);
        setFailed(false);
      })
      .catch((error: unknown) => {
        setFailed(true);
        // The session has ended, so the check sends them to sign in.
        if (error instanceof ApiError && error.status === 401) void refresh();
      })
      .finally(() => setLoading(false));
  }, [user, authLoading, router, refresh, attempt]);

  // Number of projects the Free plan will allow once billing is enabled, or
  // null when there is nothing to warn about.
  const pendingFreeLimit =
    billing !== null &&
    !billing.billingEnabled &&
    billing.plan === "FREE" &&
    projects.length > 0
      ? billing.planLimits.maxProjects
      : null;

  if (authLoading || loading) {
    return (
      <SessionLoading>
        <div className="flex items-center justify-center py-24">
          <p className="text-muted-foreground">Loading...</p>
        </div>
      </SessionLoading>
    );
  }

  if (failed) {
    return (
      <LoadFailure
        message="Couldn't load your worlds."
        onRetry={() => {
          setLoading(true);
          setAttempt((count) => count + 1);
        }}
      />
    );
  }

  return (
    <PageContainer>
      <div className="mb-8 flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h1>Worlds</h1>
          <p className="text-sm text-muted-foreground">Your worlds</p>
        </div>
        <div className="flex gap-3">
          {canImport && (
            <Link
              href="/import"
              className={buttonVariants({ variant: "outline" })}
            >
              <FileUp className="mr-1 h-4 w-4" />
              Import
            </Link>
          )}
          <Link href="/projects/new" className={buttonVariants()}>
            <Plus className="mr-1 h-4 w-4" />
            New world
          </Link>
        </div>
      </div>

      {user && (
        <LostTexts
          userId={user.id}
          openWorldIds={[...projects, ...shared].map(({ id }) => id)}
        />
      )}

      {pendingFreeLimit !== null && (
        <div
          role="alert"
          className="mb-6 flex gap-3 rounded-lg border border-destructive/50 bg-destructive/10 p-4 text-sm"
        >
          <TriangleAlert className="mt-0.5 h-5 w-5 shrink-0 text-destructive" />
          <div className="space-y-2">
            <p>
              <span className="font-semibold text-destructive">Note:</span>{" "}
              early access. You can create as many worlds as you like on the
              Free plan until billing starts, and they stay editable on every
              plan after that.
            </p>
            <p className="font-medium">
              Once billing starts, Free includes{" "}
              {pendingFreeLimit === 1
                ? "1 new world"
                : `${pendingFreeLimit} new worlds`}
              .
            </p>
          </div>
        </div>
      )}

      {billing?.overLimit && <OverLimitBanner notice={billing.overLimit} />}
      {billing?.historyCut && <HistoryCutBanner cut={billing.historyCut} />}

      {projects.length === 0 ? (
        <EmptyList
          icon={FolderOpen}
          title="No worlds yet"
          hint="Create your first world to get started."
          action={
            <Link href="/projects/new" className={buttonVariants()}>
              <Plus className="mr-1 h-4 w-4" />
              New world
            </Link>
          }
        />
      ) : (
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {projects.map((project) => (
            <Link key={project.id} href={`/projects/${project.slug}`}>
              <Card className="transition-colors hover:border-foreground/20">
                <CardHeader>
                  <div className="flex items-start justify-between gap-3">
                    <CardTitle className="text-base">{project.name}</CardTitle>
                    {/* The API refuses writes to it; the workspace explains why. */}
                    {project.readOnlySince && <ReadOnlyBadge />}
                  </div>
                  {project.description && (
                    <CardDescription className="line-clamp-2">
                      {project.description}
                    </CardDescription>
                  )}
                </CardHeader>
              </Card>
            </Link>
          ))}
        </div>
      )}

      {shared.length > 0 && (
        <section className="mt-10">
          <h2 className="mb-1 text-lg font-medium">Shared with you</h2>
          <p className="mb-4 text-sm text-muted-foreground">
            Worlds other people invited you to
          </p>
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
            {shared.map((world) => (
              <Link key={world.slug} href={`/projects/${world.slug}`}>
                <Card className="transition-colors hover:border-foreground/20">
                  <CardHeader>
                    <div className="flex items-start justify-between gap-3">
                      <CardTitle className="text-base">{world.name}</CardTitle>
                      <div className="flex shrink-0 flex-wrap justify-end gap-1">
                        {(world.worldReadOnly ||
                          world.status === "READ_ONLY") && <ReadOnlyBadge />}
                        <span className="inline-flex items-center rounded-full border px-2 py-0.5 text-xs text-muted-foreground">
                          {roleLabel(world.kind, world.role)}
                        </span>
                      </div>
                    </div>
                    <p className="text-xs text-muted-foreground">
                      {world.ownerName}&apos;s world
                    </p>
                    {world.description && (
                      <CardDescription className="line-clamp-2">
                        {world.description}
                      </CardDescription>
                    )}
                  </CardHeader>
                </Card>
              </Link>
            ))}
          </div>
        </section>
      )}
    </PageContainer>
  );
}

function ReadOnlyBadge() {
  return (
    <span className="inline-flex shrink-0 items-center gap-1 rounded-full border px-2 py-0.5 text-xs font-medium text-muted-foreground">
      <Lock aria-hidden className="size-3" />
      Read-only
    </span>
  );
}
