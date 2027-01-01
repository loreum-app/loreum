"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import type { Backlink, ReferenceTargetModel } from "@loreum/types";
import { fieldLabel, sourceLabel } from "@/components/references/source-labels";
import { WorkspaceSection } from "@/components/workspace/section";
import { Link2 } from "lucide-react";
import { api, ApiError } from "@/lib/api";
import { appHrefForSource } from "@/lib/references";

/**
 * Records whose text links here with [[...]]. `reloadKey` refetches, e.g.
 * after a save renamed the record.
 */
export function LinkedFromSection({
  projectSlug,
  targetModel,
  targetId,
  reloadKey,
}: {
  projectSlug: string;
  targetModel: ReferenceTargetModel;
  targetId: string;
  reloadKey?: unknown;
}) {
  const [backlinks, setBacklinks] = useState<Backlink[] | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let stale = false;
    const qs = new URLSearchParams({ targetModel, targetId });
    api<Backlink[]>(`/projects/${projectSlug}/references/backlinks?${qs}`)
      .then((rows) => {
        if (stale) return;
        setBacklinks(rows);
        setError(null);
      })
      .catch((err: unknown) => {
        if (stale) return;
        setError(
          err instanceof ApiError ? err.message : "Couldn't load links.",
        );
      });
    return () => {
      stale = true;
    };
  }, [projectSlug, targetModel, targetId, reloadKey]);

  if (!error && (!backlinks || backlinks.length === 0)) return null;

  return (
    <WorkspaceSection title="Linked from" icon={Link2}>
      {error ? (
        <p role="alert" className="text-sm text-destructive">
          {error}
        </p>
      ) : (
        <ul className="divide-y">
          {backlinks!.map(({ source, mentions }) => (
            <li
              key={`${source.model}:${source.id}`}
              className="py-3 first:pt-0 last:pb-0"
            >
              <div className="flex items-baseline justify-between gap-3">
                <Link
                  href={appHrefForSource(projectSlug, source)}
                  className="font-medium hover:underline"
                >
                  {source.title}
                </Link>
                <span className="shrink-0 text-xs text-muted-foreground">
                  {sourceLabel(source)}
                  {source.parent ? ` in ${source.parent.title}` : ""}
                </span>
              </div>
              {mentions.map((mention, i) => (
                <p key={i} className="mt-1 text-sm text-muted-foreground">
                  <span className="mr-1.5 text-xs font-medium text-foreground/70">
                    {fieldLabel(mention.field)}:
                  </span>
                  {mention.snippet}
                </p>
              ))}
            </li>
          ))}
        </ul>
      )}
    </WorkspaceSection>
  );
}
