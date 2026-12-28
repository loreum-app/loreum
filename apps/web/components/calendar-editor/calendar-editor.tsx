"use client";

import { useState } from "react";
import type { CalendarReview } from "@loreum/types";
import { checkCalendar } from "@loreum/references";
import { Button } from "@loreum/ui/button";
import { RestoredDraftNote } from "@/components/restored-draft-note";
import { api, ApiError } from "@/lib/api";
import {
  calendarFromAnswers,
  currentMonths,
  dateChanges,
  realCalendar,
  removedParts,
  type CalendarDraft,
} from "@/lib/calendar-draft";
import {
  clearDraft,
  draftKey,
  readDraftOpened,
  restoreDraft,
  sameValues,
  useRestoredDraft,
  useStoredDraft,
} from "@/lib/drafts";
import { chartCalendar } from "@/lib/timeline-chart/calendar";
import { timelineMode, type TimelineConfig } from "@/lib/timeline-dates";
import { useUnsavedChangesGuard } from "@/lib/unsaved-changes";
import { CalendarPreview } from "./calendar-preview";
import {
  CalendarReviewDialog,
  isRefused,
  needsReading,
} from "./calendar-review-dialog";
import {
  MoonsSection,
  MovesSection,
  SeasonsSection,
  WeekSection,
  YearSection,
} from "./calendar-sections";
import { CalendarStart } from "./calendar-start";

/** What the review is for: the calendar as edited, or none. */
interface PendingReview {
  review: CalendarReview;
  isRemoval: boolean;
}

function reviewOf(err: unknown): CalendarReview | null {
  const body = err instanceof ApiError ? err.body : null;
  return typeof body === "object" && body !== null && "review" in body
    ? (body.review as CalendarReview)
    : null;
}

function problemOf(err: unknown): string {
  return err instanceof ApiError
    ? `Couldn't save the calendar: ${err.message}`
    : "Couldn't save the calendar. Check your connection and try again.";
}

const THEIRS_CHANGED =
  "Someone else changed this calendar while you were editing it. Discard your changes to see theirs.";

/**
 * Makes, changes, or removes a world's calendar. Nothing is saved until the
 * author has seen which dates change and who would see something new.
 */
export function CalendarEditor({
  projectId,
  projectSlug,
  config,
  onSaved,
}: {
  projectId: string;
  projectSlug: string;
  config: TimelineConfig;
  onSaved: (config: TimelineConfig) => void;
}) {
  const mode = timelineMode(config);
  const saved = config.timelineCalendar ?? null;
  const current = currentMonths(mode, saved);
  const savedDraft: CalendarDraft | null = saved && {
    calendar: saved,
    moves: {},
  };

  const storageKey = draftKey(projectId, "timeline-calendar");
  const [restored] = useState(() => {
    // A draft made from another calendar could give one id to two months.
    if (!sameValues(readDraftOpened(storageKey) ?? null, current)) {
      return undefined;
    }
    // A first calendar has nothing saved to compare its draft with, so the
    // real calendar gives its shape.
    return restoreDraft<CalendarDraft>(
      storageKey,
      savedDraft ?? realCalendar(),
      savedDraft ? sameValues : () => false,
    );
  });
  const [draft, setDraft] = useState(restored ?? savedDraft);
  // The last calendar without problems, which the preview and the date fields
  // use while a name or a number is half typed.
  const [valid, setValid] = useState(
    () =>
      (draft && checkCalendar(draft.calendar).calendar) ??
      saved ??
      (draft && realCalendar().calendar),
  );
  const [pending, setPending] = useState<PendingReview | null>(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // Set once someone else has saved another calendar than the one this draft
  // changes. Saving would then mix up their months and these.
  const [outdated, setOutdated] = useState(false);

  const dirty = draft !== null && !sameValues(draft, savedDraft);
  const reset = () => {
    clearDraft(storageKey);
    setDraft(savedDraft);
    setValid(saved);
    setError(null);
    setOutdated(false);
  };
  useStoredDraft(storageKey, draft, dirty, current);
  const [showRestored] = useRestoredDraft(dirty, restored !== undefined);
  const leave = useUnsavedChangesGuard(dirty, reset);

  const change = (next: CalendarDraft) => {
    setDraft(next);
    setError(null);
    const { calendar } = checkCalendar(next.calendar);
    if (calendar) setValid(calendar);
  };

  /** The request that saves the draft, or that removes the calendar. */
  const requestFor = (isRemoval: boolean) =>
    isRemoval
      ? { timelineCalendar: null }
      : {
          // The author never chooses this: months need a timeline of the
          // world's own.
          timelineMode: "custom",
          timelineCalendar: checkCalendar(draft!.calendar).calendar,
          dateChanges: dateChanges(current, draft!),
        };

  const put = async (isRemoval: boolean, digest: string | null) => {
    const updated = await api<TimelineConfig>(
      `/projects/${projectSlug}/timeline-config`,
      {
        method: "PUT",
        body: JSON.stringify({
          ...requestFor(isRemoval),
          ...(digest && { acceptedPreview: digest }),
        }),
      },
    );
    clearDraft(storageKey);
    setPending(null);
    const calendar = updated.timelineCalendar ?? null;
    setDraft(calendar && { calendar, moves: {} });
    setValid(calendar);
    onSaved(updated);
  };

  /** Shows what the change does first, unless it does nothing to any date. */
  const review = async (isRemoval: boolean) => {
    setSaving(true);
    setError(null);
    try {
      const now = await api<TimelineConfig>(
        `/projects/${projectSlug}/timeline-config`,
      );
      if (
        timelineMode(now) !== mode ||
        !sameValues(now.timelineCalendar ?? null, saved)
      ) {
        setOutdated(true);
        onSaved(now);
        return;
      }
      const found = await api<CalendarReview>(
        `/projects/${projectSlug}/timeline-config/calendar-preview`,
        { method: "POST", body: JSON.stringify(requestFor(isRemoval)) },
      );
      if (isRemoval || needsReading(found)) {
        setPending({ review: found, isRemoval });
      } else {
        await put(isRemoval, null);
      }
    } catch (err) {
      setError(problemOf(err));
    } finally {
      setSaving(false);
    }
  };

  const confirm = async () => {
    if (!pending) return;
    setSaving(true);
    setError(null);
    try {
      await put(pending.isRemoval, pending.review.digest);
    } catch (err) {
      const newer = reviewOf(err);
      if (newer) {
        setPending({ ...pending, review: newer });
        if (!isRefused(newer)) {
          setError("The world's dates have changed since. Please check again.");
        }
      } else {
        setError(problemOf(err));
      }
    } finally {
      setSaving(false);
    }
  };

  const dialog = (
    <CalendarReviewDialog
      review={pending?.review ?? null}
      isRemoval={pending?.isRemoval ?? false}
      saving={saving}
      error={error}
      onConfirm={() => void confirm()}
      onClose={() => {
        setPending(null);
        setError(null);
      }}
    />
  );

  if (!draft || !valid) {
    return (
      <>
        <CalendarStart
          onAnswer={(answers) => change(calendarFromAnswers(answers, current))}
          onUseReal={() => change(realCalendar())}
        />
        {error && (
          <p role="alert" className="mt-4 text-sm text-destructive">
            {error}
          </p>
        )}
        {dialog}
      </>
    );
  }

  const { problems } = checkCalendar(draft.calendar);
  const dates = chartCalendar({
    ...config,
    timelineMode: "custom",
    timelineCalendar: valid,
  });
  const setCalendar = (calendar: CalendarDraft["calendar"]) =>
    change({ ...draft, calendar });
  return (
    <div className="grid items-start gap-6 lg:grid-cols-[minmax(0,1fr)_22rem]">
      <div className="min-w-0 space-y-6">
        <YearSection draft={draft} onChange={change} />
        <MovesSection
          removed={removedParts(current, draft.calendar)}
          draft={draft}
          onChange={change}
        />
        <WeekSection
          calendar={draft.calendar}
          dates={dates}
          onChange={setCalendar}
        />
        <SeasonsSection calendar={draft.calendar} onChange={setCalendar} />
        <MoonsSection
          calendar={draft.calendar}
          dates={dates}
          onChange={setCalendar}
        />
      </div>
      <div className="min-w-0 lg:sticky lg:top-6">
        <CalendarPreview calendar={dates} year={openingYear(config)} />
      </div>
      <div className="sticky bottom-0 z-10 max-md:-bottom-4 space-y-3 border-t bg-background py-3 lg:col-span-2">
        {showRestored && <RestoredDraftNote />}
        {problems && (
          <ul role="status" className="space-y-0.5 text-sm text-destructive">
            {problems.slice(0, 3).map((problem) => (
              <li key={problem}>{problem}</li>
            ))}
          </ul>
        )}
        {outdated && (
          <p role="alert" className="text-sm text-destructive">
            {THEIRS_CHANGED}
          </p>
        )}
        {error && !pending && (
          <p role="alert" className="text-sm text-destructive">
            {error}
          </p>
        )}
        <div className="flex flex-wrap items-center gap-2">
          <Button
            disabled={!dirty || saving || outdated || problems !== null}
            onClick={() => void review(false)}
          >
            {saving ? "Checking dates..." : "Save calendar"}
          </Button>
          {dirty && (
            <Button
              variant="ghost"
              disabled={saving}
              onClick={() => leave(() => {})}
            >
              {saved ? "Discard changes" : "Start over"}
            </Button>
          )}
          {saved && !dirty && (
            <Button
              variant="ghost"
              className="ml-auto text-destructive"
              disabled={saving}
              onClick={() => void review(true)}
            >
              Remove calendar
            </Button>
          )}
        </div>
      </div>
      {dialog}
    </div>
  );
}

function openingYear({ timelineStart }: TimelineConfig): number {
  return timelineStart === null ? 1 : Math.floor(timelineStart);
}
