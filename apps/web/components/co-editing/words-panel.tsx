"use client";

import { useId, useRef, useState } from "react";
import { Button } from "@loreum/ui/button";
import { Textarea } from "@loreum/ui/textarea";
import { useFocusWhenLost } from "./use-focus-when-lost";

/** Words that weren't saved, for their author to copy. */
export function WordsPanel({
  message,
  words,
  onDismiss,
  alert = false,
  replacesEditor = false,
}: {
  /** Why they are shown. */
  message: string;
  words: string;
  onDismiss: () => void;
  /** Reads the message out at once, for words that were just refused. */
  alert?: boolean;
  /** The author was typing until these words were refused. */
  replacesEditor?: boolean;
}) {
  const id = useId();
  const field = useRef<HTMLTextAreaElement>(null);
  useFocusWhenLost(field, replacesEditor);
  const [copied, setCopied] = useState<"yes" | "no" | null>(null);

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(words);
      setCopied("yes");
    } catch {
      // The browser refused; the selected words can be copied by hand.
      field.current?.select();
      setCopied("no");
    }
  };

  return (
    <div className="rounded-lg border border-signal/60 bg-signal/10 p-3 text-sm">
      <p id={id} role={alert ? "alert" : undefined}>
        {message}
      </p>
      <Textarea
        ref={field}
        readOnly
        value={words}
        aria-label="Your words"
        aria-describedby={id}
        // The space bar scrolls the page from a read-only field, which would
        // take the words out of sight of an author who is still typing.
        onKeyDown={(event) => {
          if (event.key === " ") event.preventDefault();
        }}
        rows={Math.min(8, Math.max(3, words.split("\n").length))}
        className="mt-2 max-h-64 bg-background font-mono text-xs"
      />
      <div className="mt-2 flex flex-wrap items-center gap-2">
        <Button size="sm" onClick={() => void copy()}>
          Copy
        </Button>
        <Button size="sm" variant="ghost" onClick={onDismiss}>
          Dismiss
        </Button>
        <span role="status" className="text-xs text-muted-foreground">
          {copied === "yes" && "Copied."}
          {copied === "no" &&
            "Your browser didn't allow copying. The words are selected, so you can copy them yourself."}
        </span>
      </div>
    </div>
  );
}
