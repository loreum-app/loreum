"use client";

import { useCallback } from "react";
import type { HistoryEntry } from "@loreum/types";
import { fetchHistory } from "@/lib/history";
import { historyLinks } from "@/lib/history-links";
import { timeAgo } from "@/lib/relative-time";
import { useRequest } from "@/lib/use-request";
import { recordKind } from "@/components/history/history-entry";
import {
  CardFailure,
  DashboardCard,
  DashboardRow,
  RowSkeletons,
} from "./dashboard-card";

const SHOWN = 5;

/** An entry as the history words it: the record, then what happened to it. */
function wording(entry: HistoryEntry): { title: string; detail?: string } {
  if (entry.import) return { title: entry.summary };
  const kind = recordKind(entry);
  // The other summaries say the kind themselves: "Created character Mara".
  const detail =
    entry.operation === "UPDATE" && entry.record.name
      ? `${kind} · ${entry.summary}`
      : entry.summary;
  return {
    title: entry.record.name ?? kind,
    detail: entry.undoneByEntryId ? `${detail} (undone)` : detail,
  };
}

/** The last changes to the world, each leading to the record it changed. */
export function RecentChanges({ projectSlug }: { projectSlug: string }) {
  const load = useCallback(async () => {
    const { entries } = await fetchHistory(projectSlug, {
      limit: SHOWN,
      offset: 0,
    });
    const links = await historyLinks(projectSlug, entries);
    return entries.map((entry) => ({ entry, href: links.get(entry.id)! }));
  }, [projectSlug]);
  const {
    data: rows,
    error,
    retry,
  } = useRequest(load, "Couldn't load the history.", {
    refreshOnWriteTo: projectSlug,
  });

  return (
    <DashboardCard
      title="Recent changes"
      link={{ label: "Open history", href: `/projects/${projectSlug}/history` }}
    >
      {rows ? (
        rows.length > 0 ? (
          <ul className="mt-1.5 divide-y">
            {rows.map(({ entry, href }) => (
              <DashboardRow
                key={entry.id}
                href={href}
                {...wording(entry)}
                note={timeAgo(entry.lastChangedAt ?? entry.createdAt)}
              />
            ))}
          </ul>
        ) : (
          <p className="mt-3 text-sm text-muted-foreground">No changes yet.</p>
        )
      ) : error ? (
        <CardFailure message={error} onRetry={retry} />
      ) : (
        <RowSkeletons count={SHOWN} />
      )}
    </DashboardCard>
  );
}
