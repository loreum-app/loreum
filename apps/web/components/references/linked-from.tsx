"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import type { Backlink, ReferenceTargetModel } from "@loreum/types";
import { Card, CardContent, CardHeader, CardTitle } from "@loreum/ui/card";
import { Link2 } from "lucide-react";
import { api, ApiError } from "@/lib/api";
import { appHrefForSource } from "@/lib/references";

const FIELD_LABEL: Record<string, string> = {
  summary: "Summary",
  description: "Description",
  backstory: "Backstory",
  notes: "Notes",
  secrets: "Secrets",
  voiceNotes: "Voice notes",
  content: "Content",
  thematicStatement: "Thematic statement",
  synopsis: "Synopsis",
  styleNotes: "Style notes",
};

const MODEL_LABEL: Record<string, string> = {
  Entity: "Entity",
  LoreArticle: "Lore",
  TimelineEvent: "Event",
  Plotline: "Plotline",
  PlotPoint: "Plot point",
  Work: "Work",
  Chapter: "Chapter",
  Scene: "Scene",
};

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
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center gap-2 text-base">
          <Link2 className="size-4" />
          Linked from
        </CardTitle>
      </CardHeader>
      <CardContent>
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
                    {MODEL_LABEL[source.model] ?? source.model}
                    {source.parent ? ` in ${source.parent.title}` : ""}
                  </span>
                </div>
                {mentions.map((mention, i) => (
                  <p key={i} className="mt-1 text-sm text-muted-foreground">
                    <span className="mr-1.5 text-xs font-medium text-foreground/70">
                      {FIELD_LABEL[mention.field] ?? mention.field}:
                    </span>
                    {mention.snippet}
                  </p>
                ))}
              </li>
            ))}
          </ul>
        )}
      </CardContent>
    </Card>
  );
}
