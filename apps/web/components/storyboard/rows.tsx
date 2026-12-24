"use client";

import { referenceWords } from "@/lib/article-outline";
import { useEffect, useState } from "react";
import Link from "next/link";
import type { Plotline, Work } from "@loreum/types";
import { BookOpen, ChevronRight, Milestone } from "lucide-react";
import { api, ApiError } from "@/lib/api";
import { formatWords } from "@/lib/storyboard";
import { useWorldReadOnly } from "@/lib/project-context";
import { useStoryboardNotices } from "./storyboard-notices";
import { countParts, WorkFormatIcon } from "./work-format";

export type WorkListItem = Work & {
  _count: { chapters: number };
  wordCount?: number;
};
export type PlotlineListItem = Plotline & { _count?: { plotPoints: number } };

const WORK_STATUS_LABEL: Record<string, string> = {
  concept: "Concept",
  outlining: "Outlining",
  drafting: "Drafting",
  revision: "Revision",
  complete: "Complete",
};

const plural = (n: number, one: string, many: string) =>
  `${n} ${n === 1 ? one : many}`;

/**
 * Loads a project's works and plotlines for the storyboard list pages, with
 * an error message and a retry when the request fails. Loads them again after
 * an undo offered on a storyboard page.
 */
export function useStoryboardLists(projectSlug: string) {
  const [works, setWorks] = useState<WorkListItem[]>([]);
  const [plotlines, setPlotlines] = useState<PlotlineListItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);
  const { undone } = useStoryboardNotices();

  useEffect(() => {
    let stale = false;
    Promise.all([
      api<WorkListItem[]>(`/projects/${projectSlug}/storyboard/works`),
      api<PlotlineListItem[]>(`/projects/${projectSlug}/storyboard/plotlines`),
    ])
      .then(([w, p]) => {
        if (stale) return;
        setWorks(w);
        setPlotlines(p);
        setError(null);
      })
      .catch((err: unknown) => {
        if (stale) return;
        setError(
          err instanceof ApiError
            ? err.message
            : "Couldn't load the storyboard",
        );
      })
      .finally(() => !stale && setLoading(false));
    return () => {
      stale = true;
    };
  }, [projectSlug, attempt, undone]);

  return {
    works,
    setWorks,
    plotlines,
    setPlotlines,
    loading,
    error,
    retry: () => {
      setLoading(true);
      setAttempt((n) => n + 1);
    },
  };
}

function Row({
  href,
  icon,
  title,
  summary,
  facts,
}: {
  href: string;
  icon: React.ReactNode;
  title: string;
  summary: string | null;
  facts: string[];
}) {
  return (
    <li>
      <Link
        href={href}
        className="group flex items-center gap-4 px-4 py-3 transition-colors hover:bg-muted/50"
      >
        {icon}
        <div className="min-w-0 flex-1">
          <p className="font-medium">{title}</p>
          {summary && (
            // The whole row is a link, so references read as their words.
            <p className="truncate text-sm text-muted-foreground">
              {referenceWords(summary)}
            </p>
          )}
        </div>
        <ul className="hidden shrink-0 gap-1.5 md:flex">
          {facts.map((fact) => (
            <li
              key={fact}
              className="rounded-md border px-2 py-0.5 font-mono text-xs text-muted-foreground"
            >
              {fact}
            </li>
          ))}
        </ul>
        <ChevronRight
          aria-hidden
          className="size-4 shrink-0 text-muted-foreground opacity-0 transition-opacity group-hover:opacity-100"
        />
      </Link>
    </li>
  );
}

export function WorkRows({
  projectSlug,
  works,
}: {
  projectSlug: string;
  works: WorkListItem[];
}) {
  return (
    <ul className="divide-y rounded-xl border">
      {works.map((work) => (
        <Row
          key={work.id}
          href={`/projects/${projectSlug}/storyboard/works/${work.slug}`}
          icon={
            <WorkFormatIcon
              format={work.format}
              className="size-4 shrink-0 text-muted-foreground"
            />
          }
          title={work.title}
          summary={work.synopsis}
          facts={[
            WORK_STATUS_LABEL[work.status] ?? work.status,
            countParts(work.format, work._count?.chapters ?? 0),
            formatWords(work.wordCount ?? 0),
          ]}
        />
      ))}
    </ul>
  );
}

export function PlotlineRows({
  projectSlug,
  plotlines,
}: {
  projectSlug: string;
  plotlines: PlotlineListItem[];
}) {
  return (
    <ul className="divide-y rounded-xl border">
      {plotlines.map((plotline) => (
        <Row
          key={plotline.id}
          href={`/projects/${projectSlug}/storyboard/plotlines/${plotline.slug}`}
          icon={
            <Milestone
              aria-hidden
              className="size-4 shrink-0 text-muted-foreground"
            />
          }
          title={plotline.name}
          summary={plotline.description}
          facts={[
            plural(
              plotline._count?.plotPoints ?? 0,
              "plot point",
              "plot points",
            ),
          ]}
        />
      ))}
    </ul>
  );
}

export function EmptyList({
  icon: Icon,
  title,
  hint,
  action,
}: {
  icon: typeof BookOpen;
  title: string;
  /** How to start the list; shown with the action only in a writable world. */
  hint: string;
  action?: React.ReactNode;
}) {
  const readOnly = useWorldReadOnly();
  return (
    <div className="flex flex-col items-center justify-center rounded-xl border border-dashed py-14 text-center">
      <Icon aria-hidden className="mb-4 size-9 text-muted-foreground" />
      <p className="mb-1 font-medium">{title}</p>
      {!readOnly && (
        <>
          <p className="mb-5 text-sm text-muted-foreground">{hint}</p>
          {action}
        </>
      )}
    </div>
  );
}
