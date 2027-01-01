"use client";

import { useId, useState } from "react";
import { diffWords } from "diff";
import type { HistoryChange, HistoryEntry } from "@loreum/types";
import { Button } from "@loreum/ui/button";
import { History, RotateCcw, Undo2 } from "lucide-react";
import { cn } from "@/lib/utils";
import { useWorldReadOnly } from "@/lib/project-context";

/**
 * Who made a change, as the history shows it: the person, everyone who wrote
 * in a text while its automatic saves extended the entry, or for a change made
 * with an API key or AI connection, which one ("Ravi via Claude").
 * Entries from before people were recorded show what they always did.
 */
export function actorDisplay(entry: HistoryEntry): string {
  if (entry.contributors.length > 1) {
    return new Intl.ListFormat("en").format(
      entry.contributors.map(({ name }) => name),
    );
  }
  const person = entry.person?.name;
  if (entry.actorType === "user") return person ?? entry.actorLabel ?? "You";
  const credential =
    entry.actorLabel ??
    (entry.actorType === "api_key"
      ? "API key"
      : entry.actorType === "oauth_connection"
        ? "MCP client"
        : entry.actorType);
  return person ? `${person} via ${credential}` : credential;
}

export function formatHistoryDate(iso: string): string {
  return new Date(iso).toLocaleDateString(undefined, {
    month: "short",
    day: "numeric",
    year: "numeric",
    hour: "numeric",
    minute: "2-digit",
  });
}

/**
 * When an entry's change was made, with the time of the last save of an entry
 * that automatic saves extended: "Dec 1, 2026, 3:04 PM to 4:10 PM".
 */
export function entryTimes(entry: HistoryEntry): string {
  const made = formatHistoryDate(entry.createdAt);
  if (entry.lastChangedAt === null) return made;
  const last = formatHistoryDate(entry.lastChangedAt);
  if (last === made) return made;
  const sameDay =
    new Date(entry.createdAt).toDateString() ===
    new Date(entry.lastChangedAt).toDateString();
  return `${made} to ${
    sameDay
      ? new Date(entry.lastChangedAt).toLocaleTimeString(undefined, {
          hour: "numeric",
          minute: "2-digit",
        })
      : last
  }`;
}

/** The kind of record an entry is about, as a label: "Character". */
export function recordKind(entry: HistoryEntry): string {
  return entry.record.kind.charAt(0).toUpperCase() + entry.record.kind.slice(1);
}

/** "Character: Brother Ostin", or "Style guide" for records without a name. */
export function recordDisplay(entry: HistoryEntry): string {
  const kind = recordKind(entry);
  return entry.record.name ? `${kind}: ${entry.record.name}` : kind;
}

export function canUndo(entry: HistoryEntry): boolean {
  return (
    !entry.undoneByEntryId && entry.operation !== "UNDO" && entry.reversible
  );
}

/**
 * The changes worth listing under an entry's summary: none when the summary
 * already is the only change.
 */
function listedChanges(entry: HistoryEntry): HistoryChange[] {
  const [only] = entry.changes;
  if (entry.changes.length === 1 && only?.summary === entry.summary) return [];
  return entry.changes;
}

function hasDetail(change: HistoryChange): boolean {
  return change.kind === "text" || change.kind === "order";
}

/**
 * One history entry: its summary, the record it changed (when the list mixes
 * records), when and by whom, the individual changes, Undo, and Restore.
 */
export function HistoryEntryItem({
  entry,
  showRecord,
  onUndo,
  onRestore,
  onRestoreWorld,
  undoing = false,
}: {
  entry: HistoryEntry;
  /** Name the record, for lists that mix records. */
  showRecord: boolean;
  /**
   * Shown as an Undo button when the entry can be undone and the world
   * accepts writes.
   */
  onUndo?: () => void;
  /**
   * Shown as a Restore button when the entry has an older version of a text
   * and the world accepts writes.
   */
  onRestore?: () => void;
  /**
   * Shown as a button that starts a restore of the whole world to just before
   * this change, when the person may do that.
   */
  onRestoreWorld?: () => void;
  /** This page's own undo of the entry runs, which the list can't know yet. */
  undoing?: boolean;
}) {
  const readOnly = useWorldReadOnly();
  const isUndone = !!entry.undoneByEntryId;
  const isUndoing = undoing || entry.undoing;
  const listed = listedChanges(entry);
  const [only] = entry.changes;
  const summaryDetail =
    listed.length === 0 && only && hasDetail(only) ? only : null;

  return (
    <div className={cn("min-w-0", isUndone && "opacity-60")}>
      <div className="flex flex-wrap items-start justify-between gap-x-3 gap-y-1">
        <div className="min-w-0 grow basis-56">
          <p className="text-sm font-medium break-words">
            {entry.restore?.opens
              ? entry.restore.undoes
                ? `Undid the restore to ${formatHistoryDate(entry.restore.undoes)}`
                : `Restored the world to ${formatHistoryDate(entry.restore.at)}`
              : entry.summary}
            {(isUndone || isUndoing) && (
              <span className="ml-2 text-xs font-normal text-muted-foreground">
                {isUndone ? "(undone)" : "(being undone)"}
              </span>
            )}
          </p>
          <p className="mt-0.5 text-xs text-muted-foreground break-words">
            {showRecord && <>{recordDisplay(entry)} &middot; </>}
            {entryTimes(entry)} &middot; {actorDisplay(entry)}
          </p>
        </div>
        <div className="flex flex-wrap gap-1">
          {onRestore && !readOnly && entry.restorableTexts.length > 0 && (
            <Button size="sm" variant="ghost" onClick={onRestore}>
              <RotateCcw className="mr-1 size-3.5" />
              Restore
            </Button>
          )}
          {onUndo && !readOnly && canUndo(entry) && (
            <Button
              size="sm"
              variant="ghost"
              onClick={onUndo}
              disabled={isUndoing}
            >
              <Undo2 className="mr-1 size-3.5" />
              Undo
            </Button>
          )}
          <RestoreWorldButton entry={entry} onClick={onRestoreWorld} />
        </div>
      </div>
      {summaryDetail && <ChangeDetailToggle change={summaryDetail} />}
      {listed.length > 0 && <ChangeList changes={listed} />}
    </div>
  );
}

/** Starts a restore of the world to before an entry, for who may do that. */
export function RestoreWorldButton({
  entry,
  onClick,
}: {
  entry: HistoryEntry;
  onClick?: () => void;
}) {
  const readOnly = useWorldReadOnly();
  if (!onClick || readOnly || !entry.canRestoreBefore) return null;
  return (
    <Button size="sm" variant="ghost" onClick={onClick}>
      <History className="mr-1 size-3.5" />
      {entry.restore?.opens
        ? entry.restore.undoes
          ? "Restore again"
          : "Undo this restore"
        : "Restore world to before this"}
    </Button>
  );
}

/** Each change on its own line, long text and reorders with a toggle. */
export function ChangeList({ changes }: { changes: HistoryChange[] }) {
  return (
    <ul className="mt-2 space-y-1 border-l pl-3 text-sm">
      {changes.map((change, i) => (
        <li key={`${change.field}-${i}`} className="break-words">
          {change.summary}
          {hasDetail(change) && <ChangeDetailToggle change={change} />}
        </li>
      ))}
    </ul>
  );
}

function ChangeDetailToggle({ change }: { change: HistoryChange }) {
  const [open, setOpen] = useState(false);
  const panelId = useId();
  return (
    <div>
      <button
        type="button"
        className="text-xs text-muted-foreground underline-offset-2 hover:text-foreground hover:underline"
        aria-expanded={open}
        aria-controls={panelId}
        onClick={() => setOpen((o) => !o)}
      >
        {open ? "Hide changes" : "Show changes"}
      </button>
      {open && (
        <div id={panelId} className="mt-1.5">
          <ChangeDetail change={change} />
        </div>
      )}
    </div>
  );
}

function ChangeDetail({ change }: { change: HistoryChange }) {
  if (change.kind === "text") {
    return <TextDiff before={change.before ?? ""} after={change.after ?? ""} />;
  }
  if (change.kind === "order") {
    return (
      <div className="grid gap-3 text-xs sm:grid-cols-2">
        <OrderedNames title="Before" names={change.before} />
        <OrderedNames title="After" names={change.after} />
      </div>
    );
  }
  return null;
}

function OrderedNames({ title, names }: { title: string; names: string[] }) {
  return (
    <div className="rounded-md border p-2">
      <p className="mb-1 font-medium text-muted-foreground">{title}</p>
      <ol className="list-decimal space-y-0.5 pl-5">
        {names.map((name, i) => (
          <li key={i} className="break-words">
            {name}
          </li>
        ))}
      </ol>
    </div>
  );
}

/**
 * Old and new text as one passage: removed words struck through in red,
 * added words highlighted in green. Screen readers hear "removed" and "added"
 * around each change.
 */
export function TextDiff({ before, after }: { before: string; after: string }) {
  const parts = diffWords(before, after);
  return (
    <p className="max-h-80 overflow-y-auto whitespace-pre-wrap break-words rounded-md border bg-muted/30 p-2 text-xs leading-relaxed">
      {parts.map((part, i) =>
        part.removed ? (
          <del key={i} className="bg-diff-removed text-diff-removed-foreground">
            <span className="sr-only">removed: </span>
            {part.value}
          </del>
        ) : part.added ? (
          <ins
            key={i}
            className="bg-diff-added text-diff-added-foreground no-underline"
          >
            <span className="sr-only">added: </span>
            {part.value}
          </ins>
        ) : (
          <span key={i}>{part.value}</span>
        ),
      )}
    </p>
  );
}
