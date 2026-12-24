"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import {
  WORK_FORMAT_RULES,
  type Backlink,
  type ReferenceSource,
  type ReferenceTargetModel,
} from "@loreum/types";
import { WorkspaceSection } from "@/components/workspace/section";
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
  infobox: "Infobox",
  card: "Card",
  line: "Line",
};

const MODEL_LABEL: Record<string, string> = {
  Entity: "Entity",
  LoreArticle: "Lore",
  TimelineEvent: "Event",
  Plotline: "Plotline",
  PlotPoint: "Plot point",
  Work: "Work",
  Scene: "Scene",
  Quest: "Quest",
  Conversation: "Conversation",
};

/** What a source is; a work's format names its chapters. */
function sourceLabel({ model, parent }: ReferenceSource): string {
  if (model === "Chapter") {
    return WORK_FORMAT_RULES[parent?.format ?? "NOVEL"].part;
  }
  return MODEL_LABEL[model] ?? model;
}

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
                    {/* One of several texts is indexed as "card.<id>". */}
                    {FIELD_LABEL[mention.field.split(".")[0]!] ?? mention.field}
                    :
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
