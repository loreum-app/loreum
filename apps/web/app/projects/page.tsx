"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useAuth } from "@/lib/auth-context";
import { api } from "@/lib/api";
import { rememberProjectThemes } from "@/lib/themes/runtime";
import type {
  BillingSummary,
  Project,
  WorldTemplateSummary,
} from "@loreum/types";
import { Button } from "@loreum/ui/button";
import { Card, CardDescription, CardHeader, CardTitle } from "@loreum/ui/card";
import { CreateProjectDialog } from "@/components/dialogs/create-project-dialog";
import { OverLimitBanner } from "@/components/billing/plan-limit-banners";
import { Plus, FolderOpen, Lock, TriangleAlert } from "lucide-react";

export default function ProjectsPage() {
  const { user, loading: authLoading } = useAuth();
  const router = useRouter();
  const [projects, setProjects] = useState<Project[]>([]);
  const [billing, setBilling] = useState<BillingSummary | null>(null);
  const [templates, setTemplates] = useState<WorldTemplateSummary[]>([]);
  const [loading, setLoading] = useState(true);
  const [dialogOpen, setDialogOpen] = useState(false);

  useEffect(() => {
    if (authLoading) return;
    if (!user) {
      router.push("/auth/signin");
      return;
    }

    Promise.all([
      api<Project[]>("/projects").catch(() => [] as Project[]),
      // The notice is informational; if the summary fails, show nothing.
      api<BillingSummary>("/billing/me").catch(() => null),
      // Without templates the dialog still creates blank worlds.
      api<WorldTemplateSummary[]>("/templates").catch(
        () => [] as WorldTemplateSummary[],
      ),
    ])
      .then(([projectList, summary, templateList]) => {
        setTemplates(templateList);
        setProjects(projectList);
        // So opening a project from the list paints in its theme at once.
        rememberProjectThemes(
          projectList.map(({ slug, theme }) => ({ slug, theme })),
        );
        setBilling(summary);
      })
      .finally(() => setLoading(false));
  }, [user, authLoading, router]);

  // Number of projects the Free plan will allow once billing is enabled, or
  // null when there is nothing to warn about.
  const pendingFreeLimit =
    billing !== null &&
    !billing.billingEnabled &&
    billing.plan === "FREE" &&
    projects.length > 0
      ? billing.planLimits.maxProjects
      : null;

  // A new world opens in its workspace, ready to build.
  const handleCreated = (project: Project) => {
    setProjects((prev) => [project, ...prev]);
    setDialogOpen(false);
    router.push(`/projects/${project.slug}`);
  };

  if (authLoading || loading) {
    return (
      <div className="flex items-center justify-center py-24">
        <p className="text-muted-foreground">Loading...</p>
      </div>
    );
  }

  return (
    <div className="mx-auto max-w-5xl px-4 py-10">
      <div className="mb-8 flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h1>Worlds</h1>
          <p className="text-sm text-muted-foreground">Your worlds</p>
        </div>
        <Button onClick={() => setDialogOpen(true)}>
          <Plus className="mr-1 h-4 w-4" />
          New world
        </Button>
      </div>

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

      {projects.length === 0 ? (
        <div className="flex flex-col items-center justify-center rounded-lg border border-dashed py-16">
          <FolderOpen className="mb-4 h-10 w-10 text-muted-foreground" />
          <p className="mb-2 text-lg font-medium">No worlds yet</p>
          <p className="mb-6 text-sm text-muted-foreground">
            Create your first world to get started
          </p>
          <Button onClick={() => setDialogOpen(true)}>
            <Plus className="mr-1 h-4 w-4" />
            New world
          </Button>
        </div>
      ) : (
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {projects.map((project) => (
            <Link key={project.id} href={`/projects/${project.slug}`}>
              <Card className="transition-colors hover:border-foreground/20">
                <CardHeader>
                  <div className="flex items-start justify-between gap-3">
                    <CardTitle className="text-base">{project.name}</CardTitle>
                    {/* The API refuses writes to it; the workspace explains why. */}
                    {project.readOnlySince && (
                      <span className="inline-flex shrink-0 items-center gap-1 rounded-full border px-2 py-0.5 text-xs font-medium text-muted-foreground">
                        <Lock aria-hidden className="size-3" />
                        Read-only
                      </span>
                    )}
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

      <CreateProjectDialog
        open={dialogOpen}
        onOpenChange={setDialogOpen}
        onCreated={handleCreated}
        templates={templates}
      />
    </div>
  );
}
