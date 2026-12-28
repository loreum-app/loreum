"use client";

import { useEffect, useRef, useState } from "react";
import type {
  TranslationReview,
  TranslationReviewList,
  TranslationReviewRow,
} from "@loreum/types";
import { Button } from "@loreum/ui/button";
import { Checkbox } from "@loreum/ui/checkbox";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@loreum/ui/dialog";
import { ApiError } from "@/lib/api";
import { failureMessage } from "@/lib/quests/api";
import { counted } from "@/lib/quests/list";
import {
  languageName,
  reviewTranslations,
  saveTranslations,
} from "@/lib/quests/script-sheets";

/** Shows what saving an uploaded translation sheet does, then saves it. */
export function TranslationReviewDialog({
  projectSlug,
  file,
  onClose,
  onSaved,
}: {
  projectSlug: string;
  file: File;
  onClose: () => void;
  onSaved: (saved: number, language: string) => void;
}) {
  const [review, setReview] = useState<TranslationReview | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [mismatched, setMismatched] = useState(false);
  const [saving, setSaving] = useState(false);
  const [attempt, setAttempt] = useState(0);
  // Set at once, so a second click can't save twice.
  const inFlight = useRef(false);

  useEffect(() => {
    const closed = new AbortController();
    reviewTranslations(projectSlug, file, closed.signal).then(
      (result) => !closed.signal.aborted && setReview(result),
      (failure: unknown) => {
        if (closed.signal.aborted) return;
        setError(
          failure instanceof ApiError && failure.status === 413
            ? "Couldn't read the sheet. It is larger than 10 MB."
            : failureMessage(failure, "read the sheet"),
        );
      },
    );
    // The API reads one file of a person at a time, so an upload that nobody
    // waits for has to stop.
    return () => closed.abort();
  }, [projectSlug, file, attempt]);

  const toSave = review
    ? review.added.count +
      review.changed.count +
      review.outOfDate.count +
      (mismatched ? review.mismatched.count : 0)
    : 0;

  const save = async () => {
    if (!review || inFlight.current) return;
    inFlight.current = true;
    setSaving(true);
    setError(null);
    try {
      const { saved } = await saveTranslations(projectSlug, file, {
        version: review.version,
        mismatched,
      });
      onSaved(saved, review.language);
    } catch (failure) {
      if (failure instanceof ApiError && failure.status === 409) {
        setError(
          "The story changed since you opened this, so the sheet was checked again. Look at it once more, then save.",
        );
        setReview(null);
        setAttempt((count) => count + 1);
      } else {
        setError(failureMessage(failure, "save the translations"));
      }
      setSaving(false);
      inFlight.current = false;
    }
  };

  return (
    <Dialog open onOpenChange={(open) => !open && !saving && onClose()}>
      <DialogContent showCloseButton={false} className="sm:max-w-3xl">
        <DialogHeader>
          <DialogTitle>
            {review
              ? `Review the ${languageName(review.language)} translations`
              : "Review the translations"}
          </DialogTitle>
          <DialogDescription className="break-words">
            {file.name}
          </DialogDescription>
        </DialogHeader>
        {review ? (
          <ReviewLists
            review={review}
            mismatched={mismatched}
            onMismatchedChange={setMismatched}
          />
        ) : (
          !error && <p role="status">Checking the sheet...</p>
        )}
        {error && (
          <p role="alert" className="text-sm break-words text-destructive">
            {error}
          </p>
        )}
        <DialogFooter>
          <Button variant="outline" onClick={onClose} disabled={saving}>
            {review && toSave === 0 ? "Close" : "Cancel"}
          </Button>
          {review && (
            <Button
              onClick={() => void save()}
              disabled={saving || toSave === 0}
            >
              {saving ? "Saving..." : `Save ${counted(toSave, "translation")}`}
            </Button>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function ReviewLists({
  review,
  mismatched,
  onMismatchedChange,
}: {
  review: TranslationReview;
  mismatched: boolean;
  onMismatchedChange: (include: boolean) => void;
}) {
  const { unknown, unchanged, empty, superseded } = review;
  const others = [
    ...(unchanged ? [`${counted(unchanged, "row")} already saved`] : []),
    ...(superseded
      ? [
          `${counted(superseded, "row")} from an older sheet than the saved translation`,
        ]
      : []),
    ...(empty ? [`${counted(empty, "row")} without a translation`] : []),
  ];
  return (
    <div
      // Scrolls, so the keyboard needs to reach it.
      tabIndex={0}
      role="region"
      aria-label="What the sheet holds"
      className="max-h-[58vh] space-y-6 overflow-y-auto pr-1 outline-none focus-visible:ring-2 focus-visible:ring-ring/50"
    >
      <Group
        title="Check these"
        hint="Variables, tags, or formatting marks differ from the original, so the game may show them wrong."
        list={review.mismatched}
      >
        <label className="mt-2 flex w-fit cursor-pointer items-center gap-2">
          <Checkbox checked={mismatched} onCheckedChange={onMismatchedChange} />
          Save these too
        </label>
      </Group>
      <Group
        title="Out of date"
        hint="The original changed after the sheet was made. These are saved, and show as out of date until they are translated again."
        list={review.outOfDate}
      />
      {unknown.count > 0 && (
        <section aria-label="Not found">
          <h3 className="text-sm font-semibold">Not found: {unknown.count}</h3>
          <p className="mt-0.5 text-muted-foreground">
            No text has these ids. The line may have been deleted, or the sheet
            may be from another world. They aren&apos;t saved.
          </p>
          <p className="mt-2 break-all">
            {unknown.rows.map(({ row, id }) => `row ${row} (${id})`).join(", ")}
            {unknown.count > unknown.rows.length &&
              `, and ${unknown.count - unknown.rows.length} more`}
          </p>
        </section>
      )}
      <Group title="New" list={review.added} />
      <Group title="Changed" list={review.changed} />
      {others.length > 0 && (
        <p className="text-muted-foreground">
          Nothing happens to {new Intl.ListFormat("en").format(others)}.
        </p>
      )}
    </div>
  );
}

function Group({
  title,
  hint,
  list,
  children,
}: {
  title: string;
  hint?: string;
  list: TranslationReviewList;
  children?: React.ReactNode;
}) {
  if (list.count === 0) return null;
  return (
    <section aria-label={title}>
      <h3 className="text-sm font-semibold">
        {title}: {list.count}
      </h3>
      {hint && <p className="mt-0.5 text-muted-foreground">{hint}</p>}
      {children}
      <ul className="mt-2 divide-y rounded-lg border">
        {list.rows.map((row) => (
          <ReviewRow key={row.row} row={row} />
        ))}
      </ul>
      {list.count > list.rows.length && (
        <p className="mt-2 text-muted-foreground">
          And {list.count - list.rows.length} more.
        </p>
      )}
    </section>
  );
}

function ReviewRow({ row }: { row: TranslationReviewRow }) {
  const { missing, extra } = row;
  return (
    <li className="space-y-1.5 px-3 py-2.5">
      <p className="text-[13px] text-muted-foreground">
        Row {row.row}, {row.place}
      </p>
      <div className="grid gap-x-6 gap-y-1.5 sm:grid-cols-2">
        <div className="min-w-0 break-words whitespace-pre-wrap">
          <p>{row.original}</p>
          {row.current !== null && (
            <p className="mt-1 text-muted-foreground">Now: {row.current}</p>
          )}
        </div>
        <div className="min-w-0 break-words whitespace-pre-wrap">
          <p dir="auto">{row.translation}</p>
          {row.previous !== null && row.previous !== row.translation && (
            <p dir="auto" className="mt-1 text-muted-foreground line-through">
              {row.previous}
            </p>
          )}
        </div>
      </div>
      {missing.length > 0 && <p>Missing: {missing.join(" ")}</p>}
      {extra.length > 0 && <p>Not in the original: {extra.join(" ")}</p>}
    </li>
  );
}
