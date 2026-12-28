"use client";

import { useState } from "react";
import { Button } from "@loreum/ui/button";
import { SignalPanel } from "@/components/signal-panel";
import {
  BoundField,
  boundsProblem,
  OPEN,
  usePeriodTimeline,
  type BoundDraft,
} from "@/components/workspace/period-bound-field";
import { sameValues } from "@/lib/drafts";
import { api, ApiError } from "@/lib/api";
import type { Project, PlayersNow, SetPlayersNowRequest } from "@loreum/types";
import { useProject } from "@/lib/project-context";

function savedPoint(project: Project & PlayersNow): BoundDraft {
  if (project.playersNowEventId) {
    return { kind: "event", eventId: project.playersNowEventId };
  }
  if (project.playersNowDate == null && project.playersNowValue == null) {
    return OPEN;
  }
  return {
    kind: "date",
    date: project.playersNowDate ?? "",
    dateValue:
      project.playersNowValue == null ? "" : String(project.playersNowValue),
    ...(project.playersNowWritten && { written: project.playersNowWritten }),
  };
}

/** Set to an event that an older release deleted, so no later reveal starts. */
function lostItsEvent(project: Project & PlayersNow): boolean {
  return Boolean(project.playersNowSet) && savedPoint(project).kind === "open";
}

/** The project's fields for a point that was just saved. */
function pointFields(point: BoundDraft): Required<PlayersNow> {
  const isDate = point.kind === "date";
  return {
    playersNowSet: point.kind !== "open",
    playersNowEventId: point.kind === "event" ? point.eventId : null,
    playersNowDate: (isDate && point.date) || null,
    playersNowValue: isDate && point.dateValue ? Number(point.dateValue) : null,
    playersNowWritten: (isDate && point.written) || null,
  };
}

/**
 * The point as PATCH players-now takes it, or null while it isn't complete.
 * A custom calendar's date is its number, written as text, or in one with
 * months what the author wrote.
 */
function pointRequest(
  point: BoundDraft,
  customCalendar: boolean,
): SetPlayersNowRequest | null {
  switch (point.kind) {
    case "open":
      return { eventId: null };
    case "event":
      return point.eventId ? { eventId: point.eventId } : null;
    case "date": {
      const date = (customCalendar ? point.dateValue : point.date).trim();
      if (point.problem) return null;
      if (point.written) return { dateWritten: point.written };
      return date ? { date } : null;
    }
  }
}

/**
 * How far the players have got in the story: an event, a date, or not set.
 * Choosing an event or clearing the point saves at once. A date is saved with
 * its button, because half a typed year is a date too.
 */
export function PlayersPresent({ canChange }: { canChange: boolean }) {
  const { project, setProject } = useProject();
  const { events, calendar, loadError } = usePeriodTimeline(project.slug);
  const [point, setPoint] = useState<BoundDraft>(() => savedPoint(project));
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const customCalendar = calendar?.mode === "custom";

  const save = async (chosen: BoundDraft) => {
    const request = pointRequest(chosen, customCalendar);
    if (!request) return;
    setSaving(true);
    setError(null);
    try {
      await api<unknown>(`/projects/${project.slug}/players-now`, {
        method: "PATCH",
        body: JSON.stringify(request),
      });
      setProject((current) => ({ ...current, ...pointFields(chosen) }));
    } catch (err) {
      setError(
        err instanceof ApiError
          ? `Couldn't save the players' present: ${err.message}`
          : "Couldn't save the players' present. Check your connection.",
      );
    } finally {
      setSaving(false);
    }
  };

  const request = pointRequest(point, customCalendar);
  // An unchanged date is not sent, so a plain number stays a plain number.
  const unchanged = sameValues(point, savedPoint(project));
  return (
    <SignalPanel label="Players' present">
      <div className="space-y-3 p-4">
        <p className="text-sm text-muted-foreground">
          Reveals set for later start when the players&apos; present passes
          them.
        </p>
        <fieldset disabled={!canChange || saving} className="space-y-2">
          <legend className="sr-only">Players&apos; present</legend>
          <div className="flex flex-wrap items-end gap-2">
            <div className="min-w-0 flex-[1_1_18rem]">
              <BoundField
                id="players-present"
                label="The players have reached"
                openLabel="Not set"
                bound={point}
                events={events}
                calendar={calendar}
                onChange={(next) => {
                  setPoint(next);
                  setError(null);
                  if (next.kind !== "date") void save(next);
                }}
              />
            </div>
            {point.kind === "date" && (
              <Button
                type="button"
                variant="outline"
                disabled={
                  !request || unchanged || boundsProblem([point]) !== null
                }
                onClick={() => void save(point)}
              >
                Set date
              </Button>
            )}
          </div>
        </fieldset>
        {lostItsEvent(project) && (
          <div role="status" className="space-y-1.5 text-sm">
            <p>
              The event the players had reached was deleted. Reveals set for
              later stay hidden until you choose another event or clear this. If
              you clear it, they start right away.
            </p>
            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled={!canChange || saving}
              onClick={() => void save(OPEN)}
            >
              Clear the players&apos; present
            </Button>
          </div>
        )}
        {loadError && (
          <p role="alert" className="text-sm text-destructive">
            {loadError}
          </p>
        )}
        {error && (
          <div role="alert" className="space-y-1.5 text-sm text-destructive">
            <p>{error}</p>
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => void save(point)}
            >
              Try again
            </Button>
          </div>
        )}
      </div>
    </SignalPanel>
  );
}
