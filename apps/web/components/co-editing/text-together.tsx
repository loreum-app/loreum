"use client";

import { useCallback, useContext, useEffect, useRef, useState } from "react";
import Link from "next/link";
import { Button, buttonVariants } from "@loreum/ui/button";
import { OnlyAuthorsReadContext } from "@/components/rich-text/secret-section";
import type { TextPlace } from "@/lib/co-editing/kept-copies";
import type { Ending } from "@/lib/co-editing/shared-text";
import { useClosesForOthers } from "@/lib/live/open-sections";
import { useUnsavedChangesGuard } from "@/lib/unsaved-changes";
import { cn } from "@/lib/utils";
import {
  ENDINGS,
  openingMessage,
  setAsideMessage,
  statusOf,
  unsharedMessage,
} from "./messages";
import { PeopleHere } from "./people-here";
import { SharedEditor } from "./shared-editor";
import { useAnnouncement } from "./use-announcement";
import { useFocusWhenLost } from "./use-focus-when-lost";
import { useSharedText } from "./use-shared-text";
import { WordsPanel } from "./words-panel";

export interface TextTogetherProps {
  place: TextPlace;
  userId: string;
  /** The text's name, for screen readers. */
  label: string;
  placeholder?: string;
  rows?: number;
  /** Classes of the editor's box. */
  className?: string;
  /** Puts the caret into the text when it opens. */
  autoFocus?: boolean;
  onWordCount?: (words: number) => void;
  /** Called after a save by anyone in the text. */
  onSaved?: () => void;
  /**
   * Shows a Done button: called once everything is saved, or when the author
   * closes the text without waiting for that. Also called, once everything is
   * saved, when the author opened another section of the page.
   */
  onDone?: (by: "author" | "another-section") => void;
  /**
   * It was opened for changes that an earlier visit couldn't save, so another
   * section doesn't close it before it has read them.
   */
  holdsEarlierChanges?: boolean;
  /**
   * Goes on in the record's own form; `because` is why the text can't be
   * edited together, when that is the reason.
   */
  onUseForm: (because?: Ending) => void;
}

/** How long Done waits for the server before it says what is missing. */
const DONE_WAIT_MS = 8000;
/** How long the text may take to open before the form is offered. */
const SLOW_OPENING_MS = 10_000;

/**
 * A text that several authors write at once. It saves by itself, says how it
 * stands, and offers whatever it can't save to be copied.
 */
export function TextTogether({
  place,
  userId,
  label,
  placeholder,
  rows,
  className,
  autoFocus,
  onWordCount,
  onSaved,
  onDone,
  holdsEarlierChanges = false,
  onUseForm,
}: TextTogetherProps) {
  const { text, state, setAside, dismiss, reopen } = useSharedText(
    place,
    userId,
  );
  const announcement = useAnnouncement(text);
  const onlyAuthorsRead = useContext(OnlyAuthorsReadContext);
  const [closing, setClosing] = useState<"waiting" | "failed" | null>(null);
  // An editor that replaces another leaves the caret where the author has it.
  const [firstDocument, setFirstDocument] = useState<string | null>(null);
  const { open, ending, mode, saves } = state;
  if (open && firstDocument === null) setFirstDocument(open.document.guid);

  // Words that nothing else keeps are asked about before they go.
  const leave = useUnsavedChangesGuard(setAside.some(({ kept }) => !kept));

  const saved = useRef(onSaved);
  useEffect(() => {
    saved.current = onSaved;
  });
  useEffect(() => {
    if (saves > 0) saved.current?.();
  }, [saves]);

  // The form takes over by itself when there is nothing to read first.
  const needsForm = ending === "too-complex" || ending === "turned-off";
  const formTakesOver = needsForm && setAside.length === 0;
  const useForm = useRef(onUseForm);
  useEffect(() => {
    useForm.current = onUseForm;
  });
  useEffect(() => {
    if (formTakesOver) useForm.current(ending);
  }, [formTakesOver, ending]);

  /** Whether readers have everything, after waiting a while for that. */
  const everythingSaved = useCallback(async () => {
    const { open: nowOpen, mode: nowMode } = text.getState();
    if (!nowOpen || nowMode !== "edit") return true;
    const stored = await text.saveNow(DONE_WAIT_MS);
    const { status: now } = text.getState();
    return stored && !(now.kind === "unsaved" && !now.earlier);
  }, [text]);

  const finish = useCallback(async () => {
    if (!onDone) return;
    setClosing("waiting");
    const saved = await everythingSaved();
    setClosing(saved ? null : "failed");
    if (saved) leave(() => onDone("author"));
  }, [onDone, everythingSaved, leave]);

  const top = useRef<HTMLDivElement>(null);
  const closeForAnother = async () => {
    if (!open && !ending && holdsEarlierChanges) return;
    if (!(await everythingSaved())) return;
    // The author can have come back to it, or lost words, during the wait.
    if (!top.current || top.current.contains(document.activeElement)) return;
    if (text.getState().setAside.length === 0) onDone?.("another-section");
  };
  useClosesForOthers(onDone !== undefined && setAside.length === 0, () => {
    void closeForAnother();
  });

  const onKeyDownCapture = (event: React.KeyboardEvent) => {
    if (!(event.ctrlKey || event.metaKey) || event.altKey) return;
    const saves = event.key.toLowerCase() === "s" && !event.shiftKey;
    const closes = event.key === "Enter" && onDone !== undefined;
    if (!saves && !closes) return;
    // Before the editor, which makes a line break of Ctrl+Enter, and before
    // the browser's own save dialog.
    event.preventDefault();
    event.stopPropagation();
    if (closes) void finish();
    else void text.saveNow(DONE_WAIT_MS);
  };

  const status = statusOf(state);
  const showWords = () => {
    const words = top.current?.querySelector("textarea[readonly]");
    if (!(words instanceof HTMLTextAreaElement)) return;
    words.focus({ preventScroll: true });
    words.scrollIntoView?.({ block: "center" });
  };
  const settled = closing === "failed" && !state.hasUnsavedChanges;

  return (
    <div ref={top} className="space-y-3" onKeyDownCapture={onKeyDownCapture}>
      {setAside.map((words) => (
        <WordsPanel
          key={words.id}
          message={setAsideMessage(words)}
          words={words.words}
          onDismiss={() => dismiss(words.id)}
          alert
          replacesEditor={words.reason !== "earlier"}
        />
      ))}

      {ending ? (
        <EndingNotice
          ending={ending}
          place={place}
          onReopen={reopen}
          onUseForm={() => leave(() => onUseForm(ending ?? undefined))}
        />
      ) : open ? (
        <>
          <PeopleHere people={state.people} ownUserId={userId} />
          <SharedEditor
            key={open.document.guid}
            text={text}
            open={open}
            readOnly={mode === "read"}
            label={label}
            placeholder={placeholder}
            rows={rows}
            className={className}
            autoFocus={autoFocus && open.document.guid === firstDocument}
            onWordCount={onWordCount}
          />
          {state.unshared.length > 0 && !onlyAuthorsRead && (
            <div
              role="status"
              className="flex flex-wrap items-center justify-between gap-2 rounded-lg border px-3 py-2 text-sm"
            >
              <span>{unsharedMessage(state.unshared.length)}</span>
              <Button
                size="sm"
                variant="ghost"
                onClick={() => text.sectionsSeen()}
              >
                Got it
              </Button>
            </div>
          )}
        </>
      ) : (
        <Opening
          message={openingMessage(state).text}
          stuck={openingMessage(state).problem}
          onRetry={text.connectNow}
          onUseForm={() => leave(() => onUseForm(ending ?? undefined))}
        />
      )}

      {/* Stays in view under a long text, above the phone's navigation. */}
      <div className="sticky -bottom-3 z-10 -mx-1 flex flex-wrap items-center justify-between gap-x-4 gap-y-2 bg-background px-1 py-2 md:bottom-0">
        <div className="min-w-0 flex-1 basis-56 text-xs">
          {open && !ending && (
            <p
              data-status={status.problem ? "problem" : "quiet"}
              className={
                status.problem ? "text-foreground" : "text-muted-foreground"
              }
            >
              {status.text}
              {status.problem && state.connection !== "open" && (
                <Button
                  size="sm"
                  variant="link"
                  className="h-auto px-1 py-0 text-xs"
                  onClick={text.connectNow}
                >
                  Try now
                </Button>
              )}
            </p>
          )}
          {/* They can be out of sight above a long text. */}
          {open && !ending && setAside.length > 0 && (
            <Button
              size="sm"
              variant="link"
              className="h-auto p-0 text-xs"
              onClick={showWords}
            >
              Show the words that were not saved
            </Button>
          )}
          {closing === "failed" && !settled && !ending && (
            <p role="alert" className="mt-1">
              {state.kept
                ? "Your last changes are not saved yet. You can close the text: this browser keeps them, and they are saved once Loreum can be reached."
                : "Your last changes are not saved yet. If you close the text, leave this page open until you reconnect."}
            </p>
          )}
          {closing === "failed" && settled && status.problem && (
            <p role="alert" className="mt-1">
              Readers don&apos;t see your last changes yet. You can close the
              text and go on later.
            </p>
          )}
        </div>
        {onDone && (
          <div className="flex items-center gap-2">
            {closing === "failed" && !ending && (
              <Button
                variant="ghost"
                onClick={() => {
                  // Markdown that can't be written has to be changed first.
                  if (text.writeWords() === null) leave(() => onDone("author"));
                }}
              >
                Close anyway
              </Button>
            )}
            <Button
              onClick={() => void finish()}
              disabled={closing === "waiting"}
            >
              {closing === "waiting" ? "Saving..." : ending ? "Close" : "Done"}
            </Button>
          </div>
        )}
      </div>
      <p role="status" className="sr-only">
        {announcement}
      </p>
    </div>
  );
}

function Opening({
  message,
  stuck,
  onRetry,
  onUseForm,
}: {
  message: string;
  /** Something stands in the way, so the form is offered at once. */
  stuck: boolean;
  onRetry: () => void;
  onUseForm: () => void;
}) {
  const [slow, setSlow] = useState(false);
  useEffect(() => {
    const timer = setTimeout(() => setSlow(true), SLOW_OPENING_MS);
    return () => clearTimeout(timer);
  }, []);
  return (
    <div className="flex min-h-24 flex-wrap items-center justify-between gap-3 rounded-lg border px-3 py-2 text-sm text-muted-foreground">
      <span role="status">{message}</span>
      {(stuck || slow) && (
        <span className="flex flex-wrap gap-2">
          <Button size="sm" variant="outline" onClick={onRetry}>
            Try now
          </Button>
          <Button size="sm" variant="ghost" onClick={onUseForm}>
            Write without live editing
          </Button>
        </span>
      )}
    </div>
  );
}

function EndingNotice({
  ending,
  place,
  onReopen,
  onUseForm,
}: {
  ending: Ending;
  place: TextPlace;
  onReopen: () => void;
  onUseForm: () => void;
}) {
  const notice = useRef<HTMLDivElement>(null);
  useFocusWhenLost(notice);
  return (
    <div
      ref={notice}
      role="alert"
      tabIndex={-1}
      className="flex flex-wrap items-center justify-between gap-3 rounded-lg border px-3 py-2.5 text-sm"
    >
      <span className="min-w-0 flex-1 basis-64">{ENDINGS[ending]}</span>
      <span className="flex flex-wrap gap-2">
        {ending === "access" && (
          <Link href="/projects" className={action}>
            Your worlds
          </Link>
        )}
        {ending === "gone" && (
          <Link href={`/projects/${place.projectSlug}`} className={action}>
            Back to the world
          </Link>
        )}
        {ending === "signed-out" && (
          <>
            <a
              href={`/auth/signin?return_to=${encodeURIComponent(place.href)}`}
              target="_blank"
              rel="noreferrer"
              className={action}
            >
              Sign in in a new tab
            </a>
            <Button size="sm" onClick={onReopen}>
              Go on writing
            </Button>
          </>
        )}
        {(ending === "reload" || ending === "other-account") && (
          <Button size="sm" onClick={() => window.location.reload()}>
            Reload the page
          </Button>
        )}
        {(ending === "too-complex" || ending === "turned-off") && (
          <Button size="sm" onClick={onUseForm}>
            Open the form
          </Button>
        )}
      </span>
    </div>
  );
}

const action = cn(buttonVariants({ size: "sm", variant: "outline" }));
