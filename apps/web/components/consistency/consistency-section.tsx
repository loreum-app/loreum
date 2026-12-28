"use client";

import { useCallback, useEffect, useState } from "react";
import type { WorldCheckResult } from "@loreum/types";
import { CircleCheck } from "lucide-react";
import { Button } from "@loreum/ui/button";
import { SignalDot } from "@/components/signal-panel";
import { api } from "@/lib/api";
import { requestProblem } from "@/lib/consistency/report";
import { useMembership } from "@/lib/membership-context";
import { useProject, useWorldReadOnly } from "@/lib/project-context";
import { ProblemReport } from "./problem-report";

const counted = (count: number, one: string, many: string) =>
  `${count.toLocaleString("en-US")} ${count === 1 ? one : many}`;

/** What doesn't fit together in a world, for its authors. */
export function ConsistencySection() {
  const { project } = useProject();
  const membership = useMembership();
  if (membership?.role === "PLAYER") {
    return (
      <p className="py-24 text-center text-muted-foreground">
        Only authors can check this world.
      </p>
    );
  }
  return <Report key={project.slug} projectSlug={project.slug} />;
}

function Report({ projectSlug }: { projectSlug: string }) {
  const readOnly = useWorldReadOnly();
  const path = `/projects/${projectSlug}/consistency`;
  const [result, setResult] = useState<WorldCheckResult | null>(null);
  const [checking, setChecking] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const check = useCallback(
    () =>
      api<WorldCheckResult>(path)
        .then(setResult, (err: unknown) =>
          setError(
            requestProblem(
              err,
              "Couldn't check the world. Check your connection and try again.",
            ),
          ),
        )
        .finally(() => setChecking(false)),
    [path],
  );
  useEffect(() => void check(), [check]);
  const checkAgain = () => {
    setChecking(true);
    setError(null);
    void check();
  };

  const dismiss = async (key: string, dismissed: boolean) => {
    setError(null);
    try {
      if (dismissed) {
        await api(`${path}/dismissals`, {
          method: "POST",
          body: JSON.stringify({ key }),
        });
      } else {
        await api(`${path}/dismissals/${encodeURIComponent(key)}`, {
          method: "DELETE",
        });
      }
    } catch (err) {
      setError(
        requestProblem(
          err,
          "Couldn't save. Check your connection and try again.",
        ),
      );
      return;
    }
    setResult(
      (current) =>
        current && {
          ...current,
          problems: current.problems.map((problem) =>
            problem.key === key ? { ...problem, dismissed } : problem,
          ),
        },
    );
  };

  const problems = result?.problems ?? [];
  const openCount = problems.filter(({ dismissed }) => !dismissed).length;

  return (
    <div className="mx-auto max-w-6xl px-4 py-8 sm:px-6 sm:py-10">
      <header className="flex flex-col gap-5 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <p className="eyebrow flex items-center gap-2.5 text-muted-foreground">
            <SignalDot />
            World
          </p>
          <h1 className="mt-3 text-[clamp(1.9rem,3.4vw,2.6rem)] leading-[1.08] tracking-[-0.035em]">
            Consistency
          </h1>
          <p className="mt-1.5 text-muted-foreground">
            Finds dates, names, relationships, and links that don&apos;t fit
            together. It changes nothing.
          </p>
        </div>
        <Button variant="outline" disabled={checking} onClick={checkAgain}>
          {checking ? "Checking..." : "Check again"}
        </Button>
      </header>
      <div className="mt-7 space-y-8">
        {error && (
          <p role="alert" className="text-sm text-destructive">
            {error}
          </p>
        )}
        {result && (
          <>
            {result.cutShort && (
              <p
                role="note"
                className="rounded-xl border bg-muted/50 px-4 py-3 text-sm"
              >
                There are more problems than this list holds. Fix some of these
                and check again.
              </p>
            )}
            {result.unchecked.includes("names-hidden") && (
              <p
                role="note"
                className="rounded-xl border bg-muted/50 px-4 py-3 text-sm"
              >
                Loreum couldn&apos;t look for events that name something hidden,
                because other searches are running. Check again in a moment.
              </p>
            )}
            <p role="status" className="flex items-center gap-2 text-sm">
              {openCount === 0 && (
                <CircleCheck
                  aria-hidden
                  className="size-4 text-muted-foreground"
                />
              )}
              {openCount === 0 ? "No problems found in" : "Checked"} the dates,
              names, and links of{" "}
              {counted(result.entityCount, "entity", "entities")} and{" "}
              {counted(result.eventCount, "event", "events")}.
            </p>
          </>
        )}
        <ProblemReport
          projectSlug={projectSlug}
          problems={problems}
          onDismiss={readOnly ? null : dismiss}
        />
      </div>
    </div>
  );
}
