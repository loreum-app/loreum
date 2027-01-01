"use client";

import { useState } from "react";
import Link from "next/link";
import { Download, ExternalLink, FileUp, Globe, Users } from "lucide-react";
import type { Project, ProjectVisibility } from "@loreum/types";
import { buttonVariants } from "@loreum/ui/button";
import { VisibilitySelect } from "@/components/visibility-select";
import { api, ApiError } from "@/lib/api";
import { useMembership, useWorldAccess } from "@/lib/members";
import { useProject } from "@/lib/project-context";
import { useImportsAvailable } from "@/lib/use-imports-available";
import type { NewRecord } from "./create-record-dialog";
import { NewRecordMenu } from "./new-record-menu";

const actionClass = buttonVariants({ variant: "outline", size: "lg" });

/** The Dashboard's title, and what the signed-in person can do to the world. */
export function DashboardHeader({
  hasQuests,
  onNewRecord,
}: {
  hasQuests: boolean;
  onNewRecord: (record: NewRecord) => void;
}) {
  const { project, setProject } = useProject();
  const { isAdmin, canAuthor } = useWorldAccess();
  const canImport = useImportsAvailable();
  // The API hides the members routes while collaboration is off.
  const hasMembers = useMembership() !== null;
  const [error, setError] = useState<string | null>(null);
  const base = `/projects/${project.slug}`;

  const changeVisibility = async (visibility: ProjectVisibility) => {
    const previous = project.visibility;
    const show = (value: ProjectVisibility) =>
      setProject((current) => ({ ...current, visibility: value }));
    setError(null);
    show(visibility);
    try {
      await api<Project>(base, {
        method: "PATCH",
        body: JSON.stringify({ visibility }),
      });
    } catch (err) {
      show(previous);
      setError(
        err instanceof ApiError
          ? err.message
          : "Couldn't change who can see this world.",
      );
    }
  };

  return (
    <header>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h1>Dashboard</h1>
        <div className="flex flex-wrap items-center gap-2">
          <VisibilitySelect
            aria-label="Who can see this world"
            value={project.visibility}
            onChange={(value) => void changeVisibility(value)}
            className="w-28 data-[size=default]:h-9"
            disabled={!canAuthor || !isAdmin}
          />
          {project.visibility !== "PRIVATE" && (
            <Link href={`/worlds/${project.slug}`} className={actionClass}>
              <Globe />
              Public wiki
              <ExternalLink className="size-3.5 text-muted-foreground" />
            </Link>
          )}
          {canAuthor && canImport && (
            <Link
              href={`/import?world=${encodeURIComponent(project.slug)}`}
              className={actionClass}
            >
              <FileUp />
              Import files
            </Link>
          )}
          {isAdmin && (
            <Link href={`${base}/settings/export`} className={actionClass}>
              <Download />
              Export
            </Link>
          )}
          {isAdmin && canAuthor && hasMembers && (
            <Link href={`${base}/members?invite=1`} className={actionClass}>
              <Users />
              Invite
            </Link>
          )}
          {canAuthor && (
            <NewRecordMenu
              projectSlug={project.slug}
              hasQuests={hasQuests}
              onChoose={onNewRecord}
              onError={setError}
            />
          )}
        </div>
      </div>
      {error && (
        <p role="alert" className="mt-3 text-sm text-destructive">
          {error}
        </p>
      )}
    </header>
  );
}
