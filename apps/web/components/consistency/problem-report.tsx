"use client";

import { useState } from "react";
import Link from "next/link";
import { ChevronRight, CircleAlert, CircleHelp } from "lucide-react";
import type { WorldProblem } from "@loreum/types";
import { Button } from "@loreum/ui/button";
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from "@loreum/ui/collapsible";
import { PROBLEM_KINDS } from "@/lib/consistency/report";
import { appHrefForSource } from "@/lib/references";

interface ReportProps {
  projectSlug: string;
  problems: readonly WorldProblem[];
  /** Dismisses a problem or shows it again. Null where nobody may. */
  onDismiss: ((key: string, dismissed: boolean) => Promise<void>) | null;
}

const LINK =
  "break-words text-link underline underline-offset-2 hover:text-foreground";

function ProblemRow({
  projectSlug,
  problem,
  onDismiss,
}: Omit<ReportProps, "problems"> & { problem: WorldProblem }) {
  const [saving, setSaving] = useState(false);
  const { key, message, records, dismissed } = problem;
  const change = async () => {
    setSaving(true);
    try {
      await onDismiss?.(key, !dismissed);
    } finally {
      setSaving(false);
    }
  };
  return (
    <li className="flex flex-col gap-3 px-[18px] py-3.5 text-sm sm:flex-row sm:items-start sm:justify-between sm:gap-6">
      <div className="min-w-0 flex-1 space-y-2.5">
        <p className="break-words">{message}</p>
        {records.length > 0 && (
          <p className="flex flex-wrap gap-x-4 gap-y-1 text-[13px]">
            {records.map((record) => (
              <Link
                key={`${record.model}:${record.id}`}
                href={appHrefForSource(projectSlug, record)}
                className={LINK}
              >
                {record.title}
              </Link>
            ))}
          </p>
        )}
      </div>
      {onDismiss && (
        <Button
          variant="outline"
          size="sm"
          className="shrink-0 self-start"
          disabled={saving}
          aria-label={`${dismissed ? "Show again" : "Dismiss"}: ${message}`}
          onClick={() => void change()}
        >
          {dismissed ? "Show again" : "Dismiss"}
        </Button>
      )}
    </li>
  );
}

function ProblemList({ problems, ...rest }: ReportProps) {
  return (
    <ul className="divide-y overflow-hidden rounded-xl border bg-card">
      {problems.map((problem) => (
        <ProblemRow key={problem.key} problem={problem} {...rest} />
      ))}
    </ul>
  );
}

function ProblemGroup({
  title,
  hint,
  icon: Icon,
  problems,
  ...rest
}: ReportProps & { title: string; hint: string; icon: typeof CircleAlert }) {
  if (problems.length === 0) return null;
  return (
    <section aria-label={title}>
      <h2 className="flex items-center gap-2 text-base">
        <Icon aria-hidden className="size-4 text-muted-foreground" />
        {title}{" "}
        <span className="font-sans text-[13px] font-normal tracking-normal text-muted-foreground">
          {problems.length}
        </span>
      </h2>
      <p className="mt-1 text-sm text-muted-foreground">{hint}</p>
      <div className="mt-4 space-y-5">
        {PROBLEM_KINDS.map(({ kind, label }) => {
          const ofKind = problems.filter((problem) => problem.kind === kind);
          if (ofKind.length === 0) return null;
          return (
            <div key={kind}>
              <h3 className="mb-2 font-sans text-[13px] font-medium tracking-normal">
                {label}
              </h3>
              <ProblemList problems={ofKind} {...rest} />
            </div>
          );
        })}
      </div>
    </section>
  );
}

/** Problems by how sure they are, then by kind, and the dismissed ones last. */
export function ProblemReport({ problems, ...rest }: ReportProps) {
  const open = problems.filter(({ dismissed }) => !dismissed);
  const dismissed = problems.filter((problem) => problem.dismissed);
  return (
    <div className="space-y-8">
      <ProblemGroup
        title="Problems"
        hint="These can't all be true as they are written."
        icon={CircleAlert}
        problems={open.filter(({ likely }) => likely)}
        {...rest}
      />
      <ProblemGroup
        title="Possible problems"
        hint="These may be what you intend."
        icon={CircleHelp}
        problems={open.filter(({ likely }) => !likely)}
        {...rest}
      />
      {dismissed.length > 0 && (
        <Collapsible className="group/dismissed">
          <CollapsibleTrigger className="flex items-center gap-1.5 text-sm text-muted-foreground hover:text-foreground">
            <ChevronRight
              aria-hidden
              className="size-3.5 transition-transform duration-200 group-data-open/dismissed:rotate-90"
            />
            Dismissed ({dismissed.length})
          </CollapsibleTrigger>
          <CollapsibleContent className="mt-3 space-y-3">
            <p className="text-sm text-muted-foreground">
              A dismissed problem comes back when what it is about changes.
            </p>
            <ProblemList problems={dismissed} {...rest} />
          </CollapsibleContent>
        </Collapsible>
      )}
    </div>
  );
}
