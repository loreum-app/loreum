"use client";

import { useCallback } from "react";
import { CircleCheck } from "lucide-react";
import type { ProjectSummaryAttention, WorldCheckResult } from "@loreum/types";
import { Skeleton } from "@loreum/ui/skeleton";
import { counted } from "@/components/references/unlinked/counted";
import { api } from "@/lib/api";
import { useRequest } from "@/lib/use-request";
import { DashboardCard, DashboardRow } from "./dashboard-card";

/**
 * What an author may want to look at. Each row leads to the page where it is
 * fixed, and a row with nothing to fix is left out. Unlinked names are the
 * exception: counting them takes the API seconds, so their row has no number.
 */
export function NeedsAttention({
  projectSlug,
  attention,
}: {
  projectSlug: string;
  /** Null while the world's figures couldn't load, which the page says itself. */
  attention: ProjectSummaryAttention | null;
}) {
  const base = `/projects/${projectSlug}`;
  const check = useRequest(
    useCallback(
      () =>
        api<WorldCheckResult>(`/projects/${projectSlug}/consistency`).then(
          ({ problems, cutShort }) => {
            const open = problems.filter(({ dismissed }) => !dismissed).length;
            // Dismissed problems come last, so a list that ends with one has
            // every open problem in it.
            return { open, more: cutShort && open === problems.length };
          },
        ),
      [projectSlug],
    ),
    "Couldn't check the world's consistency.",
  );

  // The check is refused while another one runs, or after many in a minute.
  // Its page is still the place to look then, so the row stays, uncounted.
  const unchecked = check.error !== null && check.data === null;
  const loading = check.data === null && !unchecked;
  const problems = check.data?.open ?? 0;
  const undescribed = attention?.charactersWithoutDescription ?? 0;
  const ungiven = attention?.questsWithoutGiver ?? 0;
  const allClear =
    attention !== null &&
    check.data !== null &&
    problems === 0 &&
    undescribed === 0 &&
    ungiven === 0;

  return (
    <DashboardCard title="Needs attention">
      {allClear && (
        <p className="mt-3 mb-1.5 flex items-center gap-2 text-sm text-muted-foreground">
          <CircleCheck aria-hidden className="size-4 shrink-0" />
          Nothing needs attention.
        </p>
      )}
      <ul className="mt-1.5 divide-y">
        {loading && (
          <li role="status" className="py-2.5">
            <span className="sr-only">Checking the world for problems</span>
            <Skeleton className="h-9" />
          </li>
        )}
        {(problems > 0 || unchecked) && (
          <DashboardRow
            href={`${base}/consistency`}
            title={
              unchecked
                ? "Consistency problems"
                : check.data?.more
                  ? `${problems}+ consistency problems`
                  : counted(problems, "consistency problem")
            }
            detail="Dates and facts that disagree"
            note="Review"
          />
        )}
        {undescribed > 0 && (
          <DashboardRow
            href={`${base}/entities/characters?missing=description`}
            title={`${counted(undescribed, "character")} without a description`}
            note="Show"
          />
        )}
        {ungiven > 0 && (
          <DashboardRow
            href={`${base}/quests?missing=giver`}
            title={`${counted(ungiven, "quest")} without a giver`}
            note="Show"
          />
        )}
        <DashboardRow
          href={`${base}/unlinked`}
          title="Unlinked names"
          detail="Names in your writing that could link to a record"
          note="Review"
        />
      </ul>
    </DashboardCard>
  );
}
