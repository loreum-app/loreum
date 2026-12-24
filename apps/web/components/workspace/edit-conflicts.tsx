"use client";

import { useEffect, useState } from "react";
import type { HistoryEntry } from "@loreum/types";
import { Button } from "@loreum/ui/button";
import { useAuth } from "@/lib/auth-context";
import { fetchHistory } from "@/lib/history";
import { useLiveRecord, type LiveRecordAddress } from "@/lib/live/live-page";
import type { OpenConflict } from "@/lib/live/use-meanwhile";
import { cn } from "@/lib/utils";

/**
 * What someone else changed too, before a form's Save: both values, and which
 * to keep. Nothing is shown while there is nothing to decide.
 */
export function EditConflicts({
  conflicts,
  className,
}: {
  conflicts: OpenConflict[];
  className?: string;
}) {
  return conflicts.length > 0 ? (
    <Conflicts conflicts={conflicts} className={className} />
  ) : null;
}

function Conflicts({
  conflicts,
  className,
}: {
  conflicts: OpenConflict[];
  className?: string;
}) {
  const other = useLastEditor(useLiveRecord());
  return (
    <div
      className={cn(
        "rounded-lg border border-signal/60 bg-signal/10 p-3 text-sm",
        className,
      )}
    >
      <p role="alert">
        {other ?? "Someone else"} changed this too since you opened it. Choose
        what to keep, then save.
      </p>
      <ul className="mt-3 space-y-4">
        {conflicts.map(({ key, label, mine, theirs, ...choose }) => (
          <li key={key} role="group" aria-label={label}>
            <p className="font-medium">{label}</p>
            <div className="mt-1.5 grid gap-3 sm:grid-cols-2">
              <Choice
                title="Yours"
                text={mine}
                action="Keep yours"
                label={label}
                onChoose={choose.keepMine}
              />
              <Choice
                title={other ? `From ${other}` : "Theirs"}
                text={theirs}
                action="Use theirs"
                label={label}
                onChoose={choose.useTheirs}
              />
            </div>
          </li>
        ))}
      </ul>
    </div>
  );
}

function Choice({
  title,
  text,
  action,
  label,
  onChoose,
}: {
  title: string;
  text: string;
  action: string;
  label: string;
  onChoose: () => void;
}) {
  return (
    <div className="flex min-w-0 flex-col items-start gap-2">
      <p className="text-xs text-muted-foreground">{title}</p>
      <p
        // A long text scrolls here, by keyboard too.
        tabIndex={0}
        className="max-h-40 w-full flex-1 overflow-y-auto rounded-md border bg-background px-2 py-1.5 break-words whitespace-pre-wrap"
      >
        {text}
      </p>
      <Button
        type="button"
        size="sm"
        variant="outline"
        aria-label={`${action}: ${label}`}
        onClick={onChoose}
      >
        {action}
      </Button>
    </div>
  );
}

/**
 * The other person who last changed the record, or null while that isn't
 * known. A player's history leaves out everyone else.
 */
function useLastEditor(record: LiveRecordAddress | null): string | null {
  const userId = useAuth().user?.id;
  const [name, setName] = useState<string | null>(null);
  const { projectSlug, model, id } = record ?? {};
  useEffect(() => {
    if (!projectSlug || !model || !id) return;
    let stale = false;
    fetchHistory(projectSlug, {
      targetModel: model,
      targetId: id,
      limit: 20,
      offset: 0,
    })
      .then(({ entries }) => {
        if (!stale) setName(lastOther(entries, userId));
      })
      // The choice is the same without the name.
      .catch(() => {});
    return () => {
      stale = true;
    };
  }, [projectSlug, model, id, userId]);
  return name;
}

function lastOther(
  entries: HistoryEntry[],
  userId: string | undefined,
): string | null {
  for (const { contributors } of entries) {
    const other = [...contributors].reverse().find(({ id }) => id !== userId);
    if (other) return other.name;
  }
  return null;
}
